// The remote MCP server Claude connects to: stateless Streamable HTTP, protected by one secret key.
import { sameSecret } from "./auth.ts";
import { rollDay } from "./days.ts";
import * as m from "./manage.ts";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const MAX_BODY = 100_000;
const MIN_KEY = 32;

const INSTRUCTIONS = `MindSpace is the user's personal productivity app: timetable, daily tasks, assignments, a LeetCode plan, reminders and quotes. All dates are Asia/Kolkata.
- Read first (get_day, get_timetable, get_backlog or get_leetcode_plan) to get today's date and the right ids. Never guess an id.
- Before any delete tool, tell the user exactly what will be removed and wait for their yes. If a request could mean more than one item, ask which.
- Only tick what the user says they did. Skip reasons and study topics must be the user's own words: ask if they gave none.
- The app refuses to skip a task two days in a row, to tick past days, or to change past records. Do not look for a way around this. Offer the minimum version instead.
- After a change, say in one or two lines what changed.`;

const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "integer", description });
const yes = (description: string) => ({ type: "boolean", description });
const day = (description: string) => str(`${description}, as YYYY-MM-DD`);
const time = (description: string) => str(`${description}, 24-hour HH:MM`);
const list = (items: object, description: string) => ({ type: "array", items, description });
const object = (properties: object, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

const TODAY = day("Today's date from get_day. Refused if the day has changed");
const ITEM = num("item_id from get_day or get_timetable");
const ASSIGNMENT = num("assignment_id from get_backlog or get_day");
const CONFIRM = str("The exact title of what is being deleted, as a safety check");
const itemFields = {
  title: str("Name"), detail: str("Short extra text, such as course code and room, or an amount like \"30 minutes\""),
  days: list({ type: "string", enum: m.DAYS }, "Weekdays it happens on. All seven for every day"),
  start: time("Start"), end: time("End"), any_time: yes("True for no fixed time. Then leave out start and end"),
  semester_only: yes("Only show it between the semester dates. Default: true for classes and study blocks, false for daily tasks"),
  color: { type: "string", enum: m.COLORS },
  topic_prompt: str("If set, ticking needs a note, and this is its label, such as \"Topic studied\". Empty text removes it"),
  minimum_version: str("The small version offered the day after a miss, such as \"5 pages\". Empty text removes it"),
};

interface Tool { title: string; description: string; kind: "read" | "write" | "delete"; input: object; run: (env: Env, args: any) => Promise<object> }

const TOOLS: Record<string, Tool> = {
  get_day: { title: "Read a day", kind: "read", run: m.getDay, input: object({ date: day("The day to read. Today if left out") }),
    description: "One day's classes, tasks, LeetCode problems and due assignments with their status. For today also the quote and how many reminders are left. Reminder times are kept secret on purpose." },
  get_timetable: { title: "Read the timetable and settings", kind: "read", run: m.getTimetable, input: object({}),
    description: "Every weekly item with its id, the semester dates, upcoming holidays and cancelled classes, recently deleted items, and the reminder settings." },
  get_backlog: { title: "Read open assignments", kind: "read", run: m.getBacklog, input: object({}),
    description: "All assignments and quizzes that are not done, by due date." },
  get_leetcode_plan: { title: "Read the LeetCode plan", kind: "read", run: m.getLeetcodePlan, input: object({ from: day("First day. Today if left out"), to: day("Last day. A week if left out") }),
    description: "The planned LeetCode problems for each day." },
  get_history: { title: "Read history", kind: "read", run: m.getHistory, input: object({ from: day("First day. 30 days back if left out"), to: day("Last day. Today if left out") }),
    description: "For a period: how often each task was done or missed, class attendance, every skip with its reason, and finished assignments." },
  find_quotes: { title: "Find quotes", kind: "read", run: m.findQuotes, input: object({ search: str("Words in the line or its author. Leave out for the ones shown last") }),
    description: "Finds saved quotes and their ids." },

  tick_task: { title: "Tick a task or class", kind: "write", run: m.tickTask,
    input: object({ date: TODAY, item_id: ITEM, done: yes("True to tick, false to untick"), topic: str("What was studied. Needed when topic_needed_to_tick is true"),
      minimum: yes("True if only the minimum version was done. Allowed only for a task missed yesterday") }, ["date", "item_id", "done"]),
    description: "Ticks or unticks something on today's list. For LeetCode, done ticks today's whole problem list, so use tick_leetcode_problem when only some were solved." },
  tick_leetcode_problem: { title: "Tick one LeetCode problem", kind: "write", run: m.tickProblem,
    input: object({ date: TODAY, position: num("The problem's position from get_day"), done: yes("True to tick, false to untick") }, ["date", "position", "done"]),
    description: "Ticks or unticks one problem in today's list. LeetCode counts as done when all are ticked." },
  snooze_reminder: { title: "Snooze a reminder", kind: "write", run: m.snoozeReminder,
    input: object({ date: TODAY, item_id: ITEM, assignment_id: ASSIGNMENT, minutes: num("1 to 720") }, ["date", "minutes"]),
    description: "Sends a reminder that has already arrived again later. At most 2 snoozes per reminder, and not past midnight. Give item_id or assignment_id." },
  skip_today: { title: "Skip a task today", kind: "write", run: m.skipToday,
    input: object({ date: TODAY, item_id: ITEM, assignment_id: ASSIGNMENT, why: { type: "string", enum: ["important", "other"], description: "important work, or another reason" }, reason: str("The user's own reason, saved for good") }, ["date", "why", "reason"]),
    description: "Skips a daily task or an assignment's reminders for today. It cannot be undone, a skipped task counts as missed, and a task missed yesterday is refused. Give item_id or assignment_id." },

  add_timetable_item: { title: "Add a task, class or study block", kind: "write", run: m.addItem,
    input: object({ type: { type: "string", enum: Object.keys(m.TYPES), description: "daily_task gets reminders and the two-day rule. class counts towards attendance" }, ...itemFields }, ["type", "title", "days"]),
    description: "Adds something that repeats weekly or daily, starting today. For a single piece of work with a due date, use add_assignment." },
  update_timetable_item: { title: "Change a timetable item", kind: "write", run: m.updateItem, input: object({ item_id: ITEM, ...itemFields }, ["item_id"]),
    description: "Changes only the fields given, from today on. Past days and items already ticked today keep their record. To drop one weekday, send days without it." },
  delete_timetable_item: { title: "Delete a timetable item", kind: "delete", run: m.deleteItem, input: object({ item_id: ITEM, confirm_title: CONFIRM }, ["item_id", "confirm_title"]),
    description: "Removes a task, class or study block from today on. Ask the user first. Past days keep their record, and it can be restored." },
  restore_timetable_item: { title: "Restore a deleted item", kind: "write", run: m.restoreItem, input: object({ item_id: num("item_id from deleted_items in get_timetable") }, ["item_id"]),
    description: "Brings back a deleted timetable item." },
  set_semester: { title: "Set semester dates", kind: "write", run: m.setSemester, input: object({ start: day("First day"), end: day("Last day") }),
    description: "Changes the semester's start, end or both." },

  cancel_classes: { title: "Cancel a class or add a holiday", kind: "write", run: m.cancelClasses,
    input: object({ date: day("The day, today or later"), end_date: day("Last day, for several days in a row"), item_id: num("The class to cancel. Leave out for a holiday with no classes"), reason: str("Such as the holiday's name") }, ["date"]),
    description: "Leaves one class, or all classes, out of the day and out of attendance. Daily tasks such as gym are not affected." },
  uncancel_classes: { title: "Undo a cancellation or holiday", kind: "write", run: m.uncancelClasses,
    input: object({ date: day("The day, today or later"), end_date: day("Last day"), item_id: num("The class. Leave out for a holiday") }, ["date"]),
    description: "Puts cancelled classes back on the timetable." },

  add_assignment: { title: "Add an assignment or quiz", kind: "write", run: m.addAssignment,
    input: object({ title: str("What it is"), course: str("Course name"), kind: { type: "string", enum: ["assignment", "quiz"] }, due_date: day("Due date") }, ["title", "kind", "due_date"]),
    description: "Adds one assignment or quiz to the backlog." },
  update_assignment: { title: "Change an assignment", kind: "write", run: m.updateAssignment,
    input: object({ assignment_id: ASSIGNMENT, title: str("New title"), course: str("New course"), kind: { type: "string", enum: ["assignment", "quiz"] }, due_date: day("New due date") }, ["assignment_id"]),
    description: "Changes only the fields given." },
  finish_assignment: { title: "Mark an assignment done", kind: "write", run: m.finishAssignment, input: object({ assignment_id: ASSIGNMENT, done: yes("True when submitted or taken, false to undo today's tick") }, ["assignment_id", "done"]),
    description: "Marks an assignment as submitted or a quiz as taken." },
  delete_assignment: { title: "Delete an assignment", kind: "delete", run: m.deleteAssignment, input: object({ assignment_id: ASSIGNMENT, confirm_title: CONFIRM }, ["assignment_id", "confirm_title"]),
    description: "Deletes an open assignment or quiz for good. Ask the user first. If it was submitted, use finish_assignment instead." },

  set_leetcode_day: { title: "Set a day's LeetCode problems", kind: "write", run: m.setLeetcodeDay,
    input: object({ date: day("Today or later"), problems: list(str("Such as \"New: Minimum Window Substring #76 [Hard]\""), "The full list of unsolved problems the day should have"), focus: str("The day's topic"), note: str("A tip for the day"), time: str("Expected time, such as \"2 h\"") }, ["date", "problems"]),
    description: "Replaces the unsolved problems of one day. To swap one, send the whole list with that one changed. Solved problems stay. An empty list turns the day into a plain LeetCode task." },
  move_leetcode_problems: { title: "Move LeetCode problems", kind: "write", run: m.moveLeetcode,
    input: object({ from: day("Today or later"), to: day("Today or later"), positions: list({ type: "integer" }, "Positions to move. Leave out for all unsolved ones") }, ["from", "to"]),
    description: "Moves unsolved problems to another day, added after what is already there." },

  set_reminder_settings: { title: "Change reminder settings", kind: "write", run: m.setReminders,
    input: object({ max_per_day: num("1 to 10, not counting snoozes"), earliest: time("Earliest reminder for tasks without a time slot"), latest: time("No new reminders after this. Snoozed ones can still come later") }),
    description: "Changes how many reminders are sent and when. Today's reminders that were not sent yet get new random times." },
  add_quotes: { title: "Add quotes", kind: "write", run: m.addQuotes,
    input: object({ quotes: list(object({ text: str("The line"), author: str("Only for a real quote whose exact wording you have just read at source_url"), source_url: str("The page where it was read") }, ["text"]), "1 to 30 lines") }, ["quotes"]),
    description: "Adds lines to the quote bank. Never attribute from memory: without a checked source, leave the author out." },
  hide_quote: { title: "Hide or unhide a quote", kind: "write", run: m.hideQuote, input: object({ quote_id: num("quote_id from find_quotes, or id from the quote in get_day"), hidden: yes("True to never show it again, false to allow it") }, ["quote_id", "hidden"]),
    description: "Stops a quote from being shown again. If it is on today's card, the card picks another." },
};

const TOOL_LIST = Object.entries(TOOLS).map(([name, t]) => ({
  name, title: t.title, description: t.description, inputSchema: t.input,
  annotations: { title: t.title, readOnlyHint: t.kind === "read", destructiveHint: t.kind === "delete", openWorldHint: false },
}));

export async function mcp(req: Request, env: Env): Promise<Response> {
  const key = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if ((env.MCP_KEY ?? "").length < MIN_KEY || !(await sameSecret(key, env.MCP_KEY))) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  }
  // No sessions and no server-sent stream, which the protocol allows.
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });

  const text = await req.text();
  if (text.length > MAX_BODY) return rpcError(null, -32600, "Request too large", 413);
  let msg: any;
  try { msg = JSON.parse(text); } catch { return rpcError(null, -32700, "Invalid JSON", 400); }
  if (msg?.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(null, -32600, "Invalid request", 400);
  if (msg.id === undefined) return new Response(null, { status: 202 }); // a notification needs no answer

  const reply = (result: object) => Response.json({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      return reply({
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "mindspace", title: "MindSpace", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping": return reply({});
    case "tools/list": return reply({ tools: TOOL_LIST });
    case "tools/call": {
      const name = msg.params?.name, args = msg.params?.arguments ?? {};
      if (typeof name !== "string" || !Object.hasOwn(TOOLS, name)) return rpcError(msg.id, -32602, "Unknown tool");
      const content = (t: string, isError: boolean) => reply({ content: [{ type: "text", text: t }], isError });
      if (typeof args !== "object" || Array.isArray(args)) return content("The arguments must be an object.", true);
      const allowed = Object.keys((TOOLS[name].input as any).properties);
      const unknown = Object.keys(args).filter((k) => !allowed.includes(k));
      if (unknown.length) return content(`Unknown field: ${unknown.join(", ")}. Nothing was changed.`, true);
      try {
        await rollDay(env);
        return content(JSON.stringify(await TOOLS[name].run(env, args)), false);
      } catch (e) {
        if (e instanceof m.InputError) return content(e.message, true);
        console.error("tool failed", name, e);
        return content("MindSpace had a problem, and the change may not be saved. Read the data again before trying once more.", true);
      }
    }
  }
  return rpcError(msg.id, -32601, "Method not found");
}

const rpcError = (id: unknown, code: number, message: string, status = 200) =>
  Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status });
