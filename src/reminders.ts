import { istDate, istMinute, istTime } from "./dates.ts";
import { heading, quoteLine, takeQuote } from "./quotes.ts";
import { closeReminder, findTarget, openTargets, type Target, type TargetKind } from "./targets.ts";
import { sendPush, type Subscription } from "./webpush.ts";

// These three are settings, so Claude's connector can change them. Snoozes do not count towards max.
export interface Rules { max: number; earliest: number; latest: number }
export const DEFAULT_RULES: Rules = { max: 3, earliest: 10 * 60, latest: 22 * 60 + 30 };
export async function loadRules(env: Env): Promise<Rules> {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'reminders\\_%' ESCAPE '\\'").all<any>();
  const get = (name: keyof Rules) => Number(results.find((r) => r.key === `reminders_${name}`)?.value ?? DEFAULT_RULES[name]);
  return { max: get("max"), earliest: get("earliest"), latest: get("latest") };
}

// The other rules. Change them here.
export const MAX_SNOOZES = 2;      // for one reminder
const ANY_TIME_END = 21 * 60;      // the window for tasks without a time slot runs from "earliest" to this
const AFTER_SLOT = 60;             // a timed task may be reminded from its start until this long after its end
const LAST_SNOOZE = 23 * 60 + 50;  // the day ends at midnight
const GAP = 25;                    // minutes kept between two reminders when possible

const MAX_ATTEMPTS = 5;
const STUCK_MS = 5 * 60_000;

export interface Reminder {
  id: string; date: string | null; target_kind: TargetKind | null; target_id: number | null;
  title: string; body: string; attempts: number; snooze_count: number; status: string; due_at: number;
}

// ---- Planning

/** A random minute in the window, away from classes and other reminders if there is room. Null if the day is over. */
export function pickMinute(t: Pick<Target, "start_min" | "end_min">, now: number, busy: [number, number][], taken: number[], random = Math.random, rules = DEFAULT_RULES): number | null {
  const earliest = now + 5;
  let from = Math.max(t.start_min ?? rules.earliest, earliest);
  let to = Math.min(t.end_min === null ? ANY_TIME_END : t.end_min + AFTER_SLOT, rules.latest);
  if (from > to) [from, to] = [earliest, rules.latest]; // the window has passed: any time left tonight
  if (from > to) return null;
  let minute = from;
  for (let tries = 0; tries < 40; tries++) {
    minute = from + Math.floor(random() * (to - from + 1));
    if (!busy.some(([a, b]) => minute >= a && minute < b) && !taken.some((m) => Math.abs(m - minute) < GAP)) break;
  }
  return minute;
}

/** What matters most: an assignment that is due, then a task missed yesterday, then the rest in random order. */
function byUrgency(targets: Target[], today: string): Target[] {
  const rank = (t: Target) => (t.due_date ? (t.due_date <= today ? 0 : 2) : t.must_do ? 1 : 3);
  return targets.map((t) => ({ t, r: rank(t) + Math.random() / 2 })).sort((a, b) => a.r - b.r).map((x) => x.t);
}

