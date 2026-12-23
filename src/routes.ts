import { addDays, isDate, istDate, mondayOf } from "./dates.ts";
import { loadTimetable, readDays, refreshToday, rollDay, tick, tickMinimum, tickPlan } from "./days.ts";
import { quoteOfDay } from "./quotes.ts";
import { planReminders, replanReminders } from "./reminders.ts";
import { closeReminder } from "./targets.ts";

const err = (status: number, error: string) => Response.json({ error }, { status });
const ok = () => Response.json({ ok: true });
export const COLORS = ["green", "blue", "violet", "amber", "rose", "teal", "sand"];

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Today, Week, Backlog and Timetable. Returns null if the path is not one of these. */
export async function coreRoutes(url: URL, method: string, body: any, env: Env): Promise<Response | null> {
  const today = istDate();
  const route = `${method} ${url.pathname}`;

  switch (route) {
    case "GET /api/day": {
      await rollDay(env, today);
      const date = url.searchParams.get("date") ?? today;
      if (!isDate(date)) return err(400, "Invalid date.");
      const [day] = await readDays(env, date, 1, today);
      if (date !== today) return Response.json({ today, ...day });
      const reminders = await env.DB.prepare(
        `SELECT COALESCE(SUM(status IN ('scheduled', 'sending')), 0) AS waiting, COALESCE(SUM(status = 'failed'), 0) AS failed,
           COALESCE(SUM(sent_at IS NOT NULL), 0) AS sent FROM reminders WHERE date = ?`,
      ).bind(today).first();
      return Response.json({ today, ...day, quote: await quoteOfDay(env, today), reminders });
    }
    case "GET /api/week": {
      await rollDay(env, today);
      const date = url.searchParams.get("date") ?? today;
      if (!isDate(date)) return err(400, "Invalid date.");
      return Response.json({ today, days: await readDays(env, mondayOf(date), 7, today) });
    }
    case "POST /api/day/tick": {
      await rollDay(env, today);
      // A page left open past midnight must not tick the new day by mistake.
      if (body.date !== today) return err(409, "The day has changed. Reload to see today.");
      if (!Number.isInteger(body.itemId) || typeof body.done !== "boolean") return err(400, "Invalid tick.");
      const problem = await tick(env, body.itemId, body.done, text(body.note, 200), today);
      return problem ? err(400, problem) : ok();
    }

    case "POST /api/day/minimum": {
      await rollDay(env, today);
      if (body.date !== today) return err(409, "The day has changed. Reload to see today.");
      if (!Number.isInteger(body.itemId) || typeof body.done !== "boolean") return err(400, "Invalid tick.");
      const problem = await tickMinimum(env, body.itemId, body.done, text(body.note, 200), today);
      return problem ? err(400, problem) : ok();
    }
    case "POST /api/day/plan-tick": {
      await rollDay(env, today);
      if (body.date !== today) return err(409, "The day has changed. Reload to see today.");
      if (!Number.isInteger(body.position) || typeof body.done !== "boolean") return err(400, "Invalid tick.");
      const problem = await tickPlan(env, body.position, body.done, today);
      return problem ? err(400, problem) : ok();
    }

    case "GET /api/timetable": {
      const { items, semester } = await loadTimetable(env);
      return Response.json({ items, semester, colors: COLORS });
    }
    case "POST /api/timetable": {
      const item = readItem(body);
      if (typeof item === "string") return err(400, item);
      await rollDay(env, today);
      if (body.id === undefined) {
        await env.DB.prepare(
          `INSERT INTO schedule_items (title, detail, kind, color, days, start_min, end_min, semester_only)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(...item).run();
      } else {
        const r = await env.DB.prepare(
          `UPDATE schedule_items SET title = ?, detail = ?, kind = ?, color = ?, days = ?, start_min = ?, end_min = ?,
           semester_only = ? WHERE id = ? AND active = 1`,
        ).bind(...item, Number(body.id)).run();
        if (!r.meta.changes) return err(404, "That timetable item no longer exists.");
      }
      await refreshToday(env, today);
      await replanReminders(env);
      return ok();
    }
    case "POST /api/timetable/delete": {
      await rollDay(env, today);
      await env.DB.prepare("UPDATE schedule_items SET active = 0 WHERE id = ?").bind(Number(body.id)).run();
      await refreshToday(env, today);
      await replanReminders(env);
      return ok();
    }
    case "POST /api/semester": {
      if (!isDate(body.start) || !isDate(body.end) || body.start > body.end) {
        return err(400, "The start date must be before the end date.");
      }
      await rollDay(env, today);
      const set = env.DB.prepare("UPDATE settings SET value = ? WHERE key = ?");
      await env.DB.batch([set.bind(body.start, "semester_start"), set.bind(body.end, "semester_end")]);
      await refreshToday(env, today);
      await replanReminders(env);
      return ok();
    }

    case "GET /api/backlog": {
      const { results } = await env.DB.prepare(
        "SELECT * FROM assignments WHERE done_date IS NULL ORDER BY due_date, title",
      ).all();
      return Response.json({ today, soon: addDays(today, 3), items: results });
    }
    case "POST /api/assignments": {
      const title = text(body.title, 120);
      if (!title) return err(400, "Give it a title.");
      if (!["assignment", "quiz"].includes(body.kind)) return err(400, "Choose assignment or quiz.");
      if (!isDate(body.dueDate)) return err(400, "Choose a due date.");
      const values = [title, text(body.course, 60), body.kind, body.dueDate];
      if (body.id === undefined) {
        await env.DB.prepare("INSERT INTO assignments (title, course, kind, due_date, created_at) VALUES (?, ?, ?, ?, ?)")
          .bind(...values, Date.now()).run();
      } else {
        await env.DB.prepare("UPDATE assignments SET title = ?, course = ?, kind = ?, due_date = ? WHERE id = ?")
          .bind(...values, Number(body.id)).run();
      }
      await planReminders(env); // it may be due today or tomorrow
      return ok();
    }
    case "POST /api/assignments/done": {
      if (typeof body.done !== "boolean") return err(400, "Invalid tick.");
      await env.DB.prepare("UPDATE assignments SET done_at = ?, done_date = ? WHERE id = ?")
        .bind(body.done ? Date.now() : null, body.done ? today : null, Number(body.id)).run();
      if (body.done) await closeReminder(env, today, "assignment", Number(body.id));
      return ok();
    }
    case "POST /api/assignments/delete": {
      await env.DB.prepare("DELETE FROM assignments WHERE id = ?").bind(Number(body.id)).run();
      return ok();
    }
  }
  return null;
}

/** Returns the values to save, or what is wrong with them. */
export function readItem(b: any): (string | number | null)[] | string {
  const title = text(b.title, 80);
  const days = [...new Set(String(b.days ?? ""))].sort().join("");
  const start = b.start ?? null, end = b.end ?? null;
  const minute = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1440;
  if (!title) return "Give it a name.";
  if (!["class", "task", "study"].includes(b.kind)) return "Choose a type.";
  if (!COLORS.includes(b.color)) return "Choose a colour.";
  if (!/^[1-7]+$/.test(days)) return "Choose at least one day.";
  if ((start === null) !== (end === null)) return "Set both a start and an end time, or neither.";
  if (start !== null && !(minute(start) && minute(end) && start < end)) return "The end time must be after the start time.";
  return [title, text(b.detail, 120), b.kind, b.color, days, start, end, b.semesterOnly ? 1 : 0];
}
