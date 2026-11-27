# Life Dashboard

A private, local-first personal dashboard. Phase 1 provides the app shell,
navigation, local settings, offline shell and deployment configuration. Tasks,
reminders, events, habits, analytics and backup are not implemented yet.
See [architecture.md](architecture.md) and [progress.md](progress.md).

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