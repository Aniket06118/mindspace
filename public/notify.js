import { api } from "./lib.js";

let subscribed = false;
const supported = "PushManager" in window && "Notification" in window;

/** "on", "off" (can be asked), "connecting", "denied" or "unsupported" */
export const notifyState = () =>
  !supported ? "unsupported" : { default: "off", denied: "denied", granted: subscribed ? "on" : "connecting" }[Notification.permission];

export const NOTIFY_TEXT = {
  on: "Notifications are on for this device.",
  off: "Notifications are off for this device.",
  connecting: "Not connected to the push service yet.",
  denied: "Notifications are blocked. Allow them in Chrome's site settings, then reload.",
  unsupported: "This browser does not support notifications. Use Chrome on Android.",
};

/** Asks for permission if needed, then registers this device. */
export async function turnOn() {
  if (Notification.permission === "default") await Notification.requestPermission();
  if (Notification.permission !== "granted") return;
  const timeout = new Promise((_, no) => setTimeout(() => no(new Error("no answer from the push service")), 30_000));
  try {
    await Promise.race([subscribe(), timeout]);
    subscribed = true;
  } catch (x) {
    throw new Error(`Could not turn on notifications: ${x.message}. Check your connection and reload.`);
  }
}

/** Removes the notification of a task that was just ticked in the app. target: "item-11" or "assignment-3". */
export async function clearNotification(target) {
  const reg = await navigator.serviceWorker?.getRegistration();
  for (const n of (await reg?.getNotifications()) ?? []) if (n.data?.target === target) n.close();
}

/** On opening the app: keeps an already allowed device registered. */
export async function keepOn() {
  if (supported && Notification.permission === "granted" && !subscribed) await turnOn();
}

async function subscribe() {
  const { vapidPublicKey } = await api("/api/state");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  const key = Uint8Array.from(atob(vapidPublicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const old = sub && new Uint8Array(sub.options.applicationServerKey);
  if (old && !(old.length === key.length && old.every((b, i) => b === key[i]))) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api("/api/push/subscribe", sub.toJSON());
}
