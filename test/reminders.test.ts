import assert from "node:assert/strict";
import test from "node:test";
import { addDays, istDate, istMinute, istTime } from "../src/dates.ts";
import { finishTask, readDays, rollDay, tick, tickMinimum, tickPlan } from "../src/days.ts";
import { quoteOfDay, takeQuote } from "../src/quotes.ts";
import { getReminder, pickMinute, planOnce, planReminders, sendDue, skip, snooze } from "../src/reminders.ts";
import { openTargets } from "../src/targets.ts";
// @ts-ignore
import { makeVapidKeys } from "../scripts/keys.mjs";
import { makeEnv } from "./fake-d1.ts";

const D = "2027-01-11", at = (hhmm: string, d = D) => Date.parse(`${d}T${hhmm}:00+05:30`);
const all = async (env: any, sql: string) => (await env.DB.prepare(sql).all()).results;
const LC = 11, GYM = 12, GATE = 13;

/** A day with one device, and a fake push service that accepts everything. */
async function withDevice(t: any, status = 201) {
  const k = await makeVapidKeys();
  const env = { ...makeEnv(), VAPID_PUBLIC_KEY: k.publicKey, VAPID_PRIVATE_KEY: k.privateKey };
  await env.DB.prepare("INSERT INTO push_subscriptions VALUES ('https://push.example/1', ?, 'BTBZMqHH6r4Tts7J_aSIgg', 'https://x', 0)").bind(k.publicKey).run();
  let sent = 0;
  t.mock.method(globalThis, "fetch", async () => { sent++; return new Response("", { status }); });
  return { env: env as any, sent: () => sent };
}

test("IST clock helpers", () => {
  assert.equal(istMinute(at("00:00")), 0);
  assert.equal(istMinute(at("23:59")), 1439);
  assert.equal(istTime(D, 61), at("01:01"));
});

test("random times stay in the window, avoid classes, and vary", () => {
  const busy: [number, number][] = [[540, 600], [1020, 1080]];
  const seen = new Set<number>();
  for (let i = 0; i < 2000; i++) {
    const m = pickMinute({ start_min: null, end_min: null }, 0, busy, [])!;
    assert.ok(m >= 600 && m <= 1260 && !(m >= 1020 && m < 1080), String(m));
    seen.add(m);
  }
  assert.ok(seen.size > 300);
  for (let i = 0; i < 500; i++) {
    const gym = pickMinute({ start_min: 1140, end_min: 1260 }, 0, [], [])!;
    assert.ok(gym >= 1140 && gym <= 1320);
    const late = pickMinute({ start_min: 1080, end_min: 1140 }, 1290, [], [])!;
    assert.ok(late >= 1295 && late <= 1350);
  }
  assert.equal(pickMinute({ start_min: null, end_min: null }, 1348, [], []), null);
});

test("three tasks get one reminder each, classes none, and planning twice adds nothing", async () => {
  const env = makeEnv();
  await rollDay(env, D);
  await planOnce(env, at("00:01")); await planOnce(env, at("00:02")); await planReminders(env, at("00:03"));
  const r = await all(env, "SELECT target_id FROM reminders ORDER BY target_id");
  assert.deepEqual(r.map((x: any) => x.target_id), [LC, GYM, GATE]);
});

test("never more than three a day, and what is due comes first", async () => {
  for (let i = 0; i < 20; i++) {
    const env = makeEnv();
    await rollDay(env, D); await rollDay(env, addDays(D, 1));
    await env.DB.prepare("UPDATE day_items SET status = 'done' WHERE date = ? AND item_id != 12").bind(D).run(); // only gym was missed
    await env.DB.prepare("INSERT INTO assignments (title, kind, due_date, created_at) VALUES ('Late', 'assignment', ?, 0), ('Far', 'quiz', ?, 0)").bind(D, addDays(D, 9)).run();
    await planReminders(env, at("08:00", addDays(D, 1)));
    const r = (await all(env, "SELECT target_kind || target_id AS t FROM reminders")).map((x: any) => x.t);
    assert.equal(r.length, 3);
    assert.ok(r.includes("assignment1") && r.includes("item12") && !r.includes("assignment2"), r.join());
  }
});

test("a finished task is not sent; an open one is, with a title and a quote", async (t) => {
  const { env, sent } = await withDevice(t);
  await rollDay(env, D); await planReminders(env, at("08:00"));
  await tick(env, GYM, true, "", D);
  await env.DB.prepare("UPDATE day_items SET status = 'done' WHERE item_id = 13").run(); // done without closing its reminder
  await sendDue(env, at("23:00"));
  const r = Object.fromEntries((await all(env, "SELECT * FROM reminders")).map((x: any) => [x.target_id, x]));
  assert.deepEqual([r[LC].status, r[GYM].status, r[GATE].status], ["sent", "done", "cancelled"]);
  assert.equal(sent(), 1);
  assert.match(r[LC].title, /LeetCode/);
  assert.ok(r[LC].body.length > 5 && !/[{}]/.test(r[LC].title));
});

