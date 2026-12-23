import { $, api, istToday, run, say } from "./lib.js";
import { keepOn } from "./notify.js";
import { backlogScreen } from "./screens/backlog.js";
import { dayScreen } from "./screens/day.js";
import { reminderScreen, testScreen } from "./screens/reminder.js";
import { timetableScreen } from "./screens/timetable.js";
import { weekScreen } from "./screens/week.js";

// name: [screen, which menu entry to highlight]
const SCREENS = {
  today: [dayScreen, "today"], day: [dayScreen, "week"], week: [weekScreen, "week"],
  timetable: [timetableScreen, "week"], backlog: [backlogScreen, "backlog"], test: [testScreen, "today"],
};
let turn = 0;
let shownOn; // the date when the screen was last drawn
let shown; // the name of the screen on show
/** Only these screens are redrawn on their own, and never while a note is being typed. */
const canRefresh = (...names) => names.includes(shown) && !document.querySelector(".note");

/** Draws the screen named in the address: #today, #day/2027-01-11, or /?r=<reminder id>. */
async function draw() {
  const mine = ++turn;
  const reminder = !location.hash && new URLSearchParams(location.search);
  const [name, arg] = location.hash.slice(1).split("/");
  const [screen, menu] = SCREENS[name] ?? SCREENS.today;
  const nodes = reminder && reminder.get("r")
    ? await reminderScreen(reminder.get("r"), draw, ["snooze", "skip", "done"].find((k) => reminder.has(k)))
    : await screen(arg, draw);
  if (mine !== turn) return; // a newer screen was opened while this one loaded
  $("screen").replaceChildren(...nodes.filter(Boolean));
  $("screen").querySelector("[autofocus]")?.focus();
  for (const a of document.querySelectorAll("#menu a")) {
    if (a.hash === `#${menu}`) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  document.body.classList.toggle("wide", name === "week");
  shownOn = istToday();
  shown = reminder && reminder.get("r") ? "reminder" : SCREENS[name] ? name : "today";
  loggedIn(true);
}

function loggedIn(yes) {
  $("login").hidden = yes;
  $("screen").hidden = $("menu").hidden = $("logout").hidden = !yes;
}

const show = () => draw().catch((x) => { if ($("login").hidden) say(x.message, true); });
async function start() {
  await draw();
  await keepOn();
  // The reminder status was drawn before this device had connected.
  if (canRefresh("today", "test")) await draw();
}

addEventListener("hashchange", () => { say(""); scrollTo(0, 0); show(); });
addEventListener("logged-out", () => loggedIn(false));
// Coming back to the app: keep Today fresh, and Week when the day has changed.
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !$("login").hidden) return;
  if (canRefresh("today") || (shownOn !== istToday() && canRefresh("day", "week"))) show();
});

$("login-form").addEventListener("submit", run(async () => {
  await api("/api/login", { password: $("password").value });
  $("password").value = "";
  await start();
}));
$("logout").addEventListener("click", run(async () => { await api("/api/logout", {}); loggedIn(false); }));

let installPrompt;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; $("install").hidden = false; });
addEventListener("appinstalled", () => { $("install").hidden = true; });
$("install").addEventListener("click", run(() => installPrompt.prompt()));

navigator.serviceWorker?.addEventListener("message", (e) => {
  if (!e.data?.open) return;
  history.pushState(null, "", e.data.open);
  show();
});
navigator.serviceWorker?.register("/sw.js");
start().catch((x) => { if ($("login").hidden) say(x.message, true); });
