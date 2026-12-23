import { addDays } from "./dates.ts";

const NO_REPEAT_DAYS = 60;
export interface Quote { id: number; text: string; author: string | null; source_url: string | null }

/** A random line not used in the last 60 days. If every line has been used, the one that rested longest. */
export async function takeQuote(env: Env, date: string): Promise<Quote> {
  const q = await env.DB.prepare(
    `UPDATE quotes SET last_used = ?1 WHERE id = (
       SELECT id FROM quotes WHERE hidden = 0
       ORDER BY COALESCE(last_used, '') > ?2, CASE WHEN last_used > ?2 THEN last_used END, RANDOM() LIMIT 1)
     RETURNING id, text, author, source_url`,
  ).bind(date, addDays(date, -NO_REPEAT_DAYS)).first<Quote>();
  return q!;
}

/** The quote card. The first request of the day picks it, and it stays all day. */
export async function quoteOfDay(env: Env, date: string): Promise<Quote | null> {
  const read = () => env.DB.prepare(
    "SELECT q.id, q.text, q.author, q.source_url FROM day_quotes d JOIN quotes q ON q.id = d.quote_id WHERE d.date = ?",
  ).bind(date).first<Quote>();
  const found = await read();
  if (found) return found;
  const q = await takeQuote(env, date);
  await env.DB.prepare("INSERT OR IGNORE INTO day_quotes VALUES (?, ?)").bind(date, q.id).run();
  return read();
}

const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

const FIRST = [
  "{t} is still open", "{t}. Now is good", "Have you done {t}?", "{t} is waiting for you", "Not ticked yet: {t}",
  "You owe yourself {t}", "{t} will not do itself", "Checking in: {t}", "Still time for {t}", "{t}. You said you would",
  "Quick question about {t}", "Where are we with {t}?", "{t} before anything else", "Put the phone down. {t}",
  "{t}: yes or no?", "Your day has a gap: {t}", "Get up. {t}", "One thing left to prove: {t}",
];
const MUST = [
  "Second day. {t}, no skipping", "{t} was missed yesterday. Not today", "Never two in a row: {t}",
  "{t}. Today is not optional", "Yesterday got away. {t} does not", "No skip today: {t}", "{t}. This is where streaks die or live",
];
const AGAIN = [
  "Time is up. {t}", "Snooze over: {t}", "You asked for more time. {t}", "Back again: {t}", "That was your break. {t}",
  "{t}. You said later. It is later", "Round {n}: {t}",
];

export function heading(title: string, mustDo: boolean, snoozes: number): string {
  return pick(snoozes ? AGAIN : mustDo ? MUST : FIRST).replace("{t}", title).replace("{n}", String(snoozes + 1));
}
export const quoteLine = (q: Quote) => (q.author ? `“${q.text}” ${q.author}` : q.text);
