# MindSpace: progress log

What has been built, every decision taken, and what is open. Updated at the end of each piece of work.

## Status

| Step | State |
| --- | --- |
| 1. Prove reminders work | **Done.** Live at https://mindspace.m1ndspace.workers.dev and confirmed on the Android phone |
| 2. Core app | Online since 2026-12-23. **Not yet tried by you on the phone** |
| 3. Claude connection | **Done.** The connector is online, and you confirmed it works in Claude. A remote control from Claude chat. No job hunt in the app |
| 4. Reminders in full | Online since 2026-12-23. **Not yet tried by you on the phone** |
| 5. Later items | Only when asked |

## Waiting on you

- Try steps 2 and 4 on the phone: a real reminder, a snooze and a skip.
- LeetCode's slot is 18:00 to 19:00, but the DSA plan asks for about 2 hours a day until 10 January and 1.5 hours on Saturdays. Change the slot in Week, Edit timetable if you want.
- The real end time of the Monday and Wednesday CV/DL lecture (18:00 is assumed). You can change it yourself in Week, Edit timetable.

## Connect Claude

1. In the project folder run `npm run connect`. It puts the app online and copies a secret key to your clipboard. Paste it only into Claude.
2. Open https://claude.ai/customize/connectors, choose Add, then Add custom connector.
3. URL: `https://mindspace.m1ndspace.workers.dev/mcp`. Name: MindSpace.
4. Sign-in method: API key. Paste the key. Send as: Authorization: Bearer. Then Add.
5. Leave the delete tools on "ask first". The rest can be allowed.

If the key ever leaks, run `npm run connect` again. The old key stops working. Then remove the connector in Claude and add it again, because Claude cannot edit the key.

## Phone test for step 1

1. Open the https address from setup in Chrome on the phone and log in.
2. Install the app, then open it from the home screen.
3. Turn on notifications.
4. Tap "Send in 1 minute", swipe the app away and lock the phone. It should arrive in 1 to 2 minutes.
5. Tap Snooze, then 20 min. It should come back about 20 minutes later. For a quick check, tap the notification text instead and type 1 minute.

If the page says "Sent, not yet arrived", the server worked and the phone held the message back. Set Chrome's battery use to "Unrestricted" in Android settings and try again.

## Log

### 2026-12-23: step 1 built

- Installable web app with login, a reminder test page, and a page for a single reminder.
- Server sends notifications through Web Push. It checks for due reminders every minute.
- Notification buttons: Done and Snooze. Snooze swaps the buttons for "20 min" and "30 min". Tapping the text opens a page to type the minutes.
- `npm run setup` creates the database, keys and password on Cloudflare, then deploys.

**Tested on the laptop**

- Encryption matches the official RFC 8291 example.
- In real Chrome, through Google's push service: notification arrived, 20 min snooze saved, a typed 1 min snooze came back with every MindSpace page closed, and Done was saved.
- Notification taps were simulated by script. The minute timer was triggered by hand, because the local server does not run it.
- 23 login and API checks passed: no data without login, wrong origin refused, lockout after repeated wrong passwords, bad snooze values refused.

**Bug found and fixed**

- The page said "Notifications are on" before the device had finished registering. It now waits, and shows an error after 30 seconds.

### 2026-12-23: deployed

- `npm run setup` finished on the real Cloudflare account. Database (Asia Pacific), three secrets and the every-minute timer are in place.
- Address: https://mindspace.m1ndspace.workers.dev ("mindspace" was taken, so the account name is "m1ndspace").

### 2026-12-23: step 1 confirmed on the phone

- You confirmed both: the notification arrived with the app closed, and it came back after Snooze.
- The first login failed because the password did not match the one saved in setup. Fixed by setting a new one with `npx wrangler secret put APP_PASSWORD`.
- Suggested, not built: a "Show password" button on the login page.

### 2026-12-23: step 2 built

- **Today:** quote card, done count and progress bar, assignments due or overdue, the schedule in time order with ticks, any-time tasks, reminder status.
- **Week:** seven columns (stacked on small screens). Click a day to open it. Previous and next week.
- **Backlog:** open assignments and quizzes, grouped as Overdue, Due soon and Later, each with why it is there. Add, edit, tick and delete.
- **Timetable:** opened from Week. Add, edit and remove items, and set the semester dates (11 January to 29 April 2027).
- **Day change:** at midnight IST the server creates the new day and marks unticked items as missed. If the timer was down, it fills in the skipped days.
- The reminder test page moved to a link at the bottom of Today.

**Tested on the laptop:** 12 automated tests (day change, miss rules, semester edges, timetable against the spec, bad input), 18 checks through the screens in Chrome at phone and desktop size, and the push and snooze flow again.

**Bug found and fixed:** opening a reminder to type a snooze time could redraw the page while typing.

### 2026-12-23: LeetCode follows your DSA plan, step 2 put online

