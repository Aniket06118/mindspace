import assert from "node:assert/strict";
import test from "node:test";
import { addDays, isDate, istDate, mondayOf, weekday } from "../src/dates.ts";
import { readDays, refreshToday, rollDay, tick, tickPlan } from "../src/days.ts";
import { coreRoutes } from "../src/routes.ts";
import { makeEnv } from "./fake-d1.ts";

const day = async (env: any, date: string, today = date) => (await readDays(env, date, 1, today))[0];
const find = (d: any, title: string) => d.items.find((i: any) => i.title === title);
const names = (d: any) => d.items.map((i: any) => i.title);

test("the day changes at midnight IST", () => {
  assert.equal(istDate(Date.parse("2027-01-11T18:29:59Z")), "2027-01-11");
  assert.equal(istDate(Date.parse("2027-01-11T18:30:00Z")), "2027-01-12");
});

test("date helpers", () => {
  assert.equal(weekday("2027-01-11"), 1);
  assert.equal(weekday("2027-01-17"), 7);
  assert.equal(mondayOf("2027-01-17"), "2027-01-11");
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  assert.ok(!isDate("2027-02-30") && !isDate("x") && !isDate(null));
});

test("timetable matches the spec, in time order", async () => {
  const env = makeEnv();
  const week = await readDays(env, "2027-01-11", 7, "2026-12-23");
  assert.deepEqual(week.map((d) => d.items.filter((i: any) => i.kind === "class").length), [2, 3, 4, 3, 2, 0, 0]);
  assert.deepEqual(names(week[2]), [
    "Intro to Machine Learning, lecture", "Reinforcement Learning, practical", "Software Engineering, practical",
    "Computer Vision / Deep Learning, lecture", "LeetCode", "Gym", "GATE prep"]);
  assert.ok(names(week[5]).includes("College weekly studies"));
});

test("classes only appear inside the semester, both end dates included", async () => {
  const env = makeEnv();
  const has = async (d: string) => (await day(env, d, "2026-12-23")).items.some((i: any) => i.kind === "class");
  assert.deepEqual([await has("2027-01-08"), await has("2027-01-11"), await has("2027-04-29"), await has("2027-04-30")],
    [false, true, true, false]);
});

test("a missed task is must-do next day, does not pile up, and clears once done", async () => {
  const env = makeEnv();
  await rollDay(env, "2027-01-11");
  await tick(env, find(await day(env, "2027-01-11"), "Gym").item_id, true, "", "2027-01-11");
  await rollDay(env, "2027-01-12");
  const mon = await day(env, "2027-01-11", "2027-01-12");
  assert.equal(find(mon, "Gym").status, "done");
  assert.equal(find(mon, "LeetCode").status, "missed");
  const tue = await day(env, "2027-01-12");
  assert.equal(find(tue, "LeetCode").must_do, 1);
  assert.equal(find(tue, "Gym").must_do, 0);
  assert.equal(names(tue).filter((n: string) => n === "LeetCode").length, 1);
  await tickPlan(env, 0, true, "2027-01-12");
  await rollDay(env, "2027-01-13");
  const wed = await day(env, "2027-01-13");
  assert.equal(find(wed, "LeetCode").must_do, 0);
  assert.ok(wed.items.filter((i: any) => i.kind === "class").every((i: any) => !i.must_do));
});

test("day change can run twice, and fills in days if the timer was down", async () => {
  const env = makeEnv();
  await rollDay(env, "2027-01-11");
  await tick(env, 12, true, "", "2027-01-11");
  await rollDay(env, "2027-01-11");
  assert.equal(find(await day(env, "2027-01-11"), "Gym").status, "done");
  await rollDay(env, "2027-01-14");
  assert.equal(find(await day(env, "2027-01-12", "2027-01-14"), "Gym").status, "missed");
  assert.equal(find(await day(env, "2027-01-13", "2027-01-14"), "Gym").status, "missed");
  assert.equal(find(await day(env, "2027-01-14"), "Gym").status, "pending");
});

test("GATE prep needs a topic", async () => {
  const env = makeEnv();
  await rollDay(env, "2027-01-11");
  assert.match((await tick(env, 13, true, "", "2027-01-11"))!, /Topic studied/);
  assert.equal(await tick(env, 13, true, "Graphs", "2027-01-11"), null);
  assert.equal(find(await day(env, "2027-01-11"), "GATE prep").note, "Graphs");
});

