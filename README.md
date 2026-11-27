# Life Dashboard

A private, local-first personal dashboard. The app includes task management,
optional task reminders, a task calendar and habit tracking. Dashboard
and analytics summarize those records, and backups can be downloaded and restored.
See [architecture.md](architecture.md) and [progress.md](progress.md).

The app requests that browsers and keyboards disable autocomplete and text
correction in editable fields. Some mobile keyboards may ignore these
requests; their suggestion settings are controlled by the device.

## Dashboard and analytics

The dashboard shows today's timed tasks and reminders, unfinished tasks,
active habit checklist, missed and upcoming reminders, upcoming tasks and this
week's activity. Create tasks and habits directly from the dashboard. Pending
tasks include overdue and undated tasks and those due from today through six
days ahead. Reminders include missed reminders and those in the same seven-day
window. Active weekly habits are available each day but are optional on any
individual day.

Analytics shows tasks completed this week, current overdue tasks grouped by
calendar days overdue, this week's completed tasks by tag, activity charts and
habit consistency and streaks. A task with multiple tags is counted under each;
untagged tasks have their own row. Overdue aging is a current snapshot, not
historical trend data. Task trends count currently completed occurrences by
their completion date: reopening or deleting a task removes it from the
historical counts. The pending total uses the dashboard's seven-day definition.
Habit activity includes archived history; habit consistency uses completed eligible periods
divided by eligible periods. Dates use the device's time zone and configured week start.
The current week and month are partial.

## Tasks

Quick-add a task with just its name, or use the icons to add a due date,
priority, tags, subtasks and other details. New tasks default to No priority;
Low, Medium and High can be selected explicitly. Priority sorting puts High
first and No priority last. Existing Medium values from before this change,
including recurring schedules and older backups, become No priority because
the previous default could not be distinguished from an explicit choice.
Reuse an existing tag in the editor,
select a tag from **All tags**, or click a task's tag to filter the current
view. Completed tasks appear in a collapsible section. Existing category data
is preserved but categories are no longer shown or editable. Tasks without a due date
are not overdue and appear after dated tasks when sorted by due date. A due date
is required when adding a time or recurrence. Filter by today, upcoming,
overdue or tag, and sort by due date, priority or creation date. Daily,
weekly and monthly tasks have separate occurrences;
editing one occurrence does not change the rest. Use **Edit future schedule**
to change future occurrences while preserving earlier and individually edited
ones. The delete menu offers occurrence, future and entire-series scopes.
Recurring tasks show missed occurrences and the next 90 days, with at least
one upcoming occurrence where possible. Browsing further into the calendar
materializes additional occurrences through the displayed range.

Use the bell in the task editor to set a reminder. It initially uses the task's
due date and time when available, and can be changed independently. If the task
has no due time, choose a reminder time. For a recurring task, edit an
individual occurrence to set its reminder. Due reminders appear in the app
until dismissed or snoozed; completing
the task dismisses its reminder. Enable browser notifications when prompted in
the app. Notifications require HTTPS or localhost and browser permission.
This serverless PWA cannot reliably alert while closed, asleep or suspended;
missed reminders appear when the app is opened again. Reminders are stored as
instants and keep the same instant if the device time zone changes.

The app automatically uses the browser's device time zone; no manual setting
is needed. It checks for changes when the app regains focus and periodically
while open. Existing timed tasks keep the same instant when the device zone
changes, so their displayed local times may change. Recurring schedules retain
their original zone. A date-only task keeps its calendar date and becomes overdue
after its local day ends; a timed task becomes overdue after its due instant.
Monthly schedules use the last day when the anchor day does not exist in a month.

## Calendar

The calendar shows tasks by due date in month, week and day views; there are no
separate events. Days are shaded by the number of unfinished tasks: 1, 2–3 or
4+. Completed tasks remain visible but do not increase that count. Select a
day to see its tasks and complete or reopen them. Date-only tasks show "No
time"; tasks without a due date are not displayed. Counts describe task load,
not occupied hours, since tasks have no duration.

## Habits

