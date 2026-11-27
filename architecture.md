# Life Dashboard architecture proposal

Status: **approved**. The design describes the intended application; see
[progress.md](progress.md) for what has actually been implemented.

## 1. Goals and boundaries

Life Dashboard is a private, single-user, local-first web application for tasks,
reminders, events and habits. It will use Vite, TypeScript, IndexedDB, a PWA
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

- **Presentation:** responsive page components for Dashboard, Tasks, Reminders,
  Calendar / Events, Habits, Analytics and Settings; shared forms, dialogs,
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

Phase 2 implements database version 4. In the actual schema, one-time tasks and
individual recurring occurrences share the `tasks` store, with separate
`taskSeries` versions and `subtasks`, `categories` and `tags` stores. Occurrence
keys are unique within each series version; a shared root and explicit
exceptions preserve edited occurrences across future schedule revisions.
Category and tag IDs link to normalized dictionaries while task records retain
display snapshots. Task category fields and dictionary entries remain stored
for compatibility, but the task interface uses tags instead. The task-related rows below describe logical entities, not
additional physical stores. Other modules remain proposed.

| Store | Key fields | Relationships / indexes |
| --- | --- | --- |
| `settings` | singleton ID, IANA timezone, theme, notification preferences | One local configuration per database. |
| `categories` | ID, name, optional color, scope | Optional references from tasks and events; unique name within scope. |
| `tags` | ID, name | Reusable task tags; normalized names are unique. |
| `tasks` | ID, title, description, due date, optional due time, priority, status, category ID, tag IDs, recurrence series ID, timestamps | Index status, due date, category and creation time. A non-recurring task is its own record. |
| `subtasks` | ID, task ID, title, completed, position | Index task ID; delete with their parent task. |
| `taskOccurrences` | ID, series ID, occurrence key, due date/time snapshot, title/description/priority/category/tag snapshots, status, completion time | Unique `(series ID, occurrence key)`; indexes by due date and status. Recurring task instances have independent state and subtasks. |
| `taskOccurrenceSubtasks` | ID, task occurrence ID, title snapshot, completed, position | Index occurrence ID; delete with their occurrence. |
| `events` | ID, title, description, start/end local date/time, all-day flag, location, category ID, recurrence series ID, timestamps | Index date range and category. A non-recurring event is its own record. |
| `eventOccurrences` | ID, series ID, occurrence key, start/end and display-field snapshots, cancellation or override state | Unique `(series ID, occurrence key)`; indexes for range queries. |
| `reminders` | ID, title, description, scheduled local date/time, optional link type and ID, recurrence series ID, timestamps | Optional link is either a task or an event, never both. Index scheduled time and link. |
| `reminderOccurrences` | ID, reminder or series ID, occurrence key, scheduled instant and content/link snapshots, state, snoozed-until instant, dismissal time, delivery metadata | Unique `(reminder ID, occurrence key)`; index state and effective due time. One-time reminders also have an occurrence so missed, snoozed and dismissed states persist. |
| `habits` | ID, name, description, active/paused/archived state, current schedule version, timestamps | Index state; archiving does not delete history. |
| `habitOccurrences` | ID, habit ID, schedule version, occurrence key, period boundaries, target and display snapshots, progress, completion time | Unique `(habit ID, occurrence key)`; index habit and period. Incomplete occurrences are retained as well as completed ones. |
| `habitCompletionRecords` | ID, habit occurrence ID, completed amount, recorded time | Index occurrence ID; transactionally update its progress. Records are separate from the habit and permit corrections without overwriting other occurrences. |
| `recurrenceSeries` | ID, entity type and parent ID, active version, lifecycle state | One series belongs to one task, reminder or event. |
| `scheduleVersions` | ID, owner type and ID, effective range, IANA zone, local start, frequency/interval, weekdays, monthly anchor and optional end/count | Versions are immutable once effective; index owner and effective range. Habit schedules use the same versioning principle. |

Standalone tasks may have no due date, as confirmed for quick-add. Undated
tasks are not overdue or upcoming and sort after dated tasks by due date.
Timed and recurring tasks require a due date.

Logical foreign keys are enforced by application services because IndexedDB
does not enforce them. Creating, editing or deleting related records uses
transactions. Deleting a task or event unlinks associated reminders while
retaining them and their history; deleting a reminder deletes its occurrences
only after confirmation. Deleting a recurring item offers an explicit scope:
one occurrence, this and future occurrences, or the entire series including
history, with a clear warning for destructive choices. Removing a category or
tag unassigns it without deleting the items.

## 4. Scheduling and historical integrity

- A recurrence series is a template, not an already completed occurrence.
  Supported initial rules are daily, weekly and monthly for tasks; one-time or
  recurring reminders and events use the same rule vocabulary. Events retain
  their own duration. A monthly rule anchored on a day missing from a month
  uses that month's last day and returns to the original anchor thereafter.
