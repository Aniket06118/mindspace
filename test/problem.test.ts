import assert from "node:assert/strict";
import test from "node:test";
// @ts-ignore
import { readProblem } from "../public/problem.js";
import { makeEnv } from "./fake-d1.ts";

test("every plan line is split for the table without losing a word", async () => {
  const { results } = await makeEnv().DB.prepare("SELECT title FROM dsa_tasks").all();
  let split = 0;
  for (const { title } of results) {
    const p = readProblem(title);
    const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}★]+/gu) ?? []).map((w) => (w === "med" ? "medium" : w)).sort().join(" ");
    const shown = [p.type === "Task" ? "" : p.type, p.hint, p.name, p.level].join(" ");
    assert.equal(words(shown), words(title), title);
    if (p.level) split++;
  }
  assert.ok(split > 180, String(split));
  assert.deepEqual(readProblem("Redo (from scratch): Longest Substring #3 [Med]"), { type: "Redo", hint: "from scratch", name: "3. Longest Substring", level: "Medium" });
  assert.deepEqual(readProblem("Anything typed"), { type: "Task", hint: "", name: "Anything typed", level: "" });
});
