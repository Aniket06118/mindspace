import { addDays, api, fmtDate, h, timeRange, tint } from "../lib.js";

export async function weekScreen(date) {
  const w = await api(`/api/week${date ? `?date=${date}` : ""}`);
  const monday = w.days[0].date;
  const short = { day: "numeric", month: "short" };
  return [
    h("h1", {}, "Week", h("span", { class: "sub" }, `${fmtDate(monday, short)} to ${fmtDate(w.days[6].date, { ...short, year: "numeric" })}`)),
    h("nav", { class: "row", "aria-label": "Change week" },
      h("a", { class: "button soft", href: `#week/${addDays(monday, -7)}` }, "Previous"),
      h("a", { class: "button soft", href: "#week" }, "This week"),
      h("a", { class: "button soft", href: `#week/${addDays(monday, 7)}` }, "Next"),
      h("a", { class: "button soft push", href: "#timetable" }, "Edit timetable")),
    h("table", { class: "week" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Day"), h("th", { scope: "col" }, "Classes and tasks"))),
      h("tbody", {}, w.days.map((d) => h("tr", { class: d.date === w.today ? "today" : null },
        h("td", {}, h("a", { href: d.date === w.today ? "#today" : `#day/${d.date}`, "aria-label": `Open ${fmtDate(d.date)}` },
          fmtDate(d.date, { weekday: "long" })),
        h("span", { class: "muted" }, fmtDate(d.date, short), d.date === w.today && ", today")),
        h("td", {},
          d.off.map((o) => (o.item_id === 0 ? block("Holiday", "c-grey", o.reason || "No classes") : block("Cancelled", "c-grey", o.title))),
          d.due.map((a) => block(a.kind === "quiz" ? "Quiz" : "Assignment", "c-due", a.title, a.done_date && "Done", a.done_date && "done")),
          d.items.map((i) => block(timeRange(i), tint(i), i.title, [i.plan?.focus, STATUS[i.status]?.(i)].filter(Boolean).join(". "), i.status)),
          !d.items.length && !d.due.length && !d.off.length && h("span", { class: "muted" }, d.date < w.today ? "No record" : "Nothing planned")))))),
  ];
}

const STATUS = { done: () => "Done", missed: (i) => (i.kind === "class" ? "Not attended" : "Missed") };
const block = (left, color, name, extra, status) => h("div", { class: `block ${status || ""}` },
  h("time", {}, left), h("span", { class: `tag ${color}` }, name), extra && h("span", { class: "muted" }, extra));
