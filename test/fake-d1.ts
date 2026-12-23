import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

/** Just enough of D1 on top of Node's SQLite, with the real migrations applied. */
export function makeEnv(): any {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${f}`, "utf8"));
  const prepare = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => prepare(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async (col?: string) => { const r: any = db.prepare(sql).get(...args); return r ? (col ? r[col] : r) : null; },
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { DB: { prepare, batch: async (s: any[]) => { const out = []; for (const x of s) out.push(await x.all()); return out; } } };
}