- Occurrence keys identify the original scheduled local slot, not a snoozed
  time or edited display time. Expansion uses bounded date ranges, a unique
  compound key and atomic writes so repeated refreshes or multiple tabs do not
  create duplicates. Range queries include events that start before the
  requested window but overlap it.
- The task list materializes missed occurrences and a rolling 90-day horizon,
  plus an upcoming occurrence beyond that horizon when needed. It shows a
  progress indicator for long reconciliation batches.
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
- All-day events use an inclusive start date and exclusive end date; timed
  events use a start instant and exclusive end instant. Validation rejects
  empty titles, invalid dates, end before start, invalid schedules, and
  nonexistent references.
- Use the user's configured IANA timezone for scheduling, date boundaries,
  the dashboard and analytics. Store a schedule's zone and local wall time,
  plus resolved instants for occurrences. When a daylight-saving transition
  makes a wall time nonexistent, move it forward by the gap; for an ambiguous
  time, use the earlier instant. Surface this policy in settings and forms.
  Timezone changes require an explicit choice and preview: retain existing
  future instants or retain local wall times under the new zone. Historical
  occurrence snapshots and their original zones remain unchanged.

### Habits

- A daily schedule has one daily occurrence; selected-weekday schedules have
  one occurrence on each selected day; custom schedules initially mean every
  N days from an anchor date. Each occurrence has a positive integer target
  and accumulates completion records toward it.
- A weekly schedule has one occurrence per configured local calendar week
  with a target count; actions can be recorded on any day in that week.
  Week start is a settings value, defaulting to Monday. Calendar heatmaps
  show actual recorded activity by local date, including multiple actions.
- An occurrence is complete when its recorded total reaches its target.
  Current streak counts consecutive completed scheduled occurrences through
  the latest eligible occurrence, without treating an unfinished current
  period as a failure. Longest streak uses the same occurrence sequence.
  Weekly/monthly consistency is completed eligible occurrences divided by
  eligible scheduled occurrences whose period ends in that reporting window;
  exclude future and unfinished current periods and display an empty state
  instead of a misleading zero when the denominator is zero.
- Paused intervals generate no scheduled occurrences. Resume starts a new
  schedule version. Archived habits are excluded from active checklists but
  their occurrences, activity and analytics remain available. Edit and archive
  operations do not rewrite historical snapshots.

## 5. Reminders, notifications and concurrency

An in-app scheduler checks due occurrences while at least one app tab is open,
and rechecks after startup, focus, resume and relevant writes. Permission is
requested only after an explicit user action. A persisted delivery claim,
acquired atomically across tabs, reduces duplicate notifications; stale claims
must be recoverable after a crash. Browser delivery cannot be made exactly-once
across crashes, permission changes or operating-system failures, so in-app
state is authoritative and notification attempts and errors are recorded.
Dismiss applies to the occurrence; snooze sets its next due instant without
changing the original occurrence key. Subsequent recurring occurrences are
independent. Notifications must not be treated as proof that the user saw
them. Action support varies by browser, so snooze and dismiss are always
available in the app.

## 6. Dashboard and analytics

Queries read IndexedDB records and materialized occurrences, then aggregate in
the configured timezone. Dashboard cards count pending and overdue tasks,
upcoming non-dismissed reminders, today's overlapping events and today's habit
progress. The schedule merges timed tasks, events and reminders chronologically
and identifies all-day/date-only items separately. Upcoming lists and the
weekly summary use explicit date ranges displayed in the UI.

Analytics uses actual completion timestamps and occurrence history: daily,
weekly and monthly task completions; completed versus pending tasks; historical
activity; habit streaks and consistency. Define chart date ranges and
denominators in the UI. Recurring instances count individually, while templates
do not. Empty datasets produce useful empty states, not fabricated charts.
Changes trigger refresh only after a successful transaction.

## 7. Backup, recovery and security

- Export a versioned JSON backup containing all stores, settings, schedule
  versions and occurrence history. Warn that the file is unencrypted and
  contains private data; never upload it automatically.
- Restore validates file format, schema version, IDs, references and values
  before writing. The initial proposed mode is explicit **replace**, with a
  destructive confirmation and recommendation to export the current database
  first. Restore must be atomic, reject unsupported future versions and report
  failures without leaving a partial database. Merge is out of scope initially.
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
   repository primitives, timezone settings, responsive navigation, PWA shell
   and GitHub Pages deployment configuration. Test reload persistence,
   migrations, offline shell, base-path navigation and failure handling.
2. **Tasks:** CRUD, categories/tags, subtasks, recurrence, overdue filters and
   sorting. Test recurring uniqueness, edit boundaries, date-only versus timed
   overdue behavior, deletion and refresh persistence.
3. **Reminders:** CRUD, links, recurring occurrences, in-app scheduler,
   notification permission/delivery, missed recovery, snooze and dismiss.
   Test closed-app recovery, permission denial, recurrence and multi-tab claims;
   manually check supported browsers.
4. **Events:** CRUD, all-day and recurring events, day/week/month calendar and
   dashboard-ready queries. Test overlap boundaries, timezone transitions and
   historical edits.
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
