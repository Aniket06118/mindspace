import { api, h, quoteCard, run, say } from "../lib.js";
import { NOTIFY_TEXT, notifyState, turnOn } from "../notify.js";

const clock = (ms) => new Date(ms).toLocaleTimeString("en-IN", {
  timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", second: "2-digit",
});

function describe(r) {
  if (r.status === "failed") return `Failed: ${r.error}`;
  if (r.status === "done") return `Done at ${clock(r.done_at)}`;
  if (r.status === "scheduled" && r.error) return `Retrying at ${clock(r.due_at)}: ${r.error}`;
  if (r.status === "scheduled") return `${r.snooze_count ? "Snoozed until" : "Due at"} ${clock(r.due_at)}`;
  if (r.delivered_at) return `Arrived on a device at ${clock(r.delivered_at)}`;
  return "Sent, not yet arrived";
}

/** Opened by tapping a notification. "focus" is the part to go to: snooze, skip or done. */
export async function reminderScreen(id, reload, focus) {
  const r = await api(`/api/reminders/${id}`);
  const t = r.target;
  const isTest = !r.date;
  const open = isTest ? ["sent", "sending"].includes(r.status) : Boolean(t);
  const canSnooze = ["sent", "sending"].includes(r.status) && r.snoozesLeft > 0;

  const act = async (path, body, text) => {
    const result = await api(path, body);
    const reg = await navigator.serviceWorker.ready;
    for (const n of await reg.getNotifications({ tag: `reminder-${id}` })) n.close();
    await reload();
    say(text(result));
  };
  const base = `/api/reminders/${id}`;
  const snooze = (minutes) => act(`${base}/snooze`, { minutes }, (x) => `Snoozed until ${clock(x.dueAt)}.`);
  const note = t?.note_prompt && h("input", { id: "note", type: "text", required: true, maxLength: 200, autofocus: focus === "done" });
  const minutes = h("input", { id: "minutes", type: "number", inputMode: "numeric", min: 1, max: 720, step: 1, required: true, autofocus: focus === "snooze" });
  const minimum = () => act("/api/day/minimum", { date: r.today, itemId: t.id, done: true, note: note?.value }, () => "Minimum done. You did not miss twice.");

  // A real quote is sent as: “line” Author
  const [, line, author] = r.body.match(/^“(.*)” (.+)$/s) ?? [null, r.body];
  return [
    h("h1", {}, t?.title ?? (r.title || "Reminder")),
    line && quoteCard(line, author),
    !open && h("p", {}, isTest ? describe(r) : r.date !== r.today ? "That day is over." : r.status === "skipped" ? "Skipped for today." : "Nothing left to do here."),
    open && h("form", { class: "card", id: "r-form", onsubmit: run(async (e) => {
      if (e.submitter?.id === "r-min") return minimum();
      await act(`${base}/done`, { note: note?.value }, () => "Done. Good.");
    }) },
    t?.must_do ? h("p", { class: "tag loud" }, "Missed yesterday. No skipping today.") : null,
    t?.whole_list ? h("p", { class: "muted" }, "Done ticks today's whole list. To tick problems one by one, use Today.") : null,
    note && h("label", { htmlFor: "note" }, t.note_prompt), note,
    h("div", { class: "row" }, h("button", { id: "r-done" }, "Done"),
      t?.must_do && t.minimum ? h("button", { id: "r-min", class: "soft" }, `I did the minimum: ${t.minimum.toLowerCase()}`) : null)),
    open && canSnooze && h("div", { class: "card" },
      h("h2", {}, "Snooze", h("span", { class: "sub" }, r.snoozesLeft === 1 ? "Last one" : `${r.snoozesLeft} left`)),
      h("div", { class: "row" }, [20, 30].map((m) => h("button", { class: "soft", onclick: run(() => snooze(m)) }, `${m} min`))),
      h("form", { id: "r-custom", class: "row", onsubmit: run(() => snooze(Number(minutes.value))) },
        h("label", { htmlFor: "minutes" }, "Or minutes"), minutes, h("button", { class: "soft" }, "Snooze"))),
    t && !t.must_do && skipForm(base, act, focus === "skip"),
    h("p", {}, h("a", { href: "#today" }, "Go to Today")),
  ];
}

function skipForm(base, act, focus) {
  const reason = h("textarea", { id: "reason", rows: 3, required: true, minLength: 3, maxLength: 500, autofocus: focus });
  const radio = (value, label) => h("label", { class: "check" }, h("input", { type: "radio", name: "why", value, required: true }), label);
  const f = h("form", { id: "r-skip", class: "card", onsubmit: run(() =>
    act(`${base}/skip`, { why: new FormData(f).get("why"), reason: reason.value }, () => "Skipped. Tomorrow there is no Skip button.")) },
  h("h2", {}, "Skip today"),
  h("div", { class: "row" }, radio("important", "Important work"), radio("other", "Other reason")),
  h("label", { htmlFor: "reason" }, "Why? This is saved."), reason,
  h("button", { class: "danger" }, "Skip"));
  return f;
}

export async function testScreen(_, reload) {
  const { reminders } = await api("/api/state");
  const state = notifyState();
  const send = (delaySeconds) => run(async () => {
    await api("/api/reminders/test", { delaySeconds });
    await reload();
    say(delaySeconds ? "Scheduled. Close the app now." : "Sent.");
  });
  return [
    h("p", {}, h("a", { href: "#today" }, "Back to Today")),
    h("h1", {}, "Reminder test"),
    h("div", { class: "card" },
      h("p", {}, NOTIFY_TEXT[state]),
      ["off", "connecting"].includes(state) && h("button", { onclick: run(async () => { await turnOn(); await reload(); }) }, "Turn on notifications"),
      state === "on" && [
        h("p", {}, "Tap the first button, close the app and lock your phone. The notification arrives in 1 to 2 minutes."),
        h("div", { class: "row" },
          h("button", { id: "test-later", onclick: send(60) }, "Send in 1 minute"),
          h("button", { id: "test-now", class: "soft", onclick: send(0) }, "Send now")),
      ]),
    h("h2", {}, "Last 5 tests"),
    h("ul", { class: "card plain" }, reminders.map((r) => h("li", {}, h("strong", {}, describe(r)),
      h("span", { class: "muted" }, `Created ${clock(r.created_at)}${r.snooze_count ? `, snoozed ${r.snooze_count}×` : ""}`))),
    !reminders.length && h("li", { class: "muted" }, "No tests sent yet.")),
  ];
}