/** Fills today up to the daily limit. Safe to call again whenever today's list changes. */
export async function planReminders(env: Env, now = Date.now()): Promise<void> {
  const today = istDate(now);
  const rules = await loadRules(env);
  const [rows, classes] = await env.DB.batch<any>([
    env.DB.prepare("SELECT target_kind, target_id, status, due_at, sent_at, snooze_count FROM reminders WHERE date = ?").bind(today),
    env.DB.prepare("SELECT start_min, end_min FROM day_items WHERE date = ? AND kind = 'class' AND start_min IS NOT NULL").bind(today),
  ]);
  // A reminder uses one of the places if it was sent or still will be.
  const used = rows.results.filter((r: any) => ["scheduled", "sending", "sent"].includes(r.status) || r.sent_at || r.snooze_count);
  const free = rules.max - used.length;
  if (free <= 0) return;

  const busy = classes.results.map((c: any) => [c.start_min, c.end_min] as [number, number]);
  const taken: number[] = used.map((r: any) => istMinute(r.due_at));
  const open = (await openTargets(env, today)).filter((t) => !rows.results.some((r: any) => r.target_kind === t.kind && r.target_id === t.id));
  const plan = [];
  for (const t of byUrgency(open, today).slice(0, free)) {
    const minute = pickMinute(t, istMinute(now), busy, taken, Math.random, rules);
    if (minute === null) continue;
    taken.push(minute);
    plan.push({ id: crypto.randomUUID(), kind: t.kind, target: t.id, due: istTime(today, minute) + Math.floor(Math.random() * 60_000) });
  }
  if (!plan.length) return;
  await env.DB.prepare(
    `INSERT OR IGNORE INTO reminders (id, date, target_kind, target_id, title, body, status, due_at, created_at)
     SELECT json_extract(value, '$.id'), ?1, json_extract(value, '$.kind'), json_extract(value, '$.target'), '', '', 'scheduled', json_extract(value, '$.due'), ?2
     FROM json_each(?3)`,
  ).bind(today, now, JSON.stringify(plan)).run();
}

/** After a timetable edit: reminders not sent yet get new times. */
export async function replanReminders(env: Env): Promise<void> {
  await env.DB.prepare("DELETE FROM reminders WHERE date = ? AND status = 'scheduled' AND snooze_count = 0 AND attempts = 0").bind(istDate()).run();
  await planReminders(env);
}

