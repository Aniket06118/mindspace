import { api, dueText, fmtDate, h, istToday, run } from "../lib.js";
import { clearNotification } from "../notify.js";

export async function backlogScreen(_, reload) {
  const b = await api("/api/backlog");
  const groups = [
    ["Overdue", b.items.filter((a) => a.due_date < b.today)],
    ["Due soon", b.items.filter((a) => a.due_date >= b.today && a.due_date <= b.soon)],
    ["Later", b.items.filter((a) => a.due_date > b.soon)],
  ].filter(([, list]) => list.length);
  return [
    h("h1", {}, "Backlog", h("span", { class: "sub" }, `What you still owe. ${b.items.length} open.`)),
    groups.map(([name, list]) => [h("h2", {}, name),
      h("ul", { class: "items ruled" }, list.map((a) => row(a, b, name, reload)))]),
    !b.items.length && h("p", { class: "empty" }, "Nothing open. Add an assignment or quiz when you get one."),
    h("h2", {}, "Add an assignment or quiz"),
    form(null, reload),
  ].flat(3);
}

function row(a, b, group, reload) {
  const li = h("li", {}, h("div", { class: "line" },
    h("label", { class: "hit" }, h("input", { type: "checkbox", "aria-label": `${a.title} finished`, onchange: run(async () => {
      await api("/api/assignments/done", { id: a.id, done: true });
      await clearNotification(`assignment-${a.id}`);
      await reload();
    }) })),
    h("div", { class: "what" }, h("strong", {}, a.title),
      h("span", { class: "muted" }, [a.kind === "quiz" ? "Quiz" : "Assignment", a.course, fmtDate(a.due_date, { day: "numeric", month: "short" }), a.kind === "quiz" ? "not taken" : "not submitted"].filter(Boolean).join(", "))),
    h("span", { class: `tag${{ Overdue: " loud", "Due soon": " warn" }[group] ?? ""}` }, dueText(a.due_date, b.today)),
    h("button", { class: "link", onclick: () => li.replaceWith(h("li", {}, form(a, reload))) }, "Edit")));
  return li;
}

function form(a, reload) {
  const f = h("form", { class: "card fields", onsubmit: run(async () => {
    const v = Object.fromEntries(new FormData(f));
    await api("/api/assignments", { ...v, id: a?.id });
    await reload();
  }) },
  h("label", {}, "Title", h("input", { name: "title", required: true, maxLength: 120, value: a?.title ?? "" })),
  h("label", {}, "Course", h("input", { name: "course", maxLength: 60, value: a?.course ?? "" })),
  h("label", {}, "Type", h("select", { name: "kind" },
    h("option", { value: "assignment" }, "Assignment"),
    h("option", { value: "quiz", selected: a?.kind === "quiz" }, "Quiz"))),
  h("label", {}, "Due", h("input", { name: "dueDate", type: "date", required: true, value: a?.due_date ?? istToday() })),
  h("div", { class: "row wide" }, h("button", {}, a ? "Save" : "Add"),
    a && h("button", { type: "button", class: "soft", onclick: run(reload) }, "Cancel"),
    a && h("button", { type: "button", class: "danger", onclick: run(async () => {
      if (!confirm(`Delete "${a.title}"? This cannot be undone.`)) return;
      await api("/api/assignments/delete", { id: a.id });
      await reload();
    }) }, "Delete")));
  return f;
}
