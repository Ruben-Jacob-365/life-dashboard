# Life Dashboard architecture proposal

Status: **approved**. The design describes the intended application; see
[progress.md](progress.md) for what has actually been implemented.

## 1. Goals and boundaries

Life Dashboard is a private, single-user, local-first web application for tasks
with optional reminders and habits. It will use Vite, TypeScript, IndexedDB, a PWA
service worker and static deployment to GitHub Pages. There is no account,
server, hosted database or automatic cross-device synchronization. Dashboard
and analytics data must come from persisted records, never sample data.

Browser storage is private to the browser profile and origin, but is not an
encrypted vault. Someone with access to that profile or device may be able to
read it. Browser storage can be cleared or evicted, and private browsing may
not persist data. Request persistent storage where supported, explain its
limitations, and provide export and restore. Avoid third-party analytics,
external scripts and unnecessary network requests. GitHub Pages serves only
the application code; personal records stay in the local browser.

### Important notification limitation

A static, serverless PWA cannot guarantee that code runs at a scheduled time
when the app is closed, the device is asleep, or the browser suspends it.
Browser support and permissions also vary. A service worker and notification
permission alone do not provide reliable scheduled background alarms.
While the app is open, it will check for due reminders and show browser
notifications when permitted. On opening or resuming, it will reconcile and
display missed reminders until the user dismisses or snoozes them. If
notifications are blocked or unsupported, the in-app reminder list remains
available. The UI must clearly communicate these limitations and never claim
guaranteed background delivery.

