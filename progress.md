# Life Dashboard progress

## Phase overview

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Foundation, IndexedDB, navigation, PWA and GitHub Pages | Complete; user confirmed the live deployment works. |
| 2 | Task management | Complete; user confirmed the live deployment works. |
| 3 | Task reminders and notifications | Complete; user confirmed deployment. |
| 4 | Task calendar | Complete; user confirmed deployment. |
| 5 | Habit tracking and history | Complete; user confirmed deployment. |
| 6 | Dashboard and analytics | Complete; user confirmed deployment. |
| 7 | Backup, responsive refinement, accessibility and broader testing | Backup and restore deployed and confirmed; remaining refinements pending. |

## Handoff: what to do next

1. Continue Phase 7 responsive refinement, accessibility and broader testing.
   A static PWA cannot guarantee
   notification delivery when closed; missed task reminders remain visible.
   See [architecture.md](architecture.md).
2. Update this overview and record each iteration's changes, tests, limitations
   and next step before moving to another phase.

IndexedDB version 6 holds settings, tasks, task series, subtasks, categories,
tags, habits, habit schedule versions, daily snapshots and daily progress.
Browser data is local to each device; backup and restore are implemented.

## Iteration 0: requirements and architecture

Status: **approved**.

- Reviewed the project requirements and existing repository; the repository
  currently contains only the initial README.
- Documented the proposed local-first architecture, IndexedDB stores and
  relationships, recurrence and timezone policies, notification limitations,
  backup strategy, edge cases and seven-phase implementation plan in
  [architecture.md](architecture.md).
- No application code, database or mock data has been created.
- Validation: documentation review only; implementation and phase-specific
  tests have not started.

## Iteration 1: foundation and deployment

Status: **complete; live deployment confirmed by the user**.

- Added a Vite/React/TypeScript application shell, responsive navigation,
  light/dark preferences, IANA time zone and week-start settings.
- Added IndexedDB version 1 with a settings store, transactional initialization,
  validation, visible storage errors and cross-tab preference refresh. Other
  stores will be added with migrations in their respective phases.
- Added a PWA manifest, install icons, offline app-shell caching and a GitHub
  Actions Pages workflow. The app uses the repository-specific base path.
- No personal activity records, backup/restore or mock data are included yet.
- Validation: production build and automated settings tests passed. A browser
  check of the production preview confirmed settings survived reload, the
  service worker controlled the repository base path, an offline reload
  worked, and mobile navigation opened the Tasks placeholder.
- Dependency audit: no production dependency vulnerabilities were reported.
  The current PWA build-tool dependency tree reported four moderate
  development-only advisories; reassess when upstream fixes are available.
- The user confirmed the live deployment works before Phase 2 began.

## Iteration 2: local network development

- Configured the Vite development server to listen on network interfaces so
  the app can be opened from another device on the same network.
- Validation: confirmed the server listened on all IPv4 interfaces and served
  the app through the computer's LAN address; all three existing tests passed.

## Iteration 3: phase handoff

- Added the phase overview and next-step handoff above.
- Validation: documentation-only update; no tests run.

## Iteration 4: Phase 2 task management

- Added persistent task CRUD, categories, tags, subtasks, priorities, statuses,
  overdue detection, filters and sorting.
- Added daily, weekly and monthly series with independent occurrence records,
  scoped edits and deletes, historical snapshots, bounded reconciliation and
  cross-tab updates. Future schedule edits preserve individual overrides.
- Added database migrations through version 4 and explicit time zone change
  choices; daylight-saving transitions use the approved policy.
- Validation: 17 automated task and settings tests and the production build
  passed. Browser checks covered creation, editing, subtasks, completion,
  reload, recurring schedule changes and deletion, cross-tab updates, mobile
  layout and task creation over an insecure LAN origin.
- Limitations: recurring lists use the rolling horizon described in the README;
  other modules and backup/restore remain unimplemented. At this iteration,
  changes had not yet been pushed or verified on GitHub Pages.

## Iteration 5: interface redesign and quick add

- Redesigned the navigation, task list, settings and placeholder-page styling
  for desktop and mobile, while retaining light and dark themes.
- Replaced the task form with a focused dialog: a name is enough to create a
  task, with date, priority, tags, category, recurrence, notes, subtasks and
  status available through optional controls.
- The user chose no default due date. Undated tasks persist, are not overdue
  or upcoming, and sort after dated tasks. Times and recurrence require a date.
- Validation: 19 automated tests and the production build passed. Browser
  checks covered title-only creation and reload, optional details, recurrence
  validation, editing and deleting, mobile layout, dark theme and keyboard
  focus/escape behavior.
- Phase 3 remained next; this redesign had not yet been deployed.

## Iteration 6: task list refinement

- Grouped completed tasks in a collapsible section, with the Completed filter
  expanded by default and separate pagination for active and completed tasks.
- Moved due dates to the right of each task and added readable relative and
  ordinal dates using the configured time zone.
- Validation: 21 automated tests and the production build passed. An isolated
  browser preview verified completion, reopening, filtering, reload
  persistence and the mobile layout.
- Phase 3 remained next; this iteration had not yet been deployed.

