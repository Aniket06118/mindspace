import { api, dueText, fmtDate, h, run, timeRange } from "../lib.js";
import { clearNotification, NOTIFY_TEXT, notifyState, turnOn } from "../notify.js";

/** Today, or any other day opened from Week. Only today can be ticked. */
export async function dayScreen(date, reload) {
  const d = await api(`/api/day${date ? `?date=${date}` : ""}`);
  const isToday = d.date === d.today;
  const all = [...d.items, ...d.due];
  const done = all.filter((i) => i.status === "done" || i.done_date).length;
  const timed = d.items.filter((i) => i.start_min !== null);
  const anytime = d.items.filter((i) => i.start_min === null);
  const items = (list) => h("ul", { class: "items" }, list.map((i) => itemRow(i, d, isToday, reload)));

  return [
    !isToday && h("p", {}, h("a", { href: `#week/${d.date}` }, "Back to week")),
    h("h1", {}, isToday ? "Today" : fmtDate(d.date, { weekday: "long" }),
      h("span", { class: "sub" }, fmtDate(d.date, isToday ? undefined : { day: "numeric", month: "long", year: "numeric" }))),
    d.quote && h("blockquote", { class: "quote" }, d.quote.text,
      d.quote.author && h("cite", {}, h("a", { href: d.quote.source_url, target: "_blank", rel: "noopener noreferrer" }, d.quote.author))),
    d.date <= d.today && all.length > 0 && h("div", { class: "progress" },
      h("p", {}, h("strong", {}, `${done} of ${all.length}`), " done"),
      h("progress", { max: all.length, value: done, "aria-label": "Done today" })),
    d.off.length > 0 && h("ul", { class: "off" }, d.off.map((o) => h("li", {},
      o.item_id === 0 ? h("strong", {}, "Holiday, no classes") : [h("strong", {}, "Cancelled: "), o.title], o.reason && `. ${o.reason}`))),
    d.due.length > 0 && [h("h2", {}, "Assignments and quizzes"),
      h("ul", { class: "items" }, d.due.map((a) => dueRow(a, d, isToday, reload)))],
    timed.length > 0 && [h("h2", {}, "Schedule"), items(timed)],
    anytime.length > 0 && [h("h2", {}, "Any time"), items(anytime)],
    !all.length && h("p", { class: "muted" }, d.date < d.today ? "No record for this day." : "Nothing planned."),
    isToday && reminderCard(d, reload),
  ].flat(2);
}

const checkbox = (label, checked, disabled, onchange) =>
  h("input", { type: "checkbox", checked, disabled, "aria-label": label, onchange });

/** Ticks through the server, and puts the box back if that fails. */
const ticking = (work) => async (e) => {
  const box = e.currentTarget;
  await run(async () => {
    try { await work(box.checked); } catch (x) { box.checked = !box.checked; throw x; }
  })(e);
};