- Your PDF "Placement DSA Plan" (18 December to 9 May) is loaded: 143 days, 231 tasks, 195 numbered problems. The counts match the PDF exactly.
- On Today, LeetCode lists that day's problems, each with its own tick, plus the plan's topic, time and tip. Week shows the topic, and opening a day shows its problems.
- 2 more automated tests (14 in total) and 6 more checks on the real screens.
- Deployed. The database gained the new tables.

### 2026-12-23: LeetCode needs the whole list

- LeetCode is now done only when every item in that day's plan is ticked. Tests updated.

### 2026-12-23: step 3 built, then undone

- Built a connector for Claude, a Job hunt screen and a run log. You then decided you do not want the daily job hunt in the app, so all of it was removed.
- It never went online: no key was created, the online database was not changed, and the live app stayed on step 2.
- Your Claude task "Summer 2027 internship watch" was only read, never changed. It still runs at 5:02 pm IST and reports in Claude.
- Without the connector, Claude cannot add quotes or assignments to the app. The quote bank in step 4 has to be built in.
- Checked after removal: tests pass, and every page file matches the live version.

### 2026-12-23: step 4 built

- Random reminders for real tasks, each with varied wording and a quote. Snooze limit, Skip with saved reasons, the two-day rule and the minimum version.
- Ticking a task in the app cancels its reminder and removes its notification. Timetable edits give unsent reminders new times.
- If one device fails while another receives a reminder, the server log now records it.

**Tested on the laptop:** 25 automated tests, and 11 checks with real push in Chrome: arrival, two snoozes, Done, Skip with a reason, and a second-day task with the minimum version. Taps and the minute timer were triggered by script.

One earlier run failed: a notification had not arrived after 14 seconds. Old test browsers were still registered. With only the current one registered, all five arrived in under a second. The cause was not proven.

### 2026-12-23: step 4 put online

- Deployed at 18:24 IST. The database has the 244 quotes, and your phone's registration was kept.
- The live server planned three reminders for the same evening: LeetCode, gym and GATE prep. Live files match the project, and data is refused without login.

### 2026-12-23: Claude connector built

- 26 tools: read a day, the timetable, backlog, LeetCode plan, history and quotes; tick, snooze and skip; add, change, delete and restore tasks, classes and study blocks; semester dates; cancelled classes and holidays; assignments; LeetCode problems; reminder settings; add and hide quotes.
- Today and Week show cancelled classes and holidays. They can only be entered through Claude for now.
- **Tested on the laptop:** 35 automated tests, and 12 checks with the official connector client and Chrome. You then put it online, connected it and confirmed it works in Claude.
- **Bug found and fixed:** the cancellation of a class stayed on Today after the class was deleted.
- Claude's docs were checked on 2026-12-23: key sign-in works on individual plans, and connectors also work in the mobile apps. The docs do not name Android.

### 2026-12-24: new look from your design

