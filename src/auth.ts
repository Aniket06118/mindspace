const COOKIE = "ms_session";
const SESSION_MS = 180 * 86_400_000;
const WINDOW_MS = 15 * 60_000;
const MAX_FAILS_PER_IP = 5;
const MAX_FAILS_TOTAL = 50;
export const MIN_PASSWORD = 12;

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** Compares two secrets without leaking where they differ. */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function readToken(req: Request): string | null {
  return req.headers.get("Cookie")?.match(/(?:^|;\s*)ms_session=([\w-]+)/)?.[1] ?? null;
}

function cookie(req: Request, value: string, maxAge: number): string {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export async function login(req: Request, env: Env, password: unknown): Promise<Response> {
  if ((env.APP_PASSWORD ?? "").length < MIN_PASSWORD) {
    return Response.json({ error: `Set APP_PASSWORD to at least ${MIN_PASSWORD} characters first.` }, { status: 503 });
  }
  const now = Date.now();
  const ip = req.headers.get("CF-Connecting-IP") ?? "local";
  const fails = await env.DB.prepare(
    "SELECT COUNT(*) AS total, COALESCE(SUM(ip = ?1), 0) AS mine FROM login_failures WHERE at > ?2",
  ).bind(ip, now - WINDOW_MS).first<{ total: number; mine: number }>();
  if (fails && (fails.mine >= MAX_FAILS_PER_IP || fails.total >= MAX_FAILS_TOTAL)) {
    return Response.json({ error: "Too many wrong attempts. Try again in 15 minutes." }, { status: 429 });
  }
  if (typeof password !== "string" || !(await sameSecret(password, env.APP_PASSWORD))) {
    await env.DB.prepare("INSERT INTO login_failures (ip, at) VALUES (?, ?)").bind(ip, now).run();
    return Response.json({ error: "Wrong password." }, { status: 401 });
  }
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([
    env.DB.prepare("INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)")
      .bind(hex(await sha256(token)), now, now + SESSION_MS),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
    env.DB.prepare("DELETE FROM login_failures WHERE at < ?").bind(now - WINDOW_MS),
  ]);
  return Response.json({ ok: true }, { headers: { "Set-Cookie": cookie(req, token, SESSION_MS / 1000) } });
}

export async function isLoggedIn(req: Request, env: Env): Promise<boolean> {
  const token = readToken(req);
  if (!token) return false;
  const row = await env.DB.prepare("SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(hex(await sha256(token)), Date.now()).first();
  return row !== null;
}

export async function logout(req: Request, env: Env): Promise<Response> {
  const token = readToken(req);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hex(await sha256(token))).run();
  return Response.json({ ok: true }, { headers: { "Set-Cookie": cookie(req, "", 0) } });
}