## Iteration 7: tag filtering

- Removed the redundant Completed tab; completed tasks remain in the
  collapsible section.
- Added a tag filter that combines with date views, clickable task tags and
  reusable tag suggestions in the editor.
- Removed task category controls and labels without deleting existing category
  data; edits and completions continue to preserve it.
- Validation: 23 automated tests and the production build passed. An isolated
  browser preview checked tag creation and reuse, filtering, completed tasks,
  reload persistence and mobile layout.
- Phase 3 remains next. The user subsequently confirmed the deployment works.

## Iteration 8: deployment handoff

- The user confirmed the latest deployment works. Updated the phase overview
  and handoff to reflect that Phase 2 is deployed and Phase 3 is next.
- Validation: documentation-only update; no tests run.

## Iteration 9: task reminders

- Added optional reminders directly to tasks, with individual reminders for
  recurring occurrences. Removed the separate Reminders navigation item.
- Added app-open notifications, missed-reminder recovery, ten-minute snooze
  and dismissal. Completing a task dismisses its reminder. Reminder instants
  stay fixed when the configured time zone changes.
- Stored optional reminder state on existing task records without a database
  migration. Notifications require permission and HTTPS or localhost; closed,
  sleeping or suspended apps cannot reliably alert.
- Validation: 28 automated tests and the production build passed. An isolated
  browser preview checked a missed reminder across reload, snooze, blocked
  notifications and removal of the Reminders navigation item. The user later
  confirmed deployment.

## Iteration 10: task calendar

- Added month, week and day views of dated tasks instead of separate events.
  Busy-day shading and counts use unfinished tasks; completed tasks remain
  visible. Tasks can be completed or reopened from the selected day.
- Calendar navigation extends recurring-task materialization through the
  displayed range, using the configured time zone and week start.
- Validation: 31 automated tests and the production build passed. An isolated
  browser preview checked task counts, completion, reload, mobile layout and
  recurring tasks beyond the usual 90-day horizon. This iteration has not
  been deployed.

## Iteration 11: calendar color contrast

- Strengthened the three workload shades in light and dark themes and adjusted
  calendar text colors for readability.
- Validation: 31 tests and the production build passed. An isolated browser
  preview checked all three workload levels in month and week views, and text
  contrast was checked against the darkest shade.

## Iteration 12: task menu dismissal

- Task action menus close when clicking or tapping outside, opening another
  menu or choosing an action.
- Validation: 31 tests and the production build passed. An isolated browser
  preview checked outside clicks, touch, menu switching, editing and deletion.

## Iteration 13: habit tracking

- Added IndexedDB version 5, daily occurrence snapshots, schedule versions and
  progress records; no existing task or reminder records are replaced.
- Added daily, weekly, selected-weekday and every-N-days schedules, check-off
  and per-day amount goals, forever or inclusive calendar-day duration, and
  pause, resume, archive and restore. Pauses do not extend a finite duration.
- Weekly goals count successful distinct days. Partial-week targets are capped
  by available days; changing a schedule midweek creates separate partial
  periods. Week-start changes recalculate summaries from unchanged daily data.
- Added streaks, weekly/monthly consistency, a 12-week heatmap and browsable
  daily history. Schedule edits preserve historical daily goals and values.
- Validation: 41 automated tests and the production build passed. Isolated
  browser previews checked weekly amount recording and reload, a 21-day
  check-off habit, goal editing and history persistence, pause/resume/archive,
  archived history, dark mode and a mobile-width layout.
- Locally implemented only; deployment has not been confirmed. Dashboard,
  analytics and backup/restore remain future phases. Data remains local and
  unsynced, including between a phone and computer.

## Iteration 14: simplified habit interface

- Replaced the expanded habit cards and summary panels with a compact list and
  a detail pane shown when a habit is selected. Check-off habits can be marked
  directly from the list; details retain progress, edits, history and status
  actions. Mobile switches between list and detail with a back control.
- Validation: 41 tests and the production build passed. Isolated browser checks
  covered list completion, amount tracking, history, reload persistence,
  pause/resume/archive, mobile navigation, dark mode and narrow-screen layout.
- Locally implemented; deployment has not been confirmed.

## Iteration 15: habit deletion and quick increments

- Added confirmed permanent deletion of habits and their associated history.
  Archiving remains available when history should be retained.
- Added a one-unit plus button for amount goals in the habit list, and custom
  additions or total corrections for a chosen scheduled day in the details.
  Concurrent additions update the stored total transactionally.
- Validation: 44 automated tests and the production build passed. Isolated
  browser checks covered quick and custom additions, corrections, persistence,
  canceling and confirming deletion, and mobile dark-mode layout.
- Locally implemented; deployment has not been confirmed.

## Iteration 16: habit calendars and goal caps

- Added overall and per-habit calendars with week/month views and progress
  rings, historical date selection and cross-tab refresh. Overall daily totals
  include archived history and only count weekly habits on days with activity.
- Count increments now stop at the daily target and show a completion mark;
  custom additions are capped, corrections cannot exceed the target and
  pre-existing over-target history is retained.