- Every screen restyled to "MindSpace design.html": dark and flat, Inter text, the quote in Instrument Serif between large quote marks, coloured tags, LeetCode as a table, Week as a table. It replaces the green look in the spec.
- Only the pages in `public/` changed. The server, database, reminders and connector were not touched.
- Screens your design does not show (timetable, reminder page, reminder test, login) use the same style.
- Tested: 36 automated tests, 17 checks in Chrome at desktop and phone size on a separate test database.
- Put online on 2026-12-24 and pushed to GitHub (https://github.com/Aniket06118/mindspace, public by your choice).

## Decisions

| Decision | Why |
| --- | --- |
| Cloudflare Workers, D1 and Web Push, as in the spec | Fits the free tier (see below) |
| TypeScript server, plain HTML/CSS/JavaScript front end, no framework | Small app. No build step for the pages |
| Own Web Push code using built-in browser crypto, no library | Free tier allows only 10 ms of CPU per request |
| One password, kept as a Cloudflare secret, at least 12 characters | One user, so no accounts table |
| Logged in for 180 days per device. 5 wrong tries locks that network address for 15 minutes | Notification buttons need a login that lasts |
| Snooze swaps buttons instead of opening the app | Android allows two buttons, and this works with the app closed |
| Typed snooze is in minutes, 1 to 720 | Simple to start. Can become a clock time |
| Reminders are checked every minute | A reminder can be up to about 1 minute late |
| A failed send is retried up to 5 times, one minute apart | Covers short outages |
| An offline phone can still receive a reminder for 4 hours | Older ones are not useful |
| Push services get the app's address as the contact, not your email | Privacy |
| The dark design keeps what your mockup left out because the app needs it: a tick per LeetCode problem, a thin progress bar, daily tasks in Week, the reminder box, Install and Log out | You asked for no feature changes |
| Daily tasks have grey tags unless given a colour other than green | As in your design |
| Tapping anywhere on a row in Today ticks it | As in your design |
| The home screen icon is still the green tick | Not part of the design |
| Fonts are stored in the app | No requests to Google Fonts |
| Times are stored in UTC and shown in Asia/Kolkata | Avoids day-change mistakes |

| Semester only: classes and College weekly studies. Always: LeetCode, gym, GATE prep | Editable per item in the timetable |
| A missed daily task shows "Missed yesterday. Must do today." once, and does not pile up | Your miss rules |
| Missed weekly studies are only recorded as missed | The spec has no rule for them |
| Ticking GATE prep asks for the topic | Your "done" rule says topic noted |
| Only today can be ticked. Past days are read-only | Holds you to the midnight deadline |
| Timetable edits apply from today. Past days and ticked items keep their record | Editing must not rewrite history |
| Assignments stay in the backlog from the day they are added until done | So none is forgotten before its due date |
| "Due soon" means within 3 days | Easy to change |
| LeetCode counts as done only when the day's whole plan list is ticked. A part-done day counts as missed | You chose this on 2026-12-23. It replaces the "1 problem" rule on plan days |
| Unfinished plan problems do not move to the next day | The plan says "don't double up and don't try to catch up" |
| After 9 May LeetCode becomes a plain daily tick again | The plan ends there. Its May to August part is only an outline |
| Plan days before 23 December are loaded but have no record | The app started on 23 December |
| No Job hunt screen. The Claude connector is a remote control from Claude chat | Your decision on 2026-12-23. It replaces those parts of the spec |
| The connector has its own secret key, separate from your password | It can be replaced without logging your devices out |
| The app itself enforces the rules for Claude: only today can be ticked, no skipping twice in a row, no change to past records | Claude cannot be talked out of them |
| A task missed yesterday stays on today's list even if it is deleted. The deletion applies from tomorrow | Otherwise deleting would be a way to skip. This also applies in Edit timetable |
| After a LeetCode miss, today's list can be swapped but not shortened | Same reason |
| Deleting needs the exact title as well as the id, and Claude is told to ask you first | Protects against removing the wrong thing. A deleted timetable item can be restored, a deleted assignment cannot |
| Finished assignments cannot be deleted or edited through Claude | They are part of your record |
| Cancelled classes and holidays get no attendance record. Daily tasks still count on a holiday | You agreed on 2026-12-23. They must be entered by the end of that day, because past days are closed |
| Claude is never told when a reminder will come | They should stay unpredictable |
| Reminders a day (1 to 10), earliest and latest time can be changed through Claude | You asked for it. The limit of 2 snoozes is still fixed |

| 244 quotes: 227 newly written, 17 real | One card and up to 3 reminders a day need about 240 to avoid a repeat within 60 days |
| A real quote needs a source link in the database, and its wording was read at that source | Your rule. JFK, Thoreau and one Epictetus line were left out because they could not be checked. Two sources (Roosevelt 1899, Vivekananda) are Wikisource pages that do not name the edition they were copied from |
| Reminders cover LeetCode, gym, GATE prep, and assignments or quizzes due tomorrow, today or overdue | Classes and weekly studies get none |
| One reminder per task and 3 a day. Order: due or overdue assignment, task missed yesterday, assignment due tomorrow, the rest at random | With several assignments due, a daily task may get no reminder that day |
| Random minute in a window: a timed task from its start to 1 hour after its end, others 10:00 to 21:00, never during a class, nothing new after 22:30 | Constants at the top of `src/reminders.ts` |
| 2 snoozes per reminder, none past 23:50 | The day ends at midnight |
| When no snooze is left, the second button becomes Skip | Android shows only two buttons |
| Both kinds of skip need a typed reason | You asked for every reason to be saved |
| A skipped task still counts as missed, so it cannot be skipped the next day | Never 2 days in a row |
| Skip is offered only on the reminder page | As in the spec: tapping the notification opens it |
| The minimum version counts as done, is labelled, and is offered only after a missed day | It breaks the run of misses |
| Done on a LeetCode notification ticks that day's whole list. Done on GATE prep opens the app to type the topic | Matches your "done" rules |
| Today shows how many reminders are left, not when | They should be unpredictable |

Attendance is saved but no total is shown yet.

## Free tier check (Cloudflare docs, 2026-12-23)

| Limit | Free | Expected use |
| --- | --- | --- |
| Requests | 100,000 a day | Under 5,000 |
| CPU per request or timer run | 10 ms | Not yet measured on Cloudflare. Check after deploy |
| Timers | 5 per account | 1 |
| Database writes | 100,000 a day | Under 1,000 |
| Database size | 5 GB | A few MB |

## Commands

| Command | What it does |
| --- | --- |
| `npm run setup` | First deploy. Safe to run again |
| `npm run deploy` | Deploy later changes |
| `npm run setup:local`, then `npm run dev` | Run on the laptop. The local password is in `.dev.vars` |
| `npm test`, `npm run check` | Tests and type check |

Secrets are only in Cloudflare and in `.dev.vars`, which git ignores.
