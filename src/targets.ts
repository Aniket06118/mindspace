// The things a reminder can be about: today's daily tasks, and assignments or quizzes that are close.
import { addDays } from "./dates.ts";

export type TargetKind = "item" | "assignment";
export interface Target {
  kind: TargetKind; id: number; title: string;
  must_do: number;               // missed or skipped yesterday: no skipping today
  start_min: number | null; end_min: number | null;
  note_prompt: string | null; minimum: string | null; due_date: string | null;
  whole_list: number;            // Done ticks a whole list (the DSA plan)
}

/** Everything still open today and not skipped. Classes and study blocks never get reminders. */
export async function openTargets(env: Env, today: string): Promise<Target[]> {
  const { results } = await env.DB.prepare(
    `SELECT 'item' AS kind, d.item_id AS id, d.title, p.status IS 'missed' AS must_do, d.start_min, d.end_min,
       CASE WHEN d.note IS NULL THEN d.note_prompt END AS note_prompt, s.minimum, NULL AS due_date,
       s.plan IS 'dsa' AND EXISTS (SELECT 1 FROM dsa_days WHERE date = ?1) AS whole_list
     FROM day_items d
     LEFT JOIN day_items p ON p.item_id = d.item_id AND p.date = ?2
     LEFT JOIN schedule_items s ON s.id = d.item_id
     WHERE d.date = ?1 AND d.kind = 'task' AND d.status = 'pending'
       AND NOT EXISTS (SELECT 1 FROM skips k WHERE k.date = ?1 AND k.target_kind = 'item' AND k.target_id = d.item_id)
     UNION ALL
     SELECT 'assignment', a.id, a.title, 0, NULL, NULL, NULL, NULL, a.due_date, 0
     FROM assignments a WHERE a.done_date IS NULL AND a.due_date <= ?3
       AND NOT EXISTS (SELECT 1 FROM skips k WHERE k.date = ?1 AND k.target_kind = 'assignment' AND k.target_id = a.id)`,
  ).bind(today, addDays(today, -1), addDays(today, 1)).all<Target>();
  return results;
}

export const findTarget = async (env: Env, today: string, kind: TargetKind, id: number) =>
  (await openTargets(env, today)).find((t) => t.kind === kind && t.id === id) ?? null;

/** A finished task needs no more reminders today. */
export async function closeReminder(env: Env, today: string, kind: TargetKind, id: number, status: "done" | "skipped" = "done") {
  await env.DB.prepare(
    `UPDATE reminders SET status = ?, done_at = ? WHERE date = ? AND target_kind = ? AND target_id = ?
       AND status IN ('scheduled', 'sending', 'sent')`,
  ).bind(status, Date.now(), today, kind, id).run();
}