Reference: [MDN Notifications API](https://developer.mozilla.org/en-US/docs/Web/API/Notifications_API)
and [MDN Periodic Background Synchronization API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Periodic_Background_Synchronization_API).

## 2. Application structure

- **Presentation:** responsive page components for Dashboard, Tasks,
  Calendar, Habits, Analytics and Settings; shared forms, dialogs,
  calendar and chart components. Light/dark mode and keyboard accessibility are
  first-class requirements.
- **Domain:** typed entities, validation, timezone-aware date operations,
  recurrence expansion, occurrence state, habit calculations and analytics.
  Pure calculation functions should be independently testable.
- **Persistence:** an IndexedDB repository layer owns schema migrations,
  transactions, indexes, query boundaries and error reporting. UI components
  do not manipulate object stores directly.
- **Application services:** coordinate multi-store writes, occurrence
  reconciliation, reminder delivery, backup/restore and dashboard queries.
  A shared data-change mechanism refreshes affected views after committed
  writes and notifies other open tabs where supported.
- **PWA and deployment:** a service worker caches versioned application assets
  for offline use. Navigation and asset URLs must work under a GitHub Pages
  repository base path; prefer hash-based client navigation unless a different
  static-host-safe approach is justified. Updates must not erase IndexedDB.

The exact UI framework and small, maintained libraries for IndexedDB,
timezone-aware date arithmetic, recurrence and charts will be selected during
Phase 1. They must work offline after installation and with a static build;
introduce only dependencies needed by the approved functionality.

Phase 1 selected React for the UI, `idb` for IndexedDB access, and
`vite-plugin-pwa` for the offline shell. Phase 2 uses the Temporal polyfill for
time zone and calendar arithmetic. Further stores and indexes will be added
with versioned migrations as their phases are implemented.

## 3. Data model

All IDs are locally generated stable identifiers. Store creation/update
timestamps as UTC instants; store date-only values as `YYYY-MM-DD` strings,
not midnight UTC timestamps. Records have a schema version where needed for
migration and backup validation. Indexes below are logical requirements; the
physical IndexedDB key paths and compound indexes are finalized with the
repository implementation.

The application implements database version 6. In the actual schema, one-time tasks and
individual recurring occurrences share the `tasks` store, with separate
`taskSeries` versions and `subtasks`, `categories` and `tags` stores. Occurrence
keys are unique within each series version; a shared root and explicit
exceptions preserve edited occurrences across future schedule revisions.
Category and tag IDs link to normalized dictionaries while task records retain
display snapshots. Task category fields and dictionary entries remain stored
for compatibility, but the task interface uses tags instead. Habit definitions,
schedule versions, daily occurrence snapshots and daily progress records have
their own stores. The task-related rows below describe logical entities, not
additional physical stores. Backup exports and restores these stores.

The user chose task-attached reminders instead of a separate reminder module.
An optional reminder is stored on the individual task record as an instant,
pending/dismissed state and notification-attempt marker. This optional field
does not require a database version change. Recurring occurrences may have
individual reminders; they are not generated from the series template.
The user also chose a calendar of tasks instead of a separate event entity.
Month, week and day views count unfinished tasks by displayed due date, not
occupied hours. Completed tasks stay visible and undated tasks are excluded.

| Store | Key fields | Relationships / indexes |
| --- | --- | --- |
| `settings` | singleton ID, legacy IANA timezone, theme, week start | One local configuration per database; runtime time zone comes from the device. |
| `categories` | ID, name, optional color, scope | Legacy task references retained for compatibility. |
| `tags` | ID, name | Reusable task tags; normalized names are unique. |
| `tasks` | ID, title, description, due date, optional due time, priority, status, category ID, tag IDs, recurrence series ID, timestamps | Index status, due date, category and creation time. A non-recurring task is its own record. |
| `subtasks` | ID, task ID, title, completed, position | Index task ID; delete with their parent task. |
| `taskOccurrences` | ID, series ID, occurrence key, due date/time snapshot, title/description/priority/category/tag snapshots, status, completion time | Unique `(series ID, occurrence key)`; indexes by due date and status. Recurring task instances have independent state and subtasks. |
| `taskOccurrenceSubtasks` | ID, task occurrence ID, title snapshot, completed, position | Index occurrence ID; delete with their occurrence. |
| `habits` | ID, name, description, active/paused/archived state, current schedule version, timestamps | Index state; archiving does not delete history. |
| `habitSchedules` | ID, habit ID, schedule snapshot, effective range, reconciliation cursor | Index habit; preserves old schedule definitions. |
| `habitDays` | habit/date key, habit ID, schedule ID, date, goal and unit snapshot | Unique habit/date key; retains scheduled days, including incomplete ones. |
| `habitEntries` | habit/date key, habit ID, date, recorded value, update time | Separate daily progress records; correcting one day does not overwrite another. |
| `recurrenceSeries` | ID, entity type and parent ID, active version, lifecycle state | Recurring task schedules are versioned. |
| `scheduleVersions` | ID, owner type and ID, effective range, IANA zone, local start, frequency/interval, weekdays, monthly anchor and optional end/count | Versions are immutable once effective; index owner and effective range. Habit schedules use the same versioning principle. |

Standalone tasks may have no due date, as confirmed for quick-add. Undated
tasks are not overdue or upcoming and sort after dated tasks by due date.
Timed and recurring tasks require a due date.

Logical foreign keys are enforced by application services because IndexedDB
does not enforce them. Creating, editing or deleting related records uses
transactions. Deleting a task also deletes its attached reminder; completing
it dismisses the reminder. Deleting a recurring item offers an explicit scope:
one occurrence, this and future occurrences, or the entire series including
history, with a clear warning for destructive choices. Removing a category or
tag unassigns it without deleting the items.

## 4. Scheduling and historical integrity

- A recurrence series is a template, not an already completed occurrence.
  Supported rules are daily, weekly and monthly for tasks. A monthly rule anchored on a day missing from a month
  uses that month's last day and returns to the original anchor thereafter.
- Occurrence keys identify the original scheduled local slot, not a snoozed
  time or edited display time. Expansion uses bounded date ranges, a unique
  compound key and atomic writes so repeated refreshes or multiple tabs do not
  create duplicates.
- The task list materializes missed occurrences and a rolling 90-day horizon,
  plus an upcoming occurrence beyond that horizon when needed. It shows a
  progress indicator for long reconciliation batches. The calendar extends
  materialization through its displayed range, including a time-zone buffer.
- Before a schedule or template changes, reconcile all elapsed occurrences
  through the edit boundary using the old version. Preserve their snapshots,
  completion and dismissal state; create a new effective version for future
  slots. Explicitly editing one occurrence creates an override, not a change
  to past or other occurrences. Reconcile missed reminders on startup and
  resume rather than dropping them. Long gaps must be processed in bounded
  batches with progress/error reporting, not silently truncated.
- Due dates without times are date-only; they become overdue after the end of
  that local day. Timed tasks become overdue after their due instant.
  Completed items are not overdue. Past-due reminders remain visible until
  dismissed or snoozed.
- Validation rejects empty titles, invalid dates and invalid schedules.
- Detect the browser's device IANA time zone at startup, on focus/visibility
  changes and periodically while open; report detection failures. Use it for
  new schedules, date boundaries, the dashboard and analytics. Existing timed
  tasks and reminders preserve their instants as the device zone changes;
  recurring schedules retain their original zone and date-only tasks retain
  their calendar dates. Historical occurrence snapshots are not rewritten.
  When a daylight-saving transition makes a wall time nonexistent, move it
  forward by the gap; for an ambiguous time, use the earlier instant. If the
  device zone changes while a task editor is open, require it to be reopened.

### Habits

- Daily, selected-weekday and every-N-days schedules have a snapshot for each
  scheduled day. A daily goal is a check-off or a positive amount and unit.
  The stored daily value can be corrected; it is not an event-by-event log.
  Amount increments read and update the daily total in one IndexedDB
  transaction to prevent lost updates across tabs. New increments are capped
  at the occurrence's target; explicit corrections cannot exceed it. Existing
  over-target history is retained unchanged.
- Weekly schedules track the number of distinct days that reach the daily goal
  in each configured local calendar week. Weekly periods are derived from daily
  snapshots and schedule versions. The target of a partial week is capped by
  the number of available days. Changing week start recalculates weekly
  summaries from unchanged daily records. Heatmaps show daily activity.
- Overall daily calendar rings count completed daily occurrences divided by
  scheduled daily occurrences and weekly occurrences with recorded activity;
  inactive weekly opportunities do not count as missed days. Archived
  occurrences remain included. The overall and individual calendars have week
  and month views; future days are not offered for recording.
- A period is complete when its daily or weekly target is reached.
  Current streak counts consecutive completed scheduled occurrences through
  the latest eligible occurrence, without treating an unfinished current
  period as a failure. Longest streak uses the same occurrence sequence.
  Weekly/monthly consistency is completed eligible occurrences divided by
  eligible scheduled occurrences whose period ends in that reporting window;
  exclude future and unfinished current periods and display an empty state
  instead of a misleading zero when the denominator is zero.
- Custom duration is inclusive calendar days from the start; paused days do
  not extend the end date. Pause and archive retain the already-scheduled
  current day, but create no subsequent days. Resume or a schedule/goal edit
  starts a new version on the next available date; a midweek version change
  splits the week into independently counted partial periods. Names and notes
  can change without splitting a period. Archived records remain available.
  If the local date moves backward, already-created future-dated snapshots are
  retained and the new schedule starts after them. Reconciliation processes
  missed days in bounded, transactional batches with unique habit/date keys.
  Confirmed deletion removes the habit, its schedule versions, daily snapshots
  and progress records together in one transaction; archiving keeps them.

## 5. Reminders, notifications and concurrency

An in-app scheduler checks due occurrences while at least one app tab is open,
and rechecks after startup, focus, resume and relevant writes. Permission is
requested only after an explicit user action. A persisted delivery claim,
acquired atomically across tabs, reduces duplicate notifications. Failed
notification attempts release the claim for retry; a crash after a claim may
prevent a browser alert. The pending reminder remains visible in the app until
dismissed or snoozed. Dismiss applies
to the task; snooze moves its reminder ten minutes forward. Reminders on
recurring occurrences are independent, and completed tasks dismiss their
reminder. Reminders preserve their instant when the device time zone changes.
Notifications are not proof that the user saw them.

## 6. Dashboard and analytics

Queries read IndexedDB records and materialized occurrences, then aggregate in
the device time zone. Pending tasks include overdue or undated tasks and
those due today through six days ahead; reminders include missed and pending
reminders through the same date. The schedule merges timed tasks and reminders
chronologically; date-only tasks appear separately. Today's habit checklist
includes active weekly opportunities, which are optional on any given day.

Analytics groups currently completed task occurrences by completion timestamp:
the last seven days, eight configured weeks and six months. Reopening or
deleting a task removes it from these counts because the database does not
retain a separate task completion event history. The completed total is
for the current configured week; the pending total uses the actionable
seven-day definition above. The weekly tag breakdown counts a completed task
once per tag, with a separate untagged count. Overdue aging groups currently
overdue tasks by local calendar days and does not claim to show historical
overdue trends.
Habit activity counts completed daily records including archived history;
consistency and streaks reuse the habit period calculations. The current week
and month are partial. Recurring instances count individually, not templates.
Empty datasets show empty states. Successful changes trigger refresh and
cross-tab notification; failed refreshes show an error and do not invent data.

## 7. Backup, recovery and security

- Export a versioned JSON backup containing all stores, settings, schedule
  versions and occurrence history from one read transaction. The unencrypted
  file contains private data and is never uploaded automatically.
- Restore validates file format, database version, record values, IDs and
  references before writing. It explicitly **replaces** the database in one
  transaction after destructive confirmation; unsupported versions and failed
  writes leave the existing database unchanged. Users should export current
  data and close other tabs first. Other open tabs reload after a successful
  restore; concurrent edits in those tabs are not merged. Merge is out of scope.
- Migrations are versioned and tested with representative old databases.
  Storage errors, quota exhaustion and failed transactions are visible; never
  substitute success-shaped empty data. Request persistent browser storage
  where available and show whether it was granted.
- Render user content as text, validate inputs and imports, avoid unsafe HTML,
  and keep dependencies minimal. A local passphrase/encryption layer is not
  included in this proposal.

## 8. Phased implementation and validation

Stop after each phase for its tests and record results and deviations in
`progress.md` before continuing.

1. **Foundation:** Vite/TypeScript setup, IndexedDB schema and migrations,
   repository primitives, device time-zone detection, responsive navigation, PWA shell
   and GitHub Pages deployment configuration. Test reload persistence,
   migrations, offline shell, base-path navigation and failure handling.
2. **Tasks:** CRUD, categories/tags, subtasks, recurrence, overdue filters and
   sorting. Test recurring uniqueness, edit boundaries, date-only versus timed
   overdue behavior, deletion and refresh persistence.
3. **Task reminders:** optional per-task alerts, an in-app scheduler,
   notification permission/delivery, missed recovery, snooze and dismiss.
   Test closed-app recovery, permission denial, individual recurring
   occurrences and multi-tab claims; manually check supported browsers.
4. **Calendar:** month/week/day views of scheduled tasks with unfinished-task
   counts. Test week boundaries, timezone transitions, recurrence and edits.
5. **Habits:** schedules, occurrence records, targets, pause/archive, streaks,
   percentages, heatmap and history. Test missed periods, weekly boundaries,
   schedule edits and archived history.
6. **Dashboard and analytics:** live queries, summaries, schedule, charts and
   quick actions. Test calculations against persisted records and verify
   updates after writes and across tabs where supported.
7. **Finish:** backup/restore, accessibility, responsive layouts, themes,
   broader automated and browser tests, offline/deployment verification,
   documentation and error/empty/loading states. Exercise export and restore
   with real records and test storage failure paths.

Each phase may introduce the minimum shared foundation required by its
features; phase order does not imply a feature is complete before its
dependencies and verification exist.

## 9. Decisions for approval

The following defaults were approved before Phase 1:

1. Accept best-effort notifications while open plus persistent missed-reminder
   recovery, rather than guaranteed closed-app alarms that require a different
   platform or backend.
2. Accept local browser-only storage, manual unencrypted backups and no
   automatic synchronization or local passphrase encryption.
3. Accept the schedule, DST, weekly habit and timezone-change semantics above.
4. Approve the seven-phase plan, with testing and progress updates after each
   phase. Implementation begins only after approval.
