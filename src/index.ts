import { isLoggedIn, login, logout } from "./auth.ts";
import { istDate } from "./dates.ts";
import { finishTask, rollDay } from "./days.ts";
import { mcp } from "./mcp.ts";
import { coreRoutes } from "./routes.ts";
import { getReminder, markDone, MAX_SNOOZES, planOnce, sendDue, skip, snooze } from "./reminders.ts";
import { findTarget } from "./targets.ts";
import { b64urlDecode } from "./webpush.ts";

const err = (status: number, error: string) => Response.json({ error }, { status });

async function api(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const route = `${req.method} ${url.pathname}`;
  let body: any = {};

  if (req.method === "POST") {
    // Blocks other websites from acting with the login cookie.
    if (req.headers.get("Origin") !== url.origin) return err(403, "Wrong origin.");
    try { body = await req.json(); } catch { return err(400, "Expected JSON."); }
    if (body === null || typeof body !== "object") return err(400, "Expected a JSON object.");
  }

  if (route === "POST /api/login") return login(req, env, body.password);
  if (!(await isLoggedIn(req, env))) return err(401, "Please log in.");
  if (route === "POST /api/logout") return logout(req, env);

  const core = await coreRoutes(url, req.method, body, env);
  if (core) return core;

  if (route === "GET /api/state") {
    const [reminders, devices] = await env.DB.batch<any>([
      env.DB.prepare(`SELECT * FROM reminders WHERE date IS NULL ORDER BY created_at DESC LIMIT 5`),
      env.DB.prepare("SELECT COUNT(*) AS n FROM push_subscriptions"),
    ]);
    return Response.json({
      vapidPublicKey: env.VAPID_PUBLIC_KEY, devices: devices.results[0].n, reminders: reminders.results,
    });
  }

  if (route === "POST /api/push/subscribe") {
    const { endpoint, keys } = body;
    if (!validSubscription(endpoint, keys)) return err(400, "Invalid push subscription.");
    await env.DB.prepare(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, origin, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, origin = excluded.origin`,
    ).bind(endpoint, keys.p256dh, keys.auth, url.origin, Date.now()).run();
    return Response.json({ ok: true });
  }

  if (route === "POST /api/reminders/test") {
    const delay = body.delaySeconds === 60 ? 60 : 0;
    const now = Date.now();
    const id = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO reminders (id, title, body, status, due_at, created_at) VALUES (?, ?, ?, 'scheduled', ?, ?)",
    ).bind(id, "MindSpace test", "You said you would show up. So show up.", now + delay * 1000, now).run();
    if (!delay) await sendDue(env);
    return Response.json({ id });
  }

  const match = url.pathname.match(/^\/api\/reminders\/([0-9a-f-]{36})(?:\/(done|snooze|skip|delivered))?$/);
  if (match) {
    const [, id, action] = match;
    const today = istDate();
    await rollDay(env, today);
    const r = await getReminder(env, id);
    if (!r) return err(404, "Reminder not found.");
    if (req.method === "GET" && !action) {
      const target = r.date === today ? await findTarget(env, today, r.target_kind!, r.target_id!) : null;
      return Response.json({ ...r, today, target, snoozesLeft: MAX_SNOOZES - r.snooze_count });
    }
    if (req.method === "POST" && action === "done") {
      if (r.date && r.date !== today) return err(400, "That day is over.");
      const note = typeof body.note === "string" ? body.note.trim().slice(0, 200) : "";
      if (r.target_kind === "item") {
        const problem = await finishTask(env, r.target_id!, note, today);
        if (problem) return err(400, problem);
      } else if (r.target_kind === "assignment") {
        await env.DB.prepare("UPDATE assignments SET done_at = ?, done_date = ? WHERE id = ? AND done_date IS NULL")
          .bind(Date.now(), today, r.target_id).run();
      }
      await markDone(env, id);
      return Response.json({ ok: true });
    }
    if (req.method === "POST" && action === "snooze") {
      const minutes = body.minutes;
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 720) return err(400, "Choose 1 to 720 minutes.");
      const result = await snooze(env, r, minutes);
      return typeof result === "number" ? Response.json({ ok: true, dueAt: result }) : err(400, result);
    }
    if (req.method === "POST" && action === "skip") {
      const problem = await skip(env, r, body.why, typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "", today);
      return problem ? err(400, problem) : Response.json({ ok: true });
    }
    if (req.method === "POST" && action === "delivered") {
      await env.DB.prepare("UPDATE reminders SET delivered_at = ? WHERE id = ? AND delivered_at IS NULL AND status IN ('sending', 'sent')")
        .bind(Date.now(), id).run();
      return Response.json({ ok: true });
    }
  }
  return err(404, "Not found.");
}

function validSubscription(endpoint: unknown, keys: any): boolean {
  try {
    return typeof endpoint === "string" && new URL(endpoint).protocol === "https:" &&
      b64urlDecode(keys.p256dh).length === 65 && b64urlDecode(keys.auth).length === 16;
  } catch { return false; }
}

export default {
  async fetch(req, env) {
    try {
      const res = await (new URL(req.url).pathname === "/mcp" ? mcp(req, env) : api(req, env));
      res.headers.set("Cache-Control", "no-store");
      return res;
    } catch (e) {
      console.error(e);
      return err(500, "Something went wrong on the server.");
    }
  },
  async scheduled(_event, env) {
    // In order: a new day first, then its reminders, then sending. One failing must not stop the next.
    for (const step of [rollDay, planOnce, sendDue]) {
      try { await step(env); } catch (e) { console.error(step.name, e); }
    }
  },
} satisfies ExportedHandler<Env>;