- Validation: 47 automated tests and the production build passed. Isolated
  browser checks covered aggregate and individual rings, week/month
  navigation, historical recording, goal caps, persistence and mobile dark
  mode. Future dates remain unavailable for recording.
- Locally implemented; deployment has not been confirmed.

## Iteration 17: compact navigation and input suggestions

- Removed the redundant workspace breadcrumb and decorative page headings;
  mobile navigation no longer displays a separate brand row.
- Disabled browser autocomplete for forms and requested that keyboards
  disable text correction and suggestions in text fields. Mobile keyboards
  may ignore these requests and must then be configured on the device.
- Validation: 47 tests and the production build passed. Isolated browser checks
  verified field attributes, task and habit creation and reload, mobile
  navigation and layout, and desktop calendar navigation.
- Locally implemented; deployment has not been confirmed.

## Iteration 18: mobile task popup position

- Moved the task popup slightly above center on mobile, while keeping desktop
  positioning unchanged and long popup contents scrollable on short screens.
- Validation: production build and isolated browser checks of mobile, short
  viewport and desktop dialog positioning.
- Locally implemented; deployment has not been confirmed.

## Deployment confirmation

- The user confirmed the latest deployment succeeded, including the calendar,
  habits and mobile refinements through iteration 18.

## Iteration 19: dashboard and analytics

- Added the dashboard with actionable pending and overdue task counts, today's
  chronological schedule, task and habit checklists, reminders, upcoming tasks,
  weekly activity and direct task/habit creation.
- Added daily, weekly and monthly activity charts, task totals, habit
  consistency and streaks, with empty and error states and cross-tab refresh.
- Per user choice, pending means overdue, undated or due today through six days
  ahead. Task completion trends use currently completed records: reopening or
  deleting a task removes it from the counts. No completion-event history was
  added. Recurring occurrences count individually.
- Validation: 51 automated tests and the production build passed. Isolated
  browser checks covered creation, completion, amount caps, persistence,
  cross-tab updates, mobile layouts and dark theme.
- Locally implemented; deployment has not been confirmed. Phase 7 is next.

## Iteration 20: automatic device time zone

- Removed the manual time-zone setting and now detect the device zone at
  startup, on focus/visibility changes and periodically while open.
- Existing timed tasks and reminders retain their instants; recurring schedules
  retain their original zone and date-only tasks retain their calendar dates.
  Existing stored records are not rewritten when the device zone changes.
- Preserve unchanged due instants when editing across an ambiguous DST hour;
  require reopening a task editor if the device zone changes while it is open.
- Validation: 53 tests and the production build passed. Isolated browser checks
  changed the detected zone, verified task times and saved preferences, checked
  the editor warning, and confirmed the manual setting is absent.
- Locally implemented; deployment has not been confirmed.

## Deployment confirmation

- The user confirmed deployment of the dashboard, analytics and automatic
  device time-zone changes.

## Iteration 21: backup and restore

- Added versioned, unencrypted JSON downloads covering every IndexedDB store.
  Settings validates a selected file and shows a summary before confirmation.
- Restore replaces all stores atomically, rejects unsupported or invalid files,
  reports errors, and refreshes other tabs after success. Users are warned to
  export current data and close other tabs before replacing it.
- Validation: automated tests cover real-record round trips, recurring history,
  invalid files and both synchronous and asynchronous transaction rollback.
  All 58 tests and the production build passed; the backup module is precached.
  Isolated browser checks covered cancellation, replacement, cross-tab reload
  and mobile layout; an independent Chrome check downloaded and uploaded the
  actual file successfully. The production dependency audit found no issues.
- Deployed and confirmed working by the user. Phase 7 refinements and broader
  testing remain.

## Iteration 22: interface refinements

- The task reminder panel defaults to the current due date and time when first
  opened, without overwriting existing or manually changed reminders. A
  date-only task still requires a reminder time.
- Removed the task and calendar footer notes and shortened the analytics page,
  retaining the summary labels and empty states.
- Validation: task tests and the production build passed. An isolated browser
  check covered defaults, custom and saved reminders, removal, date-only tasks
  and the simplified page text.
- Locally implemented; deployment has not been confirmed.

## Iteration 23: task priority

- Added No priority as the default alongside Low, Medium and High, with explicit
  Medium indicators and priority sorting from High to No priority.
- On the version 6 upgrade, legacy Medium values become No priority for tasks
  and recurring templates, as requested. Version 5 backups receive the same
  conversion on restore; new backups retain explicitly selected Medium values.
- Validation: all 61 tests and the production build passed. An isolated browser
  check covered the default, Medium indicator, persistence and clearing.
  Locally implemented; deployment has not been confirmed.

## Iteration 24: analytics refinement

- Replaced the all-time completed total with this week's completions, kept
  habit consistency, and added a weekly completed-task breakdown by tag.
- Added a current overdue snapshot grouped by local calendar days, rather than
  claiming historical overdue data that was not recorded.
- Validation: focused analytics tests and the production build passed. An
  isolated browser check covered populated data, multi-tag and untagged counts,
  overdue aging, reload persistence and mobile width.
- Locally implemented; deployment has not been confirmed.
