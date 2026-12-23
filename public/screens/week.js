import { addDays, api, fmtDate, h, timeRange } from "../lib.js";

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
    h("div", { class: "week" }, w.days.map((d) =>
      h("a", { class: `day${d.date === w.today ? " today" : ""}`, href: d.date === w.today ? "#today" : `#day/${d.date}`,
        "aria-label": `Open ${fmtDate(d.date)}` },
      h("h2", {}, fmtDate(d.date, { weekday: "short" }), h("span", {}, fmtDate(d.date, short))),
      d.off.map((o) => h("div", { class: "chip c-sand" }, h("strong", {}, o.item_id === 0 ? "Holiday" : "Cancelled"),
        h("span", {}, o.item_id === 0 ? o.reason || "No classes" : o.title))),
      d.due.map((a) => h("div", { class: `chip due${a.done_date ? " done" : ""}` }, h("strong", {}, a.title),
        h("span", {}, a.kind === "quiz" ? "Quiz" : "Assignment"))),
      d.items.map((i) => h("div", { class: `chip c-${i.color} ${i.status}` },
        h("span", {}, timeRange(i)), h("strong", {}, i.title), i.plan && h("span", {}, i.plan.focus),
        i.status === "done" && h("span", {}, "Done"), i.status === "missed" && h("span", {}, i.kind === "class" ? "Not attended" : "Missed"))),
      !d.items.length && !d.due.length && !d.off.length && h("p", { class: "muted" }, d.date < w.today ? "No record" : "Nothing planned")))),
  ];
}
