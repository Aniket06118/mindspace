import { addDays, istDate, weekday } from "./dates.ts";
import { closeReminder } from "./targets.ts";

export interface ScheduleItem {
  id: number; title: string; detail: string; kind: "class" | "task" | "study"; color: string; days: string;
  start_min: number | null; end_min: number | null; semester_only: number; note_prompt: string | null;
  plan: string | null; minimum: string | null;
}
export interface Semester { start: string; end: string }

const ORDER = "start_min IS NULL, start_min, title";
const MAX_CATCH_UP_DAYS = 60;

/** What the timetable says for one date. */
export function planFor(date: string, items: ScheduleItem[], sem: Semester): ScheduleItem[] {
  const day = String(weekday(date));
  const inSemester = date >= sem.start && date <= sem.end;
  return items.filter((i) => i.days.includes(day) && (inSemester || !i.semester_only));
}

export async function loadTimetable(env: Env): Promise<{ items: ScheduleItem[]; semester: Semester; lastDay?: string }> {
  const [items, settings] = await env.DB.batch<any>([
    env.DB.prepare(`SELECT * FROM schedule_items WHERE active = 1 ORDER BY ${ORDER}`),
    env.DB.prepare("SELECT key, value FROM settings"),
  ]);
  const s = Object.fromEntries(settings.results.map((r: any) => [r.key, r.value]));
  return { items: items.results, semester: { start: s.semester_start, end: s.semester_end }, lastDay: s.last_day };
}

function insertDays(env: Env, dates: string[], items: ScheduleItem[], sem: Semester) {
  const rows = dates.flatMap((date) => planFor(date, items, sem).map((i) => ({ ...i, date })));
  const field = (name: string) => `json_extract(value, '$.${name}')`;
  const columns = ["date", "title", "detail", "kind", "color", "start_min", "end_min", "note_prompt"];
  return env.DB.prepare(
    `INSERT OR IGNORE INTO day_items (item_id, ${columns.join(", ")})
     SELECT ${field("id")}, ${columns.map(field).join(", ")} FROM json_each(?)
     WHERE ${field("kind")} != 'class' OR NOT EXISTS
       (SELECT 1 FROM days_off o WHERE o.date = ${field("date")} AND o.item_id IN (0, ${field("id")}))`,
  ).bind(JSON.stringify(rows));
}

/**
 * The day change. Creates today's list and marks everything left from earlier days as missed.
 * Runs every minute and before every read. If the timer was down, it fills in the skipped days.
 */
export async function rollDay(env: Env, today = istDate()): Promise<void> {
  const last = await env.DB.prepare("SELECT value FROM settings WHERE key = 'last_day'").first<string>("value");
  if (last && last >= today) return;

  const dates = [today];
  while (last && addDays(dates[0], -1) > last && dates.length < MAX_CATCH_UP_DAYS) dates.unshift(addDays(dates[0], -1));

  const { items, semester } = await loadTimetable(env);
  await env.DB.batch([
    insertDays(env, dates, items, semester),
    env.DB.prepare("UPDATE day_items SET status = 'missed' WHERE date < ? AND status = 'pending'").bind(today),
    env.DB.prepare(
      `INSERT INTO settings VALUES ('last_day', ?) ON CONFLICT (key) DO UPDATE SET value = MAX(value, excluded.value)`,
    ).bind(today),
  ]);
}

/**
 * After a timetable edit: rebuild today's unticked items. Ticked ones and past days are kept.
 * A task missed yesterday also stays for today, so removing it is not a way around the two-day rule.
 */
