# Life Dashboard progress

## Phase overview

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Foundation, IndexedDB, navigation, PWA and GitHub Pages | Complete; user confirmed the live deployment works. |
| 2 | Task management | Complete; user confirmed the live deployment works. |
| 3 | Task reminders and notifications | Implemented and tested locally; not deployed. |
| 4 | Events and calendar | Not started. |
| 5 | Habit tracking and history | Not started. |
| 6 | Dashboard and analytics | Not started. |
| 7 | Backup, responsive refinement, accessibility and broader testing | Not started. |

## Handoff: what to do next

1. Deploy the latest task-reminder changes if desired. The user chose
   task-attached reminders, not a separate reminders section.
2. Next is Phase 4: events and calendar. A static PWA cannot guarantee
   notification delivery when closed; missed task reminders remain visible.
   See [architecture.md](architecture.md).
3. Update this overview and record each iteration's changes, tests, limitations
   and next step before moving to another phase.

IndexedDB version 4 currently holds settings, tasks, task series, subtasks,
categories and tags. Browser data is local to each device; backup and restore
are planned for Phase 7.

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
  notifications and removal of the Reminders navigation item. Changes are not
  yet deployed.