test("editing the timetable changes today, but not ticked items or history", async () => {
  const env = makeEnv();
  await rollDay(env, "2027-01-11");
  await rollDay(env, "2027-01-12");
  await tickPlan(env, 0, true, "2027-01-12");
  await env.DB.prepare("UPDATE schedule_items SET title = title || ' new'").run();
  await refreshToday(env, "2027-01-12");
  const today = await day(env, "2027-01-12");
  assert.ok(find(today, "Gym new"));
  assert.equal(find(today, "LeetCode").status, "done");
  assert.ok(find(await day(env, "2027-01-11", "2027-01-12"), "Gym"));
});

test("overdue assignments follow today, and leave once done", async () => {
  const env = makeEnv();
  const T = istDate();
  const post = (p: string, b: any) => coreRoutes(new URL(`http://x${p}`), "POST", b, env);
  const get = async (p: string) => (await coreRoutes(new URL(`http://x${p}`), "GET", {}, env))!.json() as any;
  await post("/api/assignments", { title: "Late one", kind: "assignment", dueDate: addDays(T, -2) });
  await post("/api/assignments", { title: "Later quiz", kind: "quiz", dueDate: addDays(T, 9) });
  assert.deepEqual((await get("/api/day")).due.map((a: any) => a.title), ["Late one"]);
  assert.equal((await get("/api/backlog")).items.length, 2);
  await post("/api/assignments/done", { id: 1, done: true });
  assert.deepEqual((await get("/api/backlog")).items.map((a: any) => a.title), ["Later quiz"]);
  assert.equal((await get("/api/day")).due[0].done_date, T);
});

test("bad input is refused", async () => {
  const env = makeEnv();
  const status = async (p: string, b: any) => (await coreRoutes(new URL(`http://x${p}`), "POST", b, env))!.status;
  const item = { title: "A", kind: "class", color: "blue", days: "1", start: 60, end: 120 };
  assert.equal(await status("/api/timetable", item), 200);
  for (const bad of [{ title: " " }, { days: "" }, { days: "8" }, { end: null }, { end: 60 }, { kind: "x" }, { color: "x" }, { end: 1441 }]) {
    assert.equal(await status("/api/timetable", { ...item, ...bad }), 400, JSON.stringify(bad));
  }
  assert.equal(await status("/api/day/tick", { date: "2020-01-01", itemId: 12, done: true }), 409);
  assert.equal(await status("/api/semester", { start: "2027-05-01", end: "2027-04-01" }), 400);
  assert.equal(await status("/api/assignments", { title: "x", kind: "quiz", dueDate: "2027-02-30" }), 400);
});

test("LeetCode follows the DSA plan, needs the whole list, and nothing carries over", async () => {
  const env = makeEnv();
  await rollDay(env, "2026-12-23");
  const lc = async (d: string, today = d) => find(await day(env, d, today), "LeetCode");
  assert.deepEqual((await lc("2026-12-23")).plan.tasks.map((t: any) => t.title), [
    "New: Longest Repeating Character Replacement #424 [Med]",
    "Redo (from scratch): Longest Substring Without Repeating Characters #3 [Med]"]);
  assert.match((await tick(env, 11, true, "", "2026-12-23"))!, /plan/);
  assert.equal(await tickPlan(env, 1, true, "2026-12-23"), null);
  assert.equal((await lc("2026-12-23")).status, "pending");
  assert.equal(await tickPlan(env, 0, true, "2026-12-23"), null);
  assert.equal((await lc("2026-12-23")).status, "done");
  assert.equal(await tickPlan(env, 1, false, "2026-12-23"), null);
  assert.equal((await lc("2026-12-23")).status, "pending");
  assert.match((await tickPlan(env, 9, true, "2026-12-23"))!, /not in today/);
  await rollDay(env, "2026-12-24");
  assert.equal((await lc("2026-12-23", "2026-12-24")).status, "missed");
  assert.equal((await lc("2026-12-24")).must_do, 1);
  assert.equal((await lc("2026-12-24")).plan.tasks.length, 2);
  assert.equal((await lc("2027-05-09", "2026-12-24")).plan.tasks.length, 1);
});

test("after the plan ends, LeetCode is a plain task again", async () => {
  const env = makeEnv();
  await rollDay(env, "2027-05-10");
  assert.equal(find(await day(env, "2027-05-10"), "LeetCode").plan, null);
  assert.equal(await tick(env, 11, true, "", "2027-05-10"), null);
});
