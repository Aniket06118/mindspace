import { api, fromHHMM, h, run, say, timeRange, tint, toHHMM } from "../lib.js";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const KINDS = { class: "Class", task: "Daily task", study: "Study block" };
const dayNames = (days) => (days === "1234567" ? "Every day" : [...days].map((d) => DAYS[d - 1]).join(", "));

export async function timetableScreen(_, reload) {
  const t = await api("/api/timetable");
  const semester = h("form", { class: "card fields", onsubmit: run(async () => {
    await api("/api/semester", Object.fromEntries(new FormData(semester)));
    await reload();
    say("Semester dates saved.");
  }) },
  h("label", {}, "Starts", h("input", { type: "date", name: "start", required: true, value: t.semester.start })),
  h("label", {}, "Ends", h("input", { type: "date", name: "end", required: true, value: t.semester.end })),
  h("div", { class: "row wide" }, h("button", {}, "Save dates")));

  return [
    h("p", {}, h("a", { href: "#week" }, "Back to week")),
    h("h1", {}, "Timetable"),
    h("h2", {}, "Semester"), semester,
    h("h2", {}, "Items"),
    h("p", { class: "muted" }, "Changes apply from today. Past days keep their record."),
    h("ul", { class: "items ruled" }, t.items.map((i) => {
      const li = h("li", {}, h("div", { class: "line" },
        h("div", { class: "what" }, h("strong", {}, h("span", { class: `tag ${tint(i)}` }, i.title)),
          h("span", { class: "muted" }, `${dayNames(i.days)}, ${timeRange(i)}${i.semester_only ? ", semester only" : ""}`),
          i.detail && h("span", { class: "muted" }, i.detail)),
        h("button", { class: "link", onclick: () => li.replaceWith(h("li", {}, itemForm(i, t.colors, reload))) }, "Edit")));
      return li;
    })),
    h("h2", {}, "Add an item"), itemForm(null, t.colors, reload),
  ];
}

function itemForm(i, colors, reload) {
  const time = (name, min) => h("input", { type: "time", name, value: min === null || min === undefined ? "" : toHHMM(min) });
  const f = h("form", { class: "card fields", onsubmit: run(async () => {
    const v = new FormData(f);
    await api("/api/timetable", {
      id: i?.id, title: v.get("title"), detail: v.get("detail"), kind: v.get("kind"), color: v.get("color"),
      days: v.getAll("days").join(""), start: fromHHMM(v.get("start")), end: fromHHMM(v.get("end")),
      semesterOnly: v.has("semesterOnly"),
    });
    await reload();
    say("Timetable saved.");
  }) },
  h("label", {}, "Name", h("input", { name: "title", required: true, maxLength: 80, value: i?.title ?? "" })),
  h("label", {}, "Detail", h("input", { name: "detail", maxLength: 120, value: i?.detail ?? "" })),
  h("label", {}, "Type", h("select", { name: "kind" }, Object.entries(KINDS).map(([value, name]) =>
    h("option", { value, selected: i?.kind === value }, name)))),
  h("label", {}, "Colour", h("select", { name: "color" }, colors.map((c) =>
    h("option", { value: c, selected: i?.color === c }, c[0].toUpperCase() + c.slice(1))))),
  h("label", {}, "Starts (blank for any time)", time("start", i?.start_min)),
  h("label", {}, "Ends", time("end", i?.end_min)),
  h("fieldset", { class: "wide row" }, h("legend", {}, "Days"), DAYS.map((name, n) =>
    h("label", { class: "check" }, h("input", { type: "checkbox", name: "days", value: String(n + 1), checked: i?.days.includes(n + 1) }), name))),
  h("label", { class: "check wide" }, h("input", { type: "checkbox", name: "semesterOnly", checked: i ? Boolean(i.semester_only) : true }), "Only during the semester"),
  h("div", { class: "row wide" }, h("button", {}, i ? "Save" : "Add"),
    i && h("button", { type: "button", class: "soft", onclick: run(reload) }, "Cancel"),
    i && h("button", { type: "button", class: "danger", onclick: run(async () => {
      if (!confirm(`Remove "${i.title}" from the timetable? Past days keep their record.`)) return;
      await api("/api/timetable/delete", { id: i.id });
      await reload();
    }) }, "Remove")));
  return f;
}
