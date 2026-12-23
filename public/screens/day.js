import { api, dueText, fmtDate, h, quoteCard, run, timeRange, tint } from "../lib.js";
import { readProblem } from "../problem.js";
import { clearNotification, NOTIFY_TEXT, notifyState, turnOn } from "../notify.js";

/** Today, or any other day opened from Week. Only today can be ticked. */
export async function dayScreen(date, reload) {
  const d = await api(`/api/day${date ? `?date=${date}` : ""}`);
  const isToday = d.date === d.today;
  const all = [...d.items, ...d.due];
  const done = all.filter((i) => i.status === "done" || i.done_date).length;
  const counted = d.date <= d.today && all.length > 0;
  const day = fmtDate(d.date, isToday ? undefined : { day: "numeric", month: "long", year: "numeric" });

  return [
    !isToday && h("p", {}, h("a", { href: `#week/${d.date}` }, "Back to week")),
    h("h1", {}, isToday ? "Today" : fmtDate(d.date, { weekday: "long" }),
      h("span", { class: "sub" }, counted ? `${day}. ${done} of ${all.length} done.` : day)),
    d.quote && quoteCard(d.quote.text, d.quote.author, d.quote.source_url),
    counted && h("progress", { max: all.length, value: done, "aria-label": "Done today" }),
    d.off.length > 0 && h("ul", { class: "off" }, d.off.map((o) => h("li", {},
      o.item_id === 0 ? h("strong", {}, "Holiday, no classes") : [h("strong", {}, "Cancelled: "), o.title], o.reason && `. ${o.reason}`))),
    d.due.length > 0 && [h("h2", {}, "Assignments and quizzes"),
      h("ul", { class: "items" }, d.due.map((a) => dueRow(a, d, isToday, reload)))],
    d.items.length > 0 && [h("h2", {}, d.items.some((i) => i.kind !== "task") ? "Schedule" : "Tasks"),
      h("ul", { class: "items" }, d.items.map((i) => itemRow(i, d, isToday, reload)))],
    d.items.filter((i) => i.plan).map((i) => planTable(i, d, isToday, reload)),
    !all.length && h("p", { class: "empty" }, d.date < d.today ? "No record for this day." : "Nothing planned."),
    isToday && reminderCard(d, reload),
  ].flat(3);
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
    row.firstChild.after(noteForm(i, then));
    row.querySelector("form input").focus();
  };
  const skipped = i.skip_why && !done;
  const missed = i.status === "missed";
  const solved = i.plan?.tasks.filter((t) => t.done_at).length;
  const notes = [
    (skipped || missed) && i.start_min !== null && timeRange(i),
    i.detail,
    i.plan && (d.date <= d.today ? `${solved} of ${i.plan.tasks.length} from the plan done` : i.plan.focus),
    i.note && `${i.note_prompt ?? "Note"}: ${i.note}`,
    skipped && `Skipped, ${i.skip_why === "important" ? "important work" : "other reason"}: ${i.skip_reason}`,
    i.minimum_done && `Minimum version: ${i.minimum}`,
  ].filter(Boolean);
  const row = h("li", { class: done ? "done" : null },
    h("label", { class: "line" },
      checkbox(i.title, done, !isToday || Boolean(i.plan), ticking(async (checked) => {
        if (!checked || !i.note_prompt || i.note) return save(checked);
        row.querySelector("input[type=checkbox]").checked = false;
        askNote((note) => save(true, note));
      })),
      h("span", { class: "what" }, h("strong", {}, i.title),
        notes.map((n) => h("span", { class: "muted" }, n)),
        i.must_do && !done && !missed ? h("span", { class: "tag loud" }, "Missed yesterday. Must do today.") : null),
      skipped ? h("span", { class: "tag warn" }, "Skipped")
        : missed ? h("span", { class: "tag loud" }, i.kind === "class" ? "Not attended" : "Missed")
          : h("time", { class: `tag ${tint(i)}` }, timeRange(i))),
    isToday && i.must_do && i.minimum && (!done || i.minimum_done) ? h("div", { class: "below row" },
      i.minimum_done
        ? h("button", { class: "link", onclick: run(() => saveMinimum(false)) }, "Undo minimum version")
        : [h("p", {}, `Bad day? Minimum version: ${i.minimum}.`),
          h("button", { class: "soft", onclick: run(async () => {
            if (i.note_prompt && !i.note) return askNote((note) => saveMinimum(true, note));
            await saveMinimum(true);
          }) }, "I did the minimum")]) : null);
  return row;
}

const LEVELS = { Easy: "c-teal", Medium: "c-amber", Hard: "c-rose" };

/** The day's lines from the DSA plan. */
function planTable(i, d, isToday, reload) {
  const { focus, tasks, time, note } = i.plan;
  const done = tasks.filter((t) => t.done_at).length;
  return [h("h2", {}, `${i.title}: ${focus}`),
    h("table", { class: "problems" },
      h("thead", {}, h("tr", {}, ["Problem", "Type", "Level"].map((x) => h("th", { scope: "col" }, x)))),
      h("tbody", {}, tasks.map((t) => {
        const p = readProblem(t.title);
        return h("tr", { class: t.done_at ? "done" : null },
          h("td", {}, h("label", {},
            h("input", { type: "checkbox", checked: Boolean(t.done_at), disabled: !isToday, onchange: ticking(async (checked) => {
              await api("/api/day/plan-tick", { date: d.date, position: t.position, done: checked });
              if (checked && done + 1 === tasks.length) await clearNotification(`item-${i.item_id}`);
              await reload();
            }) }),
            h("span", {}, h("span", { class: "name" }, p.name), p.hint && h("span", { class: "muted" }, p.hint)))),
          h("td", {}, p.type),
          h("td", {}, p.level && h("span", { class: `tag ${LEVELS[p.level]}` }, p.level)));
      }))),
    (time || note) && h("p", { class: "muted after" }, [time && `About ${time}.`, note].filter(Boolean).join(" "))];
}

function noteForm(i, save) {
  const input = h("input", { type: "text", required: true, maxLength: 200, id: `note-${i.item_id}` });
  return h("form", { class: "note below row", onsubmit: run(() => save(input.value)) },
    h("label", { htmlFor: input.id }, i.note_prompt), input, h("button", {}, "Done"));
}

function dueRow(a, d, isToday, reload) {
  const late = !a.done_date && a.due_date < d.today;
  return h("li", { class: a.done_date ? "done" : null }, h("label", { class: "line" },
    checkbox(a.title, Boolean(a.done_date), !isToday, ticking(async (done) => {
      await api("/api/assignments/done", { id: a.id, done });
      if (done) await clearNotification(`assignment-${a.id}`);
      await reload();
    })),
    h("span", { class: "what" }, h("strong", {}, a.title),
      h("span", { class: "muted" }, [a.kind === "quiz" ? "Quiz" : "Assignment", a.course].filter(Boolean).join(", "))),
    h("span", { class: `tag${a.done_date ? "" : late ? " loud" : a.due_date === d.today ? " warn" : ""}` },
      a.done_date ? "Done" : dueText(a.due_date, d.today))));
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
