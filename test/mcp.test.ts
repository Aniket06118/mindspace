import assert from "node:assert/strict";
import test from "node:test";
import { addDays, istDate } from "../src/dates.ts";
import { refreshToday, rollDay } from "../src/days.ts";
import { mcp } from "../src/mcp.ts";
import { DEFAULT_RULES, pickMinute } from "../src/reminders.ts";
import { makeEnv } from "./fake-d1.ts";

const KEY = "k".repeat(40), T = istDate(), Y = addDays(T, -1), N = addDays(T, 1), LC = 11, GYM = 12, GATE = 13;
const ALL = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const post = (env: any, body: any, key = KEY) => mcp(new Request("https://x/mcp", {
  method: "POST", headers: { Authorization: `Bearer ${key}` }, body: typeof body === "string" ? body : JSON.stringify(body) }), env);
const setup = () => {
  const env = { ...makeEnv(), MCP_KEY: KEY } as any;
  const raw = async (name: string, args: object = {}) => ((await (await post(env, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).json()) as any).result;
  return {
    env,
    call: async (name: string, args = {}) => { const r = await raw(name, args); assert.equal(r.isError, false, r.content[0].text); return JSON.parse(r.content[0].text); },
    refuse: async (name: string, args: object, why: RegExp) => { const r = await raw(name, args); assert.equal(r.isError, true, JSON.stringify(r)); assert.match(r.content[0].text, why); },
    sql: async (q: string) => (await env.DB.prepare(q).all()).results,
  };
};
/** Today's list exists and the given tasks were missed yesterday. */
const missedYesterday = async (env: any, ...ids: number[]) => {
  await rollDay(env, Y); await rollDay(env, T);
  await env.DB.prepare(`UPDATE day_items SET status = 'done' WHERE date = ? AND item_id NOT IN (${ids.join()})`).bind(Y).run();
};
const item = (day: any, id: number) => day.items.find((i: any) => i.item_id === id);

test("no key, wrong key or no key on the server: nothing is answered", async () => {
  const { env } = setup();
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  assert.equal((await post(env, list, "wrong")).status, 401);
  assert.equal((await post(env, list, "")).status, 401);
  assert.equal((await mcp(new Request("https://x/mcp"), env)).status, 401);
  assert.equal((await post({ ...env, MCP_KEY: undefined }, list, "")).status, 401);
  assert.equal((await post({ ...env, MCP_KEY: "short" }, list, "short")).status, 401);
  assert.equal((await post(env, "{oops")).status, 400);
  assert.equal((await post(env, "x".repeat(100_001))).status, 413);
  assert.equal((await post(env, { jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
});

test("tasks: add, change, drop a day, delete, restore", async () => {
  const { call, refuse, sql } = setup();
  const { added } = await call("add_timetable_item", { type: "daily_task", title: "Reading", days: ALL, start: "22:00", end: "22:30", minimum_version: "5 pages" });
  assert.deepEqual([added.start, added.semester_only, added.minimum_version], ["22:00", false, "5 pages"]);
  assert.ok(item(await call("get_day"), added.item_id));
  await refuse("add_timetable_item", { type: "daily_task", title: "reading", days: ALL, start: "22:00", end: "22:30" }, /already/);
  await refuse("add_timetable_item", { type: "daily_task", title: "X", days: ["Funday"] }, /days/);
  await refuse("add_timetable_item", { type: "daily_task", title: "X", days: ALL, start: "22:00", end: "21:00" }, /after the start/);
  await refuse("update_timetable_item", { item_id: GYM, type: "class" }, /Unknown field/);
  const gym = await call("update_timetable_item", { item_id: GYM, days: ALL.slice(0, 6) });
  assert.deepEqual([gym.after.days.length, gym.after.start, gym.after.minimum_version], [6, "19:00", "A short workout"]);
  await call("update_timetable_item", { item_id: LC, start: "17:00", end: "19:00" });
  assert.equal((await sql("SELECT plan FROM schedule_items WHERE id = 11"))[0].plan, "dsa"); // still follows the plan
  await refuse("delete_timetable_item", { item_id: added.item_id, confirm_title: "Gym" }, /Nothing was changed/);
  await call("delete_timetable_item", { item_id: added.item_id, confirm_title: "Reading" });
  assert.ok(!item(await call("get_day"), added.item_id));
  await call("restore_timetable_item", { item_id: added.item_id });
  assert.ok(item(await call("get_day"), added.item_id));
});

test("the two-day rule holds: no skip, no delete, no shorter LeetCode list", async () => {
  const { env, call, refuse } = setup();
  await missedYesterday(env, LC, GYM);
  await env.DB.batch([env.DB.prepare("DELETE FROM dsa_tasks WHERE date = ?").bind(T), env.DB.prepare("INSERT OR REPLACE INTO dsa_days VALUES (?, 'F', '', '')").bind(T),
    env.DB.prepare("INSERT INTO dsa_tasks VALUES (?, 0, 'A', NULL), (?, 1, 'B', NULL)").bind(T, T)]);
  await refuse("skip_today", { date: T, item_id: GYM, why: "important", reason: "Busy" }, /two days/);
  const gone = await call("delete_timetable_item", { item_id: GYM, confirm_title: "Gym" });
  assert.match(gone.still_due_today, /stays on today/);
  const gym = item(await call("get_day"), GYM);
  assert.deepEqual([gym.status, gym.missed_yesterday_so_no_skipping, gym.minimum_version], ["pending", true, "A short workout"]);
  await call("tick_task", { date: T, item_id: GYM, done: true, minimum: true });
  await rollDay(env, N);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM day_items WHERE date = ? AND item_id = 12").bind(N).first("n")), 0); // gone from tomorrow
  await refuse("move_leetcode_problems", { from: T, to: N }, /cannot get shorter/);
  await refuse("set_leetcode_day", { date: T, problems: ["A"] }, /cannot get shorter/);
  const swap = await call("set_leetcode_day", { date: T, problems: ["A", "New: Minimum Window Substring #76 [Hard]"] });
  assert.equal(swap.after[0].problems[1].title, "New: Minimum Window Substring #76 [Hard]");
});

test("skip needs a reason and works once; past and future days are closed", async () => {
  const { env, call, refuse, sql } = setup();
  await rollDay(env, T);
  await refuse("skip_today", { date: T, item_id: GYM, why: "other", reason: "" }, /reason is needed/);
  await call("skip_today", { date: T, item_id: GYM, why: "other", reason: "Fever" });
  assert.equal((await sql("SELECT reason FROM skips"))[0].reason, "Fever");
  for (const date of [Y, N]) {
    await refuse("tick_task", { date, item_id: GATE, done: true, topic: "x" }, /Only today/);
    await refuse("skip_today", { date, item_id: GATE, why: "other", reason: "xyz" }, /Only today/);
  }
  await refuse("cancel_classes", { date: Y }, /Past days/);
  await refuse("set_leetcode_day", { date: Y, problems: ["A"] }, /Past days/);
  await refuse("tick_task", { date: T, item_id: GATE, done: true }, /Topic/);
  assert.equal(item(await call("tick_task", { date: T, item_id: GATE, done: true, topic: "Paging" }), GATE).topic, "Paging");
  await refuse("snooze_reminder", { date: T, item_id: LC, minutes: 20 }, /nothing to snooze/);
});

test("cancelled classes and holidays leave no attendance record", async () => {
  const { env, call, refuse, sql } = setup();
  await call("set_semester", { start: T });
  const a = (await call("add_timetable_item", { type: "class", title: "Class A", days: ALL, start: "09:00", end: "10:00" })).added.item_id;
  const b = (await call("add_timetable_item", { type: "class", title: "Class B", days: ALL, start: "10:00", end: "11:00" })).added.item_id;
  await refuse("cancel_classes", { date: T, item_id: GYM }, /not a class/);
  await call("cancel_classes", { date: T, item_id: a, reason: "Prof away" });
  let d = await call("get_day");
  assert.ok(!item(d, a) && item(d, b) && item(d, GYM));
  assert.equal(d.days_off[0].cancelled_class, "Class A");
  await call("uncancel_classes", { date: T, item_id: a });
  assert.ok(item(await call("get_day"), a));
  await call("cancel_classes", { date: T, item_id: a });
  await call("delete_timetable_item", { item_id: a, confirm_title: "Class A" });
  assert.deepEqual([(await call("get_day")).days_off, (await call("get_timetable")).days_off], [[], []]);
  await call("restore_timetable_item", { item_id: a }); await call("uncancel_classes", { date: T, item_id: a });
  await call("tick_task", { date: T, item_id: b, done: true });
  await call("cancel_classes", { date: T, end_date: N, reason: "Festival" });
  d = await call("get_day", { date: N });
  assert.ok(d.days_off[0].holiday && !d.items.some((i: any) => i.type === "class") && item(d, GYM));
  await rollDay(env, N); await rollDay(env, addDays(T, 2)); await refreshToday(env, addDays(T, 2));
  const rows = await sql(`SELECT date, item_id, status FROM day_items WHERE kind = 'class' AND date <= '${N}'`);
  assert.deepEqual(rows.map((r: any) => [r.date, r.item_id, r.status]), [[T, b, "done"]]);
  assert.ok((await sql(`SELECT 1 FROM day_items WHERE kind = 'class' AND date = '${addDays(T, 2)}'`)).length >= 2);
});

test("assignments: add, move, finish, delete, and finished ones stay", async () => {
  const { call, refuse } = setup();
  const id = (await call("add_assignment", { title: "ML quiz", kind: "quiz", due_date: N })).added.assignment_id;
  await refuse("add_assignment", { title: "ml QUIZ", kind: "quiz", due_date: N }, /already/);
  await refuse("add_assignment", { title: "Bad", kind: "quiz", due_date: "2027-02-30" }, /must be a date/);
  assert.equal((await call("update_assignment", { assignment_id: id, due_date: addDays(T, 5) })).after.due_date, addDays(T, 5));
  await call("finish_assignment", { assignment_id: id, done: true });
  await refuse("delete_assignment", { assignment_id: id, confirm_title: "ML quiz" }, /record/);
  await call("finish_assignment", { assignment_id: id, done: false });
  await call("delete_assignment", { assignment_id: id, confirm_title: "ML quiz" });
  assert.equal((await call("get_backlog")).open.length, 0);
});

test("LeetCode plan: solved problems stay, moves add up, an empty day is a plain task", async () => {
  const { env, call } = setup();
  await rollDay(env, T);
  await call("set_leetcode_day", { date: T, problems: ["A", "B", "C"], focus: "Mix" });
  await call("set_leetcode_day", { date: N, problems: ["D"], focus: "Next" });
  await call("tick_leetcode_problem", { date: T, position: 1, done: true });
  let m = await call("move_leetcode_problems", { from: T, to: N, positions: [0] });
  assert.deepEqual([m.from.problems.map((p: any) => p.title), m.to.problems.map((p: any) => p.title)], [["B", "C"], ["D", "A"]]);
  assert.equal(m.from.problems[0].done, true);
  assert.equal(item(await call("tick_leetcode_problem", { date: T, position: 1, done: true }), LC).status, "done");
  assert.equal(item((await call("set_leetcode_day", { date: T, problems: ["E"] }), await call("get_day")), LC).status, "pending");
  await call("tick_leetcode_problem", { date: T, position: 0, done: false }); await call("tick_leetcode_problem", { date: T, position: 1, done: false });
  await call("move_leetcode_problems", { from: T, to: N });
  const lc = item(await call("get_day"), LC);
  assert.deepEqual([lc.leetcode_plan, lc.status], [undefined, "pending"]);
  assert.equal(item(await call("tick_task", { date: T, item_id: LC, done: true }), LC).status, "done");
});

test("reminder settings are checked and used", async () => {
  const { call, refuse, sql } = setup();
  assert.deepEqual((await call("set_reminder_settings", { max_per_day: 1, latest: "22:00" })).after, { max_per_day: 1, earliest: "10:00", latest: "22:00" });
  assert.ok((await sql(`SELECT * FROM reminders WHERE status = 'scheduled'`)).length <= 1);
  await refuse("set_reminder_settings", { max_per_day: 0 }, /1 to 10/);
  await refuse("set_reminder_settings", { latest: "25:00" }, /24-hour/);
  for (let i = 0; i < 300; i++) {
    const at = pickMinute({ start_min: 1140, end_min: 1260 }, 0, [], [], Math.random, { ...DEFAULT_RULES, latest: 1200 })!;
    assert.ok(at >= 1140 && at <= 1200);
  }
});

test("quotes: no author without a source, hidden ones never come back", async () => {
  const { env, call, refuse, sql } = setup();
  await refuse("add_quotes", { quotes: [{ text: "Fake", author: "Kohli" }] }, /source_url/);
  const q = (await call("add_quotes", { quotes: [{ text: "Mine." }, { text: "mine." }] }));
  assert.deepEqual([q.added.length, q.already_saved.length], [1, 1]);
  const shown = (await call("get_day")).quote;
  await call("hide_quote", { quote_id: shown.id, hidden: true });
  assert.notEqual((await call("get_day")).quote.id, shown.id);
  assert.equal((await call("find_quotes", { search: "MINE." })).quotes[0].quote_id, q.added[0].quote_id);
  await env.DB.prepare("UPDATE quotes SET hidden = 1 WHERE id > 60").run();
  await env.DB.prepare("UPDATE quotes SET hidden = 0 WHERE id <= 60").run();
  await refuse("hide_quote", { quote_id: 5, hidden: true }, /At least 60/);
  assert.equal((await sql("SELECT COUNT(*) AS n FROM quotes WHERE hidden = 0"))[0].n, 60);
});

test("history counts done, missed and skips", async () => {
  const { env, call } = setup();
  await missedYesterday(env, GYM);
  const h = await call("get_history", { from: Y });
  const gym = h.items.find((i: any) => i.title === "Gym");
  assert.deepEqual([gym.done, gym.missed, gym.missed_dates], [0, 1, [Y]]);
});
