// What Claude's connector can do. Each function answers with plain data, or throws InputError with a message for Claude.
// The app's rules hold here too: only today can be ticked, history is never changed, no skipping twice in a row.
import { addDays, isDate, istDate, istMinute } from "./dates.ts";
import { finishTask, loadTimetable, planFor, readDays, refreshToday, syncPlan, tick, tickMinimum, tickPlan } from "./days.ts";
import { quoteOfDay } from "./quotes.ts";
import { loadRules, planReminders, replanReminders, skip, snooze, type Reminder } from "./reminders.ts";
import { COLORS, readItem } from "./routes.ts";
import { closeReminder, type TargetKind } from "./targets.ts";

export class InputError extends Error {}
const fail = (message: string): never => { throw new InputError(message); };
const orFail = (problem: string | null) => { if (problem) fail(problem); };

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const TYPES = { class: "class", daily_task: "task", study_block: "study" } as const;
const typeName = (kind: string) => Object.entries(TYPES).find(([, k]) => k === kind)![0];
const hhmm = (min: number | null) => (min === null ? null : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`);

// ---- Reading what Claude sent

function text(v: unknown, name: string, max: number, required = true): string {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") return fail(`${name} must be text.`);
  const s = v.trim();
  if (required && !s) fail(`${name} is needed.`);
  if (s.length > max) fail(`${name} can be at most ${max} characters.`);
  return s;
}
const day = (v: unknown, name: string): string => (isDate(v) ? v : fail(`${name} must be a date like 2027-01-31.`));
const int = (v: unknown, name: string): number => (Number.isInteger(v) ? (v as number) : fail(`${name} must be a whole number.`));
const bool = (v: unknown, name: string): boolean => (typeof v === "boolean" ? v : fail(`${name} must be true or false.`));
function minute(v: unknown, name: string): number {
  const m = typeof v === "string" && v.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : v === "24:00" ? 1440 : fail(`${name} must be a 24-hour time like 18:30.`);
}
function weekdays(v: unknown): string {
  if (!Array.isArray(v) || !v.length || v.some((d) => !DAYS.includes(d))) return fail(`days must be a list from ${DAYS.join(", ")}.`);
  return [...new Set(v.map((d) => DAYS.indexOf(d) + 1))].sort().join("");
}
function onlyToday(v: unknown): string {
  const today = istDate();
  if (day(v, "date") !== today) fail(`Only today (${today}) can be changed. Past days are closed and later days have not started.`);
  return today;
}
function sameTitle(given: unknown, title: string) {
  if (text(given, "confirm_title", 200).toLowerCase() !== title.toLowerCase()) fail(`That id belongs to "${title}", not the title you gave. Nothing was changed.`);
}
/** Dates from start to end, all today or later. */
function futureRange(a: any): string[] {
  const from = day(a.date, "date"), to = a.end_date === undefined ? from : day(a.end_date, "end_date");
  if (from < istDate()) fail("Past days are closed. Only today or later can be changed.");
  if (to < from) fail("end_date must not be before date.");
  if (to > addDays(from, 60)) fail("At most 61 days at a time.");
  const dates = [from];
  while (dates[dates.length - 1] < to) dates.push(addDays(dates[dates.length - 1], 1));
  return dates;
}

// ---- Today and other days

export async function getDay(env: Env, a: any) {
  const today = istDate();
  const date = a.date === undefined ? today : day(a.date, "date");
  const [d] = await readDays(env, date, 1, today);
  const out: any = {
    today, time_now: hhmm(istMinute()), date,
    days_off: d.off.map((o: any) => (o.item_id ? { cancelled_class: o.title, item_id: o.item_id, reason: o.reason } : { holiday: true, reason: o.reason })),
    items: d.items.map((i: any) => ({
      item_id: i.item_id, title: i.title, detail: i.detail || undefined, type: typeName(i.kind),
      start: hhmm(i.start_min), end: hhmm(i.end_min), status: i.status,
      missed_yesterday_so_no_skipping: i.must_do && date === today ? true : undefined,
      minimum_version: i.must_do && date === today ? i.minimum ?? undefined : undefined,
      did_minimum_only: i.minimum_done ? true : undefined,
      topic_needed_to_tick: i.note_prompt ? true : undefined, topic: i.note ?? undefined,
      skipped: i.skip_why ? { why: i.skip_why, reason: i.skip_reason } : undefined,
      leetcode_plan: i.plan ? planView(i.plan, i.plan.tasks) : undefined,
    })),
    assignments: d.due.map((x: any) => assignmentView(x, today)),
  };
  if (date === today) {
    out.reminders_left_today = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM reminders WHERE date = ? AND status IN ('scheduled', 'sending')").bind(today).first("n");
    out.quote = await quoteOfDay(env, today);
  }
  return out;
}
const planView = (d: any, tasks: any[]) => ({
  focus: d.focus, note: d.note || undefined, time: d.time || undefined,
  problems: tasks.map((t) => ({ position: t.position, title: t.title, done: Boolean(t.done_at) })),
});
const assignmentView = (x: any, today: string) => ({
  assignment_id: x.id, title: x.title, course: x.course || undefined, kind: x.kind, due_date: x.due_date,
  done: Boolean(x.done_date), overdue: !x.done_date && x.due_date < today ? true : undefined,
});

export async function tickTask(env: Env, a: any) {
  const today = onlyToday(a.date), id = int(a.item_id, "item_id"), done = bool(a.done, "done");
  const topic = text(a.topic, "topic", 200, false);
  if (a.minimum === true) orFail(await tickMinimum(env, id, done, topic, today));
  else if (done) orFail(await finishTask(env, id, topic, today));
  else orFail(await tick(env, id, false, topic, today));
  return getDay(env, {});
}
export async function tickProblem(env: Env, a: any) {
  const today = onlyToday(a.date);
  orFail(await tickPlan(env, int(a.position, "position"), bool(a.done, "done"), today));
  return getDay(env, {});
}

function target(a: any): { kind: TargetKind; id: number } {
  if ((a.item_id === undefined) === (a.assignment_id === undefined)) fail("Give either item_id or assignment_id.");
  return a.item_id !== undefined ? { kind: "item", id: int(a.item_id, "item_id") } : { kind: "assignment", id: int(a.assignment_id, "assignment_id") };
}
export async function snoozeReminder(env: Env, a: any) {
  const today = onlyToday(a.date), t = target(a), minutes = int(a.minutes, "minutes");
  if (minutes < 1 || minutes > 720) fail("minutes must be 1 to 720.");
  const r = await env.DB.prepare("SELECT * FROM reminders WHERE date = ? AND target_kind = ? AND target_id = ?")
    .bind(today, t.kind, t.id).first<Reminder>();
  if (!r || !["sent", "sending"].includes(r.status)) {
    return fail("No reminder for this is waiting for an answer, so there is nothing to snooze.");
  }
  const result = await snooze(env, r, minutes);
  return typeof result === "string" ? fail(result) : { snoozed_until: hhmm(istMinute(result)) };
}
export async function skipToday(env: Env, a: any) {
  const today = onlyToday(a.date), t = target(a);
  orFail(await skip(env, { date: today, target_kind: t.kind, target_id: t.id }, a.why, text(a.reason, "reason", 500), today));
  return { skipped: true, note: t.kind === "item" ? "It counts as missed today. Tomorrow it cannot be skipped." : "No more reminders for it today. It stays in the backlog." };
}

// ---- Timetable

const itemView = (i: any) => ({
  item_id: i.id, title: i.title, detail: i.detail || undefined, type: typeName(i.kind),
  days: [...i.days].map((d) => DAYS[Number(d) - 1]), start: hhmm(i.start_min), end: hhmm(i.end_min),
  semester_only: Boolean(i.semester_only), color: i.color, topic_prompt: i.note_prompt ?? undefined,
  minimum_version: i.minimum ?? undefined, follows_leetcode_plan: i.plan === "dsa" ? true : undefined,
});

export async function getTimetable(env: Env) {
  const { items, semester } = await loadTimetable(env);
  const [off, deleted] = await env.DB.batch<any>([
    env.DB.prepare("SELECT date, item_id, title, reason FROM days_off WHERE date >= ? AND (item_id = 0 OR item_id IN (SELECT id FROM schedule_items WHERE active = 1)) ORDER BY date LIMIT 100").bind(istDate()),
    env.DB.prepare("SELECT id AS item_id, title FROM schedule_items WHERE active = 0 ORDER BY id DESC LIMIT 20"),
  ]);
  const r = await loadRules(env);
  return {
    today: istDate(), semester, items: items.map(itemView),
    days_off: off.results.map((o: any) => ({ date: o.date, ...(o.item_id ? { item_id: o.item_id, cancelled_class: o.title } : { holiday: true }), reason: o.reason })),
    deleted_items: deleted.results,
    reminder_settings: { max_per_day: r.max, earliest: hhmm(r.earliest), latest: hhmm(r.latest) },
  };
}

async function timetableChanged(env: Env) {
  await refreshToday(env, istDate());
  await replanReminders(env);
}
const activeItem = async (env: Env, id: number) =>
  (await env.DB.prepare("SELECT * FROM schedule_items WHERE id = ? AND active = 1").bind(id).first<any>()) ?? fail("There is no timetable item with that id. Read the timetable again.");

/** Fields shared by add and update. "old" fills in what was not given. */
function itemValues(a: any, old: any) {
  const anyTime = a.any_time === true;
  if (anyTime && (a.start !== undefined || a.end !== undefined)) fail("Give either any_time or start and end.");
  const values = readItem({
    title: a.title === undefined ? old.title : text(a.title, "title", 80),
    detail: a.detail === undefined ? old.detail : text(a.detail, "detail", 120, false),
    kind: old.kind, color: a.color ?? old.color,
    days: a.days === undefined ? old.days : weekdays(a.days),
    start: anyTime ? null : a.start === undefined ? old.start_min : minute(a.start, "start"),
    end: anyTime ? null : a.end === undefined ? old.end_min : minute(a.end, "end"),
    semesterOnly: a.semester_only === undefined ? old.semester_only : bool(a.semester_only, "semester_only"),
  });
  if (typeof values === "string") return fail(values);
  const extra = (v: unknown, name: string, before: string | null) => (v === undefined ? before : text(v, name, 80, false) || null);
  return [...values, extra(a.topic_prompt, "topic_prompt", old.note_prompt), extra(a.minimum_version, "minimum_version", old.minimum)];
}

export async function addItem(env: Env, a: any) {
  if (!Object.hasOwn(TYPES, a.type)) fail(`type must be one of ${Object.keys(TYPES).join(", ")}.`);
  const kind = TYPES[a.type as keyof typeof TYPES];
  if (a.days === undefined) fail("days is needed.");
  const values = itemValues(a, {
    title: undefined, detail: "", kind, color: kind === "class" ? "blue" : kind === "study" ? "sand" : "green",
    start_min: null, end_min: null, semester_only: kind !== "task", note_prompt: null, minimum: null,
  });
  const twin = await env.DB.prepare("SELECT id FROM schedule_items WHERE active = 1 AND title = ? COLLATE NOCASE AND days = ? AND start_min IS ?")
    .bind(values[0], values[4], values[5]).first();
  if (twin) fail("The same item is already in the timetable.");
  const added = await env.DB.prepare(
    `INSERT INTO schedule_items (title, detail, kind, color, days, start_min, end_min, semester_only, note_prompt, minimum)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`).bind(...values).first<any>();
  await timetableChanged(env);
  return { added: itemView(added) };
}
export async function updateItem(env: Env, a: any) {
  const old = await activeItem(env, int(a.item_id, "item_id"));
  const saved = await env.DB.prepare(
    `UPDATE schedule_items SET title = ?, detail = ?, kind = ?, color = ?, days = ?, start_min = ?, end_min = ?,
     semester_only = ?, note_prompt = ?, minimum = ? WHERE id = ? RETURNING *`).bind(...itemValues(a, old), old.id).first<any>();
  await timetableChanged(env);
  return { before: itemView(old), after: itemView(saved), ...(await stillToday(env, old.id)) };
}
export async function deleteItem(env: Env, a: any) {
  const old = await activeItem(env, int(a.item_id, "item_id"));
  sameTitle(a.confirm_title, old.title);
  await env.DB.prepare("UPDATE schedule_items SET active = 0 WHERE id = ?").bind(old.id).run();
  await timetableChanged(env);
  return { deleted: itemView(old), note: "Past days keep their record. restore_timetable_item brings it back.", ...(await stillToday(env, old.id)) };
}
/** Tells Claude when a removed task has to stay on today's list. */
async function stillToday(env: Env, id: number) {
  const today = istDate(), { items, semester } = await loadTimetable(env);
  if (planFor(today, items, semester).some((i) => i.id === id)) return {};
  const row = await env.DB.prepare("SELECT status FROM day_items WHERE date = ? AND item_id = ?").bind(today, id).first("status");
  return row === "pending" ? { still_due_today: "It was missed yesterday, so it stays on today's list. The change applies from tomorrow." } : {};
}
export async function restoreItem(env: Env, a: any) {
  const row = await env.DB.prepare("UPDATE schedule_items SET active = 1 WHERE id = ? AND active = 0 RETURNING *").bind(int(a.item_id, "item_id")).first<any>();
  if (!row) return fail("There is no deleted item with that id.");
  await timetableChanged(env);
  return { restored: itemView(row) };
}
export async function setSemester(env: Env, a: any) {
  const { semester } = await loadTimetable(env);
  const start = a.start === undefined ? semester.start : day(a.start, "start"), end = a.end === undefined ? semester.end : day(a.end, "end");
  if (start > end) fail("The start date must be before the end date.");
  const set = env.DB.prepare("UPDATE settings SET value = ? WHERE key = ?");
  await env.DB.batch([set.bind(start, "semester_start"), set.bind(end, "semester_end")]);
  await timetableChanged(env);
  return { before: semester, after: { start, end } };
}

// ---- Cancelled classes and holidays

export async function cancelClasses(env: Env, a: any) {
  const dates = futureRange(a), reason = text(a.reason, "reason", 120, false), today = istDate();
  let rows: { date: string; item_id: number; title: string }[];
  if (a.item_id === undefined) rows = dates.map((date) => ({ date, item_id: 0, title: "Holiday" }));
  else {
    const { items, semester } = await loadTimetable(env);
    const item = await activeItem(env, int(a.item_id, "item_id"));
    if (item.kind !== "class") fail(`"${item.title}" is not a class. Only classes can be cancelled. For a task, use skip_today.`);
    rows = dates.filter((d) => planFor(d, items, semester).some((i) => i.id === item.id)).map((date) => ({ date, item_id: item.id, title: item.title }));
    if (!rows.length) fail(`"${item.title}" is not on the timetable then.`);
  }
  await env.DB.prepare(
    `INSERT INTO days_off SELECT json_extract(value, '$.date'), json_extract(value, '$.item_id'), json_extract(value, '$.title'), ?1 FROM json_each(?2)
     WHERE true ON CONFLICT (date, item_id) DO UPDATE SET reason = excluded.reason`).bind(reason, JSON.stringify(rows)).run();
  if (dates[0] === today) await refreshToday(env, today);
  return { cancelled: rows.map((r) => ({ date: r.date, ...(r.item_id ? { class: r.title } : { holiday: true }) })), note: "These do not count in attendance. A class already ticked today stays attended. Daily tasks are not affected." };
}
export async function uncancelClasses(env: Env, a: any) {
  const dates = futureRange(a), id = a.item_id === undefined ? 0 : int(a.item_id, "item_id");
  const r = await env.DB.prepare("DELETE FROM days_off WHERE item_id = ? AND date BETWEEN ? AND ?").bind(id, dates[0], dates[dates.length - 1]).run();
  if (!r.meta.changes) fail(id ? "That class is not cancelled then." : "There is no holiday then.");
  if (dates[0] === istDate()) await refreshToday(env, istDate());
  return { removed: r.meta.changes };
}

// ---- Assignments and quizzes

export async function getBacklog(env: Env) {
  const today = istDate();
  const { results } = await env.DB.prepare("SELECT * FROM assignments WHERE done_date IS NULL ORDER BY due_date, title").all<any>();
  return { today, open: results.map((x) => assignmentView(x, today)) };
}
const kindOf = (v: unknown): string => (v === "assignment" || v === "quiz" ? v : fail("kind must be assignment or quiz."));
const findAssignment = async (env: Env, v: unknown) =>
  (await env.DB.prepare("SELECT * FROM assignments WHERE id = ?").bind(int(v, "assignment_id")).first<any>()) ?? fail("There is no assignment with that id. Read the backlog again.");

export async function addAssignment(env: Env, a: any) {
  const v = [text(a.title, "title", 120), text(a.course, "course", 60, false), kindOf(a.kind), day(a.due_date, "due_date")];
  const twin = await env.DB.prepare("SELECT 1 FROM assignments WHERE title = ? COLLATE NOCASE AND due_date = ?").bind(v[0], v[3]).first();
  if (twin) fail("The same title with the same due date is already saved.");
  const row = await env.DB.prepare("INSERT INTO assignments (title, course, kind, due_date, created_at) VALUES (?, ?, ?, ?, ?) RETURNING *").bind(...v, Date.now()).first();
  await planReminders(env);
  return { added: assignmentView(row, istDate()) };
}
export async function updateAssignment(env: Env, a: any) {
  const old = await findAssignment(env, a.assignment_id);
  if (old.done_date) fail("It is already finished, so it is part of your record. Mark it as not done first.");
  const row = await env.DB.prepare("UPDATE assignments SET title = ?, course = ?, kind = ?, due_date = ? WHERE id = ? RETURNING *").bind(
    a.title === undefined ? old.title : text(a.title, "title", 120), a.course === undefined ? old.course : text(a.course, "course", 60, false),
    a.kind === undefined ? old.kind : kindOf(a.kind), a.due_date === undefined ? old.due_date : day(a.due_date, "due_date"), old.id).first();
  await planReminders(env);
  return { before: assignmentView(old, istDate()), after: assignmentView(row, istDate()) };
}
export async function finishAssignment(env: Env, a: any) {
  const old = await findAssignment(env, a.assignment_id), done = bool(a.done, "done"), today = istDate();
  if (done === Boolean(old.done_date)) fail(done ? "It is already marked as done." : "It is not marked as done.");
  if (!done && old.done_date !== today) fail("It was finished on an earlier day, which is closed.");
  const row = await env.DB.prepare("UPDATE assignments SET done_at = ?, done_date = ? WHERE id = ? RETURNING *").bind(done ? Date.now() : null, done ? today : null, old.id).first();
  if (done) await closeReminder(env, today, "assignment", old.id);
  return { saved: assignmentView(row, today) };
}
export async function deleteAssignment(env: Env, a: any) {
  const old = await findAssignment(env, a.assignment_id);
  sameTitle(a.confirm_title, old.title);
  if (old.done_date) fail("It is finished, so it is part of your record and stays.");
  await env.DB.prepare("DELETE FROM assignments WHERE id = ?").bind(old.id).run();
  return { deleted_for_good: assignmentView(old, istDate()) };
}

// ---- LeetCode plan

const MAX_PROBLEMS = 15;
export async function getLeetcodePlan(env: Env, a: any) {
  const from = a.from === undefined ? istDate() : day(a.from, "from"), to = a.to === undefined ? addDays(from, 6) : day(a.to, "to");
  if (to < from || to > addDays(from, 61)) fail("Ask for 1 to 62 days, with from before to.");
  const [days, tasks] = await env.DB.batch<any>([
    env.DB.prepare("SELECT * FROM dsa_days WHERE date BETWEEN ? AND ? ORDER BY date").bind(from, to),
    env.DB.prepare("SELECT * FROM dsa_tasks WHERE date BETWEEN ? AND ? ORDER BY date, position").bind(from, to),
  ]);
  return { today: istDate(), days: days.results.map((d: any) => ({ date: d.date, ...planView(d, tasks.results.filter((t: any) => t.date === d.date)) })) };
}

interface PlanDay { date: string; focus: string; note: string; time: string; tasks: { title: string; done_at: number | null }[] }
async function readPlanDay(env: Env, date: string): Promise<PlanDay> {
  const [d, t] = await env.DB.batch<any>([
    env.DB.prepare("SELECT * FROM dsa_days WHERE date = ?").bind(date),
    env.DB.prepare("SELECT title, done_at FROM dsa_tasks WHERE date = ? ORDER BY position").bind(date),
  ]);
  return { date, focus: d.results[0]?.focus ?? "", note: d.results[0]?.note ?? "", time: d.results[0]?.time ?? "", tasks: t.results };
}
/** Saves whole days in one go. A day left without problems goes back to a plain LeetCode task. */
async function savePlanDays(env: Env, days: PlanDay[]) {
  const today = istDate();
  for (const d of days) {
    if (d.tasks.length > MAX_PROBLEMS) fail(`${d.date} would have more than ${MAX_PROBLEMS} problems.`);
    if (d.date === today && d.tasks.length < (await readPlanDay(env, today)).tasks.length) {
      const missed = await env.DB.prepare(
        "SELECT 1 FROM day_items d JOIN schedule_items s ON s.id = d.item_id AND s.plan = 'dsa' WHERE d.date = ? AND d.status = 'missed'").bind(addDays(today, -1)).first();
      if (missed) fail("LeetCode was missed yesterday, so today's list cannot get shorter. Problems can be swapped, or do the minimum version.");
    }
  }
  await env.DB.batch(days.flatMap((d) => [
    env.DB.prepare("DELETE FROM dsa_tasks WHERE date = ?").bind(d.date),
    d.tasks.length
      ? env.DB.prepare("INSERT INTO dsa_days (date, focus, note, time) VALUES (?, ?, ?, ?) ON CONFLICT (date) DO UPDATE SET focus = excluded.focus, note = excluded.note, time = excluded.time")
        .bind(d.date, d.focus, d.note, d.time)
      : env.DB.prepare("DELETE FROM dsa_days WHERE date = ?").bind(d.date),
    env.DB.prepare("INSERT INTO dsa_tasks (date, position, title, done_at) SELECT ?1, key, json_extract(value, '$.title'), json_extract(value, '$.done_at') FROM json_each(?2)")
      .bind(d.date, JSON.stringify(d.tasks)),
  ]));
  if (days.some((d) => d.date === today && d.tasks.length)) await syncPlan(env, today);
}
export async function setLeetcodeDay(env: Env, a: any) {
  const [date] = futureRange({ date: a.date });
  if (!Array.isArray(a.problems)) fail("problems must be a list.");
  const titles = a.problems.map((p: unknown) => text(p, "Each problem", 200));
  const old = await readPlanDay(env, date), solved = old.tasks.filter((t) => t.done_at);
  const isSolved = (title: string) => solved.some((t) => t.title.toLowerCase() === title.toLowerCase());
  await savePlanDays(env, [{
    date, focus: a.focus === undefined ? old.focus || "Added by you" : text(a.focus, "focus", 120),
    note: a.note === undefined ? old.note : text(a.note, "note", 400, false), time: a.time === undefined ? old.time : text(a.time, "time", 20, false),
    tasks: [...solved, ...titles.filter((t: string) => !isSolved(t)).map((title: string) => ({ title, done_at: null }))],
  }]);
  return { before: old.tasks.map((t) => t.title), after: (await getLeetcodePlan(env, { from: date, to: date })).days };
}
export async function moveLeetcode(env: Env, a: any) {
  const [from] = futureRange({ date: a.from }), [to] = futureRange({ date: a.to });
  if (from === to) fail("from and to are the same day.");
  if (a.positions !== undefined && (!Array.isArray(a.positions) || !a.positions.length)) fail("positions must be a list of numbers.");
  const source = await readPlanDay(env, from), goal = await readPlanDay(env, to);
  const moving = source.tasks.filter((t, n) => !t.done_at && (a.positions === undefined || a.positions.includes(n)));
  if (!moving.length) fail("There are no unsolved problems to move there.");
  await savePlanDays(env, [
    { ...source, tasks: source.tasks.filter((t) => !moving.includes(t)) },
    { ...goal, focus: goal.focus || source.focus, tasks: [...goal.tasks, ...moving] },
  ]);
  const day = async (d: string) => (await getLeetcodePlan(env, { from: d, to: d })).days[0] ?? { date: d, problems: [] };
  return { moved: moving.map((t) => t.title), from: await day(from), to: await day(to) };
}

// ---- Reminders and quotes

export async function setReminders(env: Env, a: any) {
  const old = await loadRules(env);
  const now = {
    max: a.max_per_day === undefined ? old.max : int(a.max_per_day, "max_per_day"),
    earliest: a.earliest === undefined ? old.earliest : minute(a.earliest, "earliest"),
    latest: a.latest === undefined ? old.latest : minute(a.latest, "latest"),
  };
  if (now.max < 1 || now.max > 10) fail("max_per_day must be 1 to 10.");
  if (now.earliest > 20 * 60) fail("earliest can be at most 20:00.");
  if (now.latest > 23 * 60 + 30) fail("latest can be at most 23:30.");
  if (now.latest < now.earliest + 60) fail("latest must be at least an hour after earliest.");
  const set = env.DB.prepare("INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  await env.DB.batch(Object.entries(now).map(([k, v]) => set.bind(`reminders_${k}`, String(v))));
  await replanReminders(env);
  const view = (r: typeof now) => ({ max_per_day: r.max, earliest: hhmm(r.earliest), latest: hhmm(r.latest) });
  return { before: view(old), after: view(now) };
}

const MIN_QUOTES = 60;
export async function addQuotes(env: Env, a: any) {
  if (!Array.isArray(a.quotes) || !a.quotes.length || a.quotes.length > 30) fail("quotes must be a list of 1 to 30.");
  const rows = a.quotes.map((q: any) => {
    const author = text(q?.author, "author", 100, false) || null, url = text(q?.source_url, "source_url", 500, false) || null;
    if (author && !/^https?:\/\/\S+$/.test(url ?? "")) fail("A quote with an author needs source_url, the page where its exact wording was read. Without one, leave the author out.");
    return { text: text(q?.text, "text", 300), author, source_url: author ? url : null };
  });
  const added = [], known = [];
  for (const r of rows) {
    const twin = await env.DB.prepare("SELECT 1 FROM quotes WHERE text = ? COLLATE NOCASE").bind(r.text).first();
    if (twin) { known.push(r.text); continue; }
    added.push(await env.DB.prepare("INSERT INTO quotes (text, author, source_url) VALUES (?, ?, ?) RETURNING id AS quote_id, text, author").bind(r.text, r.author, r.source_url).first());
  }
  return { added, already_saved: known };
}
export async function findQuotes(env: Env, a: any) {
  const search = text(a.search, "search", 100, false);
  const { results } = await env.DB.prepare(
    `SELECT id AS quote_id, text, author, last_used, hidden FROM quotes WHERE ?1 = '' OR instr(lower(text || ' ' || COALESCE(author, '')), lower(?1)) > 0
     ORDER BY last_used IS NULL, last_used DESC, id DESC LIMIT 20`).bind(search).all<any>();
  return { quotes: results.map((q) => ({ ...q, hidden: Boolean(q.hidden) })), note: "At most 20, last shown first." };
}
export async function hideQuote(env: Env, a: any) {
  const id = int(a.quote_id, "quote_id"), hidden = bool(a.hidden, "hidden");
  if (hidden) {
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM quotes WHERE hidden = 0 AND id != ?").bind(id).first<number>("n");
    if (left! < MIN_QUOTES) fail(`At least ${MIN_QUOTES} quotes must stay. Add new ones first.`);
  }
  const row = await env.DB.prepare("UPDATE quotes SET hidden = ? WHERE id = ? RETURNING text").bind(hidden ? 1 : 0, id).first<string>("text");
  if (row === null) return fail("There is no quote with that id.");
  if (hidden) await env.DB.prepare("DELETE FROM day_quotes WHERE date = ? AND quote_id = ?").bind(istDate(), id).run(); // today's card picks another
  return { text: row, hidden };
}

// ---- Looking back

export async function getHistory(env: Env, a: any) {
  const today = istDate(), to = a.to === undefined ? today : day(a.to, "to"), from = a.from === undefined ? addDays(to, -29) : day(a.from, "from");
  if (to < from || to > addDays(from, 366)) fail("Ask for 1 to 367 days, with from before to.");
  const [items, skips, work] = await env.DB.batch<any>([
    env.DB.prepare(
      `SELECT title, kind, SUM(status = 'done') AS done, SUM(status = 'missed') AS missed, SUM(status = 'pending') AS open_today,
         SUM(minimum_done) AS minimum_only, group_concat(CASE WHEN status = 'missed' THEN date END) AS missed_dates
       FROM day_items WHERE date BETWEEN ? AND ? GROUP BY item_id ORDER BY kind, title`).bind(from, to),
    env.DB.prepare("SELECT date, title, why, reason FROM skips WHERE date BETWEEN ? AND ? ORDER BY date DESC LIMIT 200").bind(from, to),
    env.DB.prepare("SELECT title, kind, due_date, done_date FROM assignments WHERE done_date BETWEEN ? AND ? ORDER BY done_date DESC LIMIT 100").bind(from, to),
  ]);
  return {
    from, to, today, note: "The app's record starts on 2026-12-23. Cancelled classes and holidays are not counted. A skipped task is also counted as missed once the day is over.",
    items: items.results.map((i: any) => ({ ...i, kind: undefined, type: typeName(i.kind), missed_dates: i.missed_dates?.split(",") ?? [] })),
    skips: skips.results, finished_assignments: work.results.map((w: any) => ({ ...w, late: w.done_date > w.due_date })),
  };
}
export { COLORS };
