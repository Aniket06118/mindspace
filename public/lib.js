export const $ = (id) => document.getElementById(id);

/** Small element builder: h("p", { class: "muted" }, "text", child) */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && !["list", "form"].includes(k)) el[k] = v;
    else el.setAttribute(k === "class" ? "class" : k, v === true ? "" : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  } catch { throw new Error("Could not reach MindSpace. Check your connection."); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/api/login") dispatchEvent(new Event("logged-out"));
  if (!res.ok) throw new Error(data.error || "The server had a problem.");
  return data;
}

export function say(text, isError = false) {
  $("message").textContent = text;
  $("message").className = isError ? "error" : "";
  $("message").hidden = !text;
  if (text) $("message").scrollIntoView({ block: "nearest" });
}

/** Wraps an event handler: blocks double taps and shows errors. */
export const run = (work) => async (e) => {
  e.preventDefault?.();
  const button = e.submitter ?? e.currentTarget;
  button.disabled = true;
  say("");
  try { await work(e); } catch (x) { say(x.message, true); } finally { button.disabled = false; }
};

// ---- Dates ("YYYY-MM-DD") and times of day (minutes)

export const addDays = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
export const fmtDate = (date, options = { weekday: "long", day: "numeric", month: "long" }) =>
  new Date(date).toLocaleDateString("en-IN", { timeZone: "UTC", ...options });
export const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const toHHMM = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const fromHHMM = (s) => (s ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5)) : null);
export const timeRange = (i) => (i.start_min === null ? "Any time" : `${toHHMM(i.start_min)} to ${toHHMM(i.end_min)}`);

/** The colour class of an item. Daily tasks stay neutral unless given their own colour. */
export const tint = (i) => (i.kind === "task" && i.color === "green" ? "c-grey" : `c-${i.color}`);

/** A line between large quote marks. */
export const quoteCard = (text, author, url) => h("figure", { class: "quote" },
  h("span", { "aria-hidden": "true" }, "“"),
  h("div", {}, h("blockquote", {}, text), author && h("figcaption", {},
    url ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, author) : author)),
  h("span", { "aria-hidden": "true" }, "”"));

/** "Due today", "Overdue by 2 days", ... */
export function dueText(due, today) {
  const n = Math.round((Date.parse(due) - Date.parse(today)) / 86400000);
  if (n === 0) return "Due today";
  if (n === 1) return "Due tomorrow";
  if (n > 1) return `Due in ${n} days`;
  return `Overdue by ${-n} day${n === -1 ? "" : "s"}`;
}