Choose a habit from the compact list to see its goals, progress and history.
Check-off habits can also be marked complete directly from the list. For amount
habits, the plus button adds one unit to the selected day's total up to its
target, then changes to a completion mark. In the detail view, **Add** caps a
custom addition at the target, while **Set total** corrects the value without
exceeding it. Existing historical values above a target are preserved. On
mobile, use **All habits** to return from the detail view.

The habit calendar has week and month views for the overall daily completion
count and for individual habit progress. Select a past or current day to review
or update scheduled entries. Future dates are not available for recording.
Overall rings include archived history; weekly habits count on days with
recorded activity, since their other days are optional rather than missed.

Create daily, selected-weekday, every-N-days or weekly habits. A daily goal can
be a check-off or an amount with a unit. Weekly habits have a goal for the
number of distinct days that reach their daily target. Forever habits have no
end date; a custom duration counts calendar days inclusively from the start
date, including paused days.

Record or correct progress for scheduled days and explore daily history, a
12-week heatmap, streaks and weekly/monthly consistency. Unfinished current
periods are excluded from consistency and do not break a streak. Completed
current periods count immediately. Weekly periods are grouped using the current
week-start setting, so changing that setting can change historical weekly
summaries without changing the saved daily records. Periods count in the week
or month in which they end. The weekly target is capped by the available days
in a partial week, such as when a habit starts, ends, pauses or changes.

Pause, resume or archive a habit without deleting its history; archived habits
can be restored. **Delete** permanently removes the habit and all its history
after confirmation. An already-scheduled current day remains in history on pause.
Changes to goals or schedules preserve existing daily snapshots and start on
the next available date. A weekly schedule change can split the current week
into separate periods; each partial period is counted separately. Names and
notes can be changed without splitting a period. If a time-zone or clock change
moves the local date backward, new schedules wait until after the latest
already-scheduled snapshot. Habit dates follow the device time zone.

## Backup and restore

In **Settings > Backup and restore**, download a JSON backup containing all
tasks, recurring schedules, reminders, subtasks, tags, habits, history and
settings. The file is unencrypted and contains private data; store a copy
somewhere safe outside the browser. Data is not automatically synchronized
between devices.

To restore, select a backup file in Settings, check its summary, then confirm
**Restore backup**. Restore **replaces all current data on that device**,
including settings; download a current backup first. Close other Life Dashboard
tabs and windows before restoring to avoid conflicting edits. Other open tabs
are asked to reload and may lose unsaved changes.

Files are validated before any data is replaced, and replacement uses a single
IndexedDB transaction. Invalid files, unsupported versions and failed writes
do not partially replace the database. The device's own time zone continues to
be used after restore.

## Run locally

Use Node.js 24 and npm:

```sh
npm ci
npm run dev
```

Open the address printed by Vite. In Windows PowerShell, use `npm.cmd` instead
of `npm` if script execution policy blocks `npm.ps1`.

Run `npm test` and `npm run build` to test and build. To check the production
build locally, run `npm run preview` and open
`http://localhost:4173/life-dashboard/`. The service worker is enabled in the
production build, not the development server. Open the production app online
once before testing offline.

## Deploy to GitHub Pages

1. In the GitHub repository, open **Settings > Pages** and set the deployment
   source to **GitHub Actions**.
2. Commit and push the project to `main`, or run the **Deploy to GitHub Pages**
   workflow manually after the workflow exists on the default branch.
3. Check the workflow result and open the deployment URL shown in the Actions
   run. For this repository, the expected URL is
   `https://ruben-jacob-365.github.io/life-dashboard/`.
4. Open Settings, save a preference, refresh and verify it persists. After
   loading the page online, check the installed/offline experience in a
   supported browser.

The workflow tests and builds before deploying. The Vite base path is
`/life-dashboard/`; adjust it in `vite.config.ts` if the repository or hosting
path changes. A GitHub Pages site serves the application code publicly;
personal records are kept in the current browser's IndexedDB, not in GitHub.
They are not synced or encrypted, and clearing browser data can remove them.
Backup and restore will be implemented in a later phase.