/** Plans the day once. Runs every minute, so it also catches up after an outage. */
export async function planOnce(env: Env, now = Date.now()): Promise<void> {
  const today = istDate(now);
  const planned = await env.DB.prepare("SELECT value FROM settings WHERE key = 'reminders_day'").first<string>("value");
  if (planned === today) return;
  await planReminders(env, now);
  await env.DB.prepare("INSERT INTO settings VALUES ('reminders_day', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(today).run();
}

// ---- Sending

/** Sends every reminder that is due. Safe to run twice at once: each reminder is claimed first. */
export async function sendDue(env: Env, now = Date.now()): Promise<void> {
  const { results: due } = await env.DB.prepare(
    `UPDATE reminders SET status = 'sending', claimed_at = ?1, attempts = attempts + 1
     WHERE id IN (
       SELECT id FROM reminders
       WHERE (status = 'scheduled' AND due_at <= ?1) OR (status = 'sending' AND claimed_at < ?2)
       ORDER BY due_at LIMIT 5)
     RETURNING *`,
  ).bind(now, now - STUCK_MS).all<Reminder>();
  if (!due.length) return;

  const { results: subs } = await env.DB.prepare(
    "SELECT endpoint, p256dh, auth, origin FROM push_subscriptions",
  ).all<Subscription & { origin: string }>();

  for (const r of due) {
    const payload = await compose(env, r, istDate(now));
    if (!payload) {
      await env.DB.prepare("UPDATE reminders SET status = 'cancelled' WHERE id = ? AND status = 'sending'").bind(r.id).run();
      continue;
    }
    const outcomes = await Promise.all(subs.map((s) => sendOne(env, payload, s)));
    const failures = outcomes.filter(Boolean).join("; ");
    if (outcomes.includes(null)) {
      if (failures) console.error("reminder missed one device", r.id, failures);
      // The status check keeps a very fast Done or Snooze tap from being overwritten.
      await env.DB.prepare("UPDATE reminders SET status = 'sent', sent_at = ?, error = NULL WHERE id = ? AND status = 'sending'")
        .bind(Date.now(), r.id).run();
      continue;
    }
    const error = failures || "No device has notifications turned on";
    const retry = subs.length > 0 && r.attempts < MAX_ATTEMPTS;
    console.error("reminder not sent", r.id, error);
    await env.DB.prepare("UPDATE reminders SET status = ?, due_at = ?, error = ? WHERE id = ? AND status = 'sending'")
      .bind(retry ? "scheduled" : "failed", now + 60_000, error, r.id).run();
  }
}

/** The notification itself. Null if there is nothing left to remind about. */
async function compose(env: Env, r: Reminder, today: string): Promise<object | null> {
  const buttons = { canSnooze: r.snooze_count < MAX_SNOOZES, canSkip: false, doneOpensApp: false };
  if (!r.date) return { id: r.id, title: r.title, body: r.body, ...buttons };
  const t = r.date === today ? await findTarget(env, today, r.target_kind!, r.target_id!) : null;
  if (!t) return null;
  // Written once for each sending, so a retry does not use up another quote.
  if (r.attempts === 1 || !r.title) {
    r.title = heading(t.title, Boolean(t.must_do), r.snooze_count);
    if (!r.body) r.body = quoteLine(await takeQuote(env, today));
    await env.DB.prepare("UPDATE reminders SET title = ?, body = ? WHERE id = ?").bind(r.title, r.body, r.id).run();
  }
  return { id: r.id, target: `${t.kind}-${t.id}`, title: r.title, body: r.body, ...buttons, canSkip: !t.must_do, doneOpensApp: Boolean(t.note_prompt) };
}

/** Returns null on success, or a short error. */
async function sendOne(env: Env, payload: object, s: Subscription & { origin: string }): Promise<string | null> {
  try {
    const res = await sendPush(s, payload, {
      publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY,
      // The contact is the app's own address, so no email goes to the push service.
      subject: s.origin.startsWith("https://") ? s.origin : "https://localhost",
    });
    if (res.ok) return null;
    if (res.status === 404 || res.status === 410) {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(s.endpoint).run();
      return "This device's subscription expired. Turn notifications on again";
    }
    return `Push service said ${res.status}: ${(await res.text()).slice(0, 120)}`;
  } catch (e) {
    return `Could not reach push service: ${(e as Error).message}`;
  }
}

// ---- Answers

export const getReminder = (env: Env, id: string) =>
  env.DB.prepare("SELECT * FROM reminders WHERE id = ?").bind(id).first<Reminder & { delivered_at: number | null; done_at: number | null; error: string | null }>();

export async function markDone(env: Env, id: string): Promise<void> {
  await env.DB.prepare("UPDATE reminders SET status = 'done', done_at = ? WHERE id = ? AND status != 'done'").bind(Date.now(), id).run();
}

/** Only a reminder that has been sent can be snoozed, so a double tap counts once. */
export async function snooze(env: Env, r: Reminder, minutes: number, now = Date.now()): Promise<number | string> {
  if (!["sent", "sending"].includes(r.status)) return "This reminder is already done or snoozed.";
  if (r.snooze_count >= MAX_SNOOZES) return "No snoozes left. Do it now.";
  const dueAt = now + minutes * 60_000;
  if (r.date && dueAt > istTime(r.date, LAST_SNOOZE)) return "That is too close to midnight, when the day ends.";
  const res = await env.DB.prepare(
    `UPDATE reminders SET status = 'scheduled', due_at = ?, attempts = 0, sent_at = NULL, delivered_at = NULL,
       snooze_count = snooze_count + 1 WHERE id = ? AND status IN ('sent', 'sending') AND snooze_count = ?`,
  ).bind(dueAt, r.id, r.snooze_count).run();
  return res.meta.changes ? dueAt : "This reminder is already done or snoozed.";
}

export async function skip(env: Env, r: Pick<Reminder, "date" | "target_kind" | "target_id">, why: unknown, reason: string, today = istDate()): Promise<string | null> {
  if (r.date !== today) return "That day is over.";
  if (why !== "important" && why !== "other") return "Choose important work or other reason.";
  if (reason.length < 3) return "Type why you are skipping.";
  const t = await findTarget(env, today, r.target_kind!, r.target_id!);
  if (!t) return "This is already finished or skipped.";
  if (t.must_do) return "Not two days in a row. Do the minimum version instead.";
  await env.DB.prepare("INSERT OR IGNORE INTO skips (date, target_kind, target_id, title, why, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(today, t.kind, t.id, t.title, why, reason, Date.now()).run();
  await closeReminder(env, today, t.kind, t.id, "skipped");
  return null;
}
