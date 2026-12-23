// Runs even when the app is closed. Shows reminders and handles their buttons.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const post = (path, body = {}) =>
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const show = (r, extra) => self.registration.showNotification(r.title, {
  body: r.body, tag: `reminder-${r.id}`, data: r,
  icon: "/icons/icon-192.png", badge: "/icons/badge-96.png", requireInteraction: true, ...extra,
});

self.addEventListener("push", (event) => {
  const r = event.data.json();
  event.waitUntil(Promise.all([
    show(r, {
      renotify: true, vibrate: [120, 60, 120],
      // Android shows two buttons. When no snooze is left, Skip takes its place, if skipping is allowed.
      actions: [{ action: "done", title: "Done" },
        ...(r.canSnooze ? [{ action: "snooze", title: "Snooze" }] : r.canSkip ? [{ action: "skip", title: "Skip" }] : [])],
    }),
    post(`/api/reminders/${r.id}/delivered`).catch(() => {}),
  ]));
});

self.addEventListener("notificationclick", (event) => {
  const n = event.notification;
  const r = n.data;
  if (event.action === "skip" || (event.action === "done" && r.doneOpensApp)) {
    n.close();
    event.waitUntil(open(`/?r=${r.id}&${event.action}=1`)); // both need something typed
  } else if (event.action === "done") {
    event.waitUntil(save(n, r, "done"));
  } else if (event.action === "snooze") {
    // Android allows two buttons, so Snooze swaps them for the two lengths.
    event.waitUntil(show({ ...r, choosing: true }, {
      body: "Snooze for how long? Tap here to type a time.", silent: true,
      actions: [{ action: "snooze-20", title: "20 min" }, { action: "snooze-30", title: "30 min" }],
    }));
  } else if (event.action.startsWith("snooze-")) {
    event.waitUntil(save(n, r, "snooze", { minutes: Number(event.action.slice(7)) }));
  } else {
    n.close();
    event.waitUntil(open(`/?r=${r.id}${r.choosing ? "&snooze=1" : ""}`));
  }
});

async function save(n, r, action, body) {
  let problem;
  try {
    const res = await post(`/api/reminders/${r.id}/${action}`, body);
    if (!res.ok) problem = res.status === 401 ? "You are logged out." : (await res.json()).error;
  } catch { problem = "You seem to be offline."; }
  if (problem) await show(r, { body: `Not saved. ${problem || "The server had a problem."} Tap to open MindSpace.`, silent: true });
  else n.close();
}

async function open(url) {
  const [tab] = await self.clients.matchAll({ type: "window" });
  if (tab) { await tab.focus(); tab.postMessage({ open: url }); }
  else await self.clients.openWindow(url);
}

// The browser can replace a subscription on its own. Tell the server when it does.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    const options = event.oldSubscription?.options;
    const sub = event.newSubscription ?? (options && await self.registration.pushManager.subscribe(options));
    if (sub) await post("/api/push/subscribe", sub.toJSON());
  })());
});