export async function refreshToday(env: Env, today = istDate()): Promise<void> {
  const { items, semester } = await loadTimetable(env);
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM day_items WHERE date = ?1 AND status = 'pending' AND NOT (
         kind = 'task' AND item_id NOT IN (SELECT value FROM json_each(?2))
         AND item_id IN (SELECT item_id FROM day_items WHERE date = ?3 AND status = 'missed'))`,
    ).bind(today, JSON.stringify(planFor(today, items, semester).map((i) => i.id)), addDays(today, -1)),
    insertDays(env, [today], items, semester),
  ]);
}

/** Seven (or any number of) days: records for today and earlier, the timetable for later days. */
export async function readDays(env: Env, from: string, count: number, today = istDate()) {
  const to = addDays(from, count - 1);
  const { items, semester } = await loadTimetable(env);
  const [records, due, planDays, planTasks, daysOff] = await env.DB.batch<any>([
    // must_do: a daily task that was missed the day before.
    env.DB.prepare(
      `SELECT d.*, s.plan, s.minimum, k.why AS skip_why, k.reason AS skip_reason, (d.kind = 'task' AND p.status IS 'missed') AS must_do
       FROM day_items d LEFT JOIN day_items p ON p.item_id = d.item_id AND p.date = date(d.date, '-1 day')
       LEFT JOIN schedule_items s ON s.id = d.item_id
       LEFT JOIN skips k ON k.date = d.date AND k.target_kind = 'item' AND k.target_id = d.item_id
       WHERE d.date BETWEEN ? AND ? ORDER BY d.start_min IS NULL, d.start_min, d.title`,
    ).bind(from, to),
    env.DB.prepare(
      `SELECT * FROM assignments WHERE due_date BETWEEN ?1 AND ?2
         OR (?3 BETWEEN ?1 AND ?2 AND ((done_date IS NULL AND due_date < ?3) OR done_date = ?3))
       ORDER BY due_date, title`,
    ).bind(from, to, today),
    env.DB.prepare("SELECT * FROM dsa_days WHERE date BETWEEN ? AND ?").bind(from, to),
    env.DB.prepare("SELECT date, position, title, done_at FROM dsa_tasks WHERE date BETWEEN ? AND ? ORDER BY date, position").bind(from, to),
    // A class deleted from the timetable no longer needs its later cancellations.
    env.DB.prepare(`SELECT * FROM days_off WHERE date BETWEEN ? AND ? AND
      (date < ? OR item_id = 0 OR item_id IN (SELECT id FROM schedule_items WHERE active = 1)) ORDER BY item_id`).bind(from, to, today),
  ]);
  // The LeetCode task carries that day's page of the DSA plan. Outside the plan's dates it is a plain task.
  const withPlan = (item: any, date: string) => {
    const day = item.plan === "dsa" && planDays.results.find((d: any) => d.date === date);
    return { ...item, plan: day ? { ...day, tasks: planTasks.results.filter((t: any) => t.date === date) } : null };
  };

  return Array.from({ length: count }, (_, n) => {
    const date = addDays(from, n);
    const off = daysOff.results.filter((o: any) => o.date === date);
    const cancelled = (i: ScheduleItem) => i.kind === "class" && off.some((o: any) => o.item_id === 0 || o.item_id === i.id);
    return {
      date,
      off: off.map((o: any) => ({ item_id: o.item_id, title: o.title, reason: o.reason })),
      items: (date > today
        ? planFor(date, items, semester).filter((i) => !cancelled(i)).map((i) => ({ ...i, item_id: i.id, status: "planned", must_do: 0 }))
        : records.results.filter((r: any) => r.date === date)).map((i: any) => withPlan(i, date)),
      // Today also carries anything overdue, and anything finished today.
      due: due.results.filter((a: any) => a.due_date === date ||
        (date === today && ((!a.done_date && a.due_date < today) || a.done_date === today))),
    };
  });
}

export async function tick(env: Env, itemId: number, done: boolean, note: string, today = istDate()): Promise<string | null> {
  const row = await env.DB.prepare("SELECT note_prompt, note FROM day_items WHERE date = ? AND item_id = ?")
    .bind(today, itemId).first<{ note_prompt: string | null; note: string | null }>();
  if (!row) return "This item is not on today's list.";
  const planned = await env.DB.prepare(
    "SELECT 1 FROM schedule_items s JOIN dsa_days d ON d.date = ? WHERE s.id = ? AND s.plan = 'dsa'",
  ).bind(today, itemId).first();
  if (planned) return "Tick the problems from today's plan instead.";
  if (done && row.note_prompt && !note && !row.note) return `${row.note_prompt} is needed.`;
  await env.DB.prepare(
    "UPDATE day_items SET status = ?, done_at = ?, minimum_done = 0, note = COALESCE(?, note) WHERE date = ? AND item_id = ?",
  ).bind(done ? "done" : "pending", done ? Date.now() : null, note || null, today, itemId).run();
  if (done) await closeReminder(env, today, "item", itemId);
  return null;
}

/** The minimum version: only for a task missed the day before, so the streak of misses stops at one. */
export async function tickMinimum(env: Env, itemId: number, done: boolean, note: string, today = istDate()): Promise<string | null> {
  const row = await env.DB.prepare(
    `SELECT d.note_prompt, d.note, s.minimum, p.status AS yesterday FROM day_items d
     LEFT JOIN schedule_items s ON s.id = d.item_id
     LEFT JOIN day_items p ON p.item_id = d.item_id AND p.date = ? WHERE d.date = ? AND d.item_id = ?`,
  ).bind(addDays(today, -1), today, itemId).first<any>();
  if (!row?.minimum || row.yesterday !== "missed") return "The minimum version is only for a task you missed yesterday.";
  if (done && row.note_prompt && !note && !row.note) return `${row.note_prompt} is needed.`;
  await env.DB.prepare(
    "UPDATE day_items SET status = ?, done_at = ?, minimum_done = ?, note = COALESCE(?, note) WHERE date = ? AND item_id = ?",
  ).bind(done ? "done" : "pending", done ? Date.now() : null, done ? 1 : 0, note || null, today, itemId).run();
  if (done) await closeReminder(env, today, "item", itemId);
  return null;
}

/** "Done" on a notification: ticks the whole task, including every line of today's DSA plan. */
export async function finishTask(env: Env, itemId: number, note: string, today = istDate()): Promise<string | null> {
  const { results } = await env.DB.prepare(
    "SELECT t.position FROM dsa_tasks t JOIN schedule_items s ON s.id = ? AND s.plan = 'dsa' WHERE t.date = ? ORDER BY t.position",
  ).bind(itemId, today).all<{ position: number }>();
  if (!results.length) return tick(env, itemId, true, note, today);
  await env.DB.prepare("UPDATE dsa_tasks SET done_at = ? WHERE date = ? AND done_at IS NULL").bind(Date.now(), today).run();
  return tickPlan(env, results[0].position, true, today);
}

/** Ticks one line of today's DSA plan. LeetCode counts as done only when every line is ticked. */
export async function tickPlan(env: Env, position: number, done: boolean, today = istDate()): Promise<string | null> {
  const r = await env.DB.prepare("UPDATE dsa_tasks SET done_at = ? WHERE date = ? AND position = ?")
    .bind(done ? Date.now() : null, today, position).run();
  if (!r.meta.changes) return "This is not in today's plan.";
  await syncPlan(env, today);
  return null;
}

/** Sets LeetCode's own tick from its list. Only call it on a day that has plan lines. */
export async function syncPlan(env: Env, today: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE day_items SET (status, done_at) =
       (SELECT CASE WHEN COUNT(done_at) = COUNT(*) OR day_items.minimum_done THEN 'done' ELSE 'pending' END,
               CASE WHEN COUNT(done_at) = COUNT(*) OR day_items.minimum_done THEN MAX(done_at) END FROM dsa_tasks WHERE date = ?1)
     WHERE date = ?1 AND item_id IN (SELECT id FROM schedule_items WHERE plan = 'dsa')`,
  ).bind(today).run();
  const lc = await env.DB.prepare(
    "SELECT d.item_id FROM day_items d JOIN schedule_items s ON s.id = d.item_id AND s.plan = 'dsa' WHERE d.date = ? AND d.status = 'done'",
  ).bind(today).first<number>("item_id");
  if (lc) await closeReminder(env, today, "item", lc);
}