function itemRow(i, d, isToday, reload) {
  const done = i.status === "done";
  const save = async (checked, note) => {
    await api("/api/day/tick", { date: d.date, itemId: i.item_id, done: checked, note });
    await clearNotification(`item-${i.item_id}`);
    await reload();
  };
  const saveMinimum = async (checked, note) => {
    await api("/api/day/minimum", { date: d.date, itemId: i.item_id, done: checked, note });
    await clearNotification(`item-${i.item_id}`);
    await reload();
  };
  const askNote = (then) => {
    row.querySelector("form")?.remove();
    row.append(noteForm(i, then));
    row.querySelector("form input").focus();
  };
  const row = h("li", { class: `item c-${i.color}${done ? " done" : ""}${i.status === "missed" ? " missed" : ""}` },
    checkbox(i.title, done, !isToday || Boolean(i.plan), ticking(async (checked) => {
      if (!checked || !i.note_prompt || i.note) return save(checked);
      row.querySelector("input[type=checkbox]").checked = false;
      askNote((note) => save(true, note));
    })),
    h("div", { class: "what" },
      h("strong", {}, i.title),
      i.detail && h("span", { class: "muted" }, i.detail),
      i.plan && h("span", { class: "muted" }, [i.plan.focus, i.plan.time && `about ${i.plan.time}`].filter(Boolean).join(", ")),
      i.note && h("span", { class: "muted" }, `${i.note_prompt ?? "Note"}: ${i.note}`),
      i.must_do && !done && i.status !== "missed" ? h("span", { class: "tag loud" }, "Missed yesterday. Must do today.") : null,
      i.skip_why && !done && h("span", { class: "tag" }, `Skipped, ${i.skip_why === "important" ? "important work" : "other reason"}: ${i.skip_reason}`),
      i.minimum_done ? h("span", { class: "tag" }, `Minimum version: ${i.minimum}`) : null,
      i.status === "missed" && !i.skip_why && h("span", { class: "tag" }, i.kind === "class" ? "Not attended" : "Missed")),
    i.start_min !== null && h("time", {}, timeRange(i)),
    i.plan && planList(i.plan, i.item_id, d, isToday, reload),
    isToday && i.must_do && i.minimum && (!done || i.minimum_done) ? h("div", { class: "minimum" },
      i.minimum_done
        ? h("button", { class: "link", onclick: run(() => saveMinimum(false)) }, "Undo minimum version")
        : [h("p", {}, `Bad day? Minimum version: ${i.minimum}.`),
          h("button", { class: "soft", onclick: run(async () => {
            if (i.note_prompt && !i.note) return askNote((note) => saveMinimum(true, note));
            await saveMinimum(true);
          }) }, "I did the minimum")]) : null);
  return row;
}

/** Today's lines from the DSA plan. */
function planList(plan, itemId, d, isToday, reload) {
  const done = plan.tasks.filter((t) => t.done_at).length;
  return h("div", { class: "plan" },
    h("ul", {}, plan.tasks.map((t) => h("li", { class: t.done_at ? "done" : null }, h("label", {},
      h("input", { type: "checkbox", checked: Boolean(t.done_at), disabled: !isToday, onchange: ticking(async (checked) => {
        await api("/api/day/plan-tick", { date: d.date, position: t.position, done: checked });
        if (checked && done + 1 === plan.tasks.length) await clearNotification(`item-${itemId}`);
        await reload();
      }) }),
      h("span", {}, t.title))))),
    d.date <= d.today && plan.tasks.length > 1 && h("p", {}, `${done} of ${plan.tasks.length} from the plan done`),
    plan.note && h("p", { class: "muted" }, plan.note));
}

function noteForm(i, save) {
  const input = h("input", { type: "text", required: true, maxLength: 200, id: `note-${i.item_id}` });
  return h("form", { class: "note row", onsubmit: run(() => save(input.value)) },
    h("label", { htmlFor: input.id }, i.note_prompt), input, h("button", {}, "Done"));
}

function dueRow(a, d, isToday, reload) {
  const late = !a.done_date && a.due_date < d.today;
  return h("li", { class: `item c-sand${a.done_date ? " done" : ""}` },
    checkbox(a.title, Boolean(a.done_date), !isToday, ticking(async (done) => {
      await api("/api/assignments/done", { id: a.id, done });
      if (done) await clearNotification(`assignment-${a.id}`);
      await reload();
    })),
    h("div", { class: "what" }, h("strong", {}, a.title),
      a.course && h("span", { class: "muted" }, a.course),
      !a.done_date && h("span", { class: `tag${late || a.due_date === d.today ? " loud" : ""}` }, dueText(a.due_date, d.today))),
    h("span", { class: "muted" }, a.kind === "quiz" ? "Quiz" : "Assignment"));
}

function reminderCard(d, reload) {
  const state = notifyState();
  const { waiting, failed } = d.reminders;
  return h("div", { class: "card reminders" }, h("h2", {}, "Reminders"),
    h("p", {}, NOTIFY_TEXT[state]),
    h("p", {}, waiting ? `${waiting} still to come today. You will not know when.` : "No more reminders today."),
    failed > 0 && h("p", { class: "tag loud" }, `${failed} could not be sent today. Check that notifications are on.`),
    ["off", "connecting"].includes(state) && h("button", { onclick: run(async () => { await turnOn(); await reload(); }) }, "Turn on notifications"),
    h("p", {}, h("a", { href: "#test" }, "Send a test reminder")));
}