test("a failed send is retried with the same words, then given up", async (t) => {
  const { env } = await withDevice(t, 500);
  await rollDay(env, D); await planReminders(env, at("08:00"));
  await env.DB.prepare("DELETE FROM reminders WHERE target_id != 11").run();
  let now = at("22:00"), words = "";
  for (let i = 1; i <= 5; i++) {
    await sendDue(env, now); now += 61_000;
    const [r] = await all(env, "SELECT * FROM reminders");
    if (i === 1) words = r.title + r.body;
    assert.equal(r.title + r.body, words);
    assert.equal(r.status, i < 5 ? "scheduled" : "failed");
  }
});

test("two snoozes, then no more; none past midnight", async (t) => {
  const { env } = await withDevice(t);
  await rollDay(env, D); await planReminders(env, at("08:00"));
  await env.DB.prepare("DELETE FROM reminders WHERE target_id != 11").run();
  const get = async () => (await getReminder(env, (await all(env, "SELECT id FROM reminders"))[0].id))!;
  assert.equal(typeof await snooze(env, await get(), 20, at("18:00")), "string"); // not sent yet
  await env.DB.prepare("UPDATE reminders SET due_at = ?").bind(at("18:00")).run();
  await sendDue(env, at("18:00"));
  assert.equal(await snooze(env, await get(), 20, at("18:00")), at("18:20"));
  await sendDue(env, at("18:19")); assert.equal((await get()).status, "scheduled");
  await sendDue(env, at("18:20")); assert.equal((await get()).status, "sent");
  assert.match(String(await snooze(env, await get(), 400, at("18:20"))), /midnight/);
  assert.equal(await snooze(env, await get(), 30, at("18:20")), at("18:50"));
  await sendDue(env, at("18:50"));
  assert.match(String(await snooze(env, await get(), 20, at("18:50"))), /No snoozes left/);
});

test("skip needs a reason, saves it, and is refused the next day", async (t) => {
  const { env } = await withDevice(t);
  await rollDay(env, D); await planReminders(env, at("08:00"));
  const gym = async (d: string) => (await getReminder(env, (await env.DB.prepare("SELECT id FROM reminders WHERE target_id = 12 AND date = ?").bind(d).first("id"))))!;
  assert.match((await skip(env, await gym(D), "important", "", D))!, /why/);
  assert.match((await skip(env, await gym(D), "lazy", "because", D))!, /Choose/);
  assert.equal(await skip(env, await gym(D), "important", "Family function", D), null);
  assert.equal((await gym(D)).status, "skipped");
  assert.equal((await all(env, "SELECT * FROM skips"))[0].reason, "Family function");
  const N = addDays(D, 1);
  await rollDay(env, N); await planReminders(env, at("08:00", N));
  assert.match((await skip(env, await gym(D), "important", "again", N))!, /over/);
  assert.match((await skip(env, await gym(N), "important", "Again", N))!, /two days/);
  const row = (await readDays(env, D, 1, N))[0].items.find((i: any) => i.item_id === GYM);
  assert.deepEqual([row.status, row.skip_reason], ["missed", "Family function"]);
});

test("the minimum version is only for the second day, and counts", async () => {
  const env = makeEnv(), N = addDays(D, 1), N2 = addDays(D, 2);
  await rollDay(env, D);
  assert.match((await tickMinimum(env, GYM, true, "", D))!, /only for a task you missed/);
  await rollDay(env, N);
  assert.match((await tickMinimum(env, GATE, true, "", N))!, /Topic/);
  assert.equal(await tickMinimum(env, GATE, true, "Graphs", N), null);
  assert.equal(await tickMinimum(env, LC, true, "", N), null);
  const status = async () => (await all(env, `SELECT status FROM day_items WHERE item_id = 11 AND date = '${N}'`))[0].status;
  assert.equal(await tickPlan(env, 0, true, N), null); assert.equal(await tickPlan(env, 0, false, N), null);
  assert.equal(await status(), "done"); // unticking a problem does not undo the minimum
  assert.equal(await tickMinimum(env, LC, false, "", N), null); assert.equal(await status(), "pending");
  await tickMinimum(env, LC, true, "", N);
  await rollDay(env, N2);
  assert.deepEqual((await openTargets(env, N2)).filter((x) => x.must_do).map((x) => x.id), [GYM]);
});

test("Done on a notification ticks the whole LeetCode list", async () => {
  const env = makeEnv(), S = "2027-01-16"; // three problems
  await rollDay(env, S);
  assert.equal(await finishTask(env, LC, "", S), null);
  assert.deepEqual((await all(env, `SELECT COUNT(*) AS n FROM dsa_tasks WHERE date = '${S}' AND done_at IS NOT NULL`))[0].n, 3);
  assert.equal((await all(env, "SELECT status FROM day_items WHERE item_id = 11"))[0].status, "done");
  assert.match((await finishTask(env, GATE, "", S))!, /Topic/);
});

test("no quote repeats within 60 days at four a day", async () => {
  const env = makeEnv(), last = new Map<number, number>();
  for (let d = 0; d < 130; d++) for (let i = 0; i < 4; i++) {
    const q = i ? await takeQuote(env, addDays(D, d)) : (await quoteOfDay(env, addDays(D, d)))!;
    assert.ok(!last.has(q.id) || d - last.get(q.id)! >= 60, `repeat after ${d - last.get(q.id)!} days`);
    last.set(q.id, d);
  }
  assert.ok((await all(env, "SELECT * FROM quotes WHERE author IS NOT NULL AND source_url NOT LIKE 'http%'")).length === 0);
});
