# Security operations console

The browser console can inspect the durable worker's actual reports without exposing the private worker or API. There is no sample or generated operational data.

## Import a shift

From the repository on the worker machine:

```sh
node scripts/report.mjs > shift-summary.jsonl
node scripts/report.mjs RUN_ID > shift-events.jsonl
```

Replace RUN_ID with the identifier printed in the summary. Import both files together; if you import multiple runs, select one under Settings. The browser retains records in memory only. Do not publicly publish reports containing sensitive information. Export records from Morning report or Evidence. Imported records are not independently authenticated, and an exported summary does not assert that the SonarQube quality gate has passed.

A hosted page cannot access localhost on the worker machine. For local scan controls, use the existing API and Vite development server documented in the repository. Local scan activity is not equivalent to the overnight worker.

## Frontend files

- `apps/web/index.html`: dashboard shell.
- `apps/web/public/dashboard.css`: responsive operations design.
- `apps/web/public/dashboard.js`: client-side import, validation, inspection, filters and export, plus loopback-only API controls.

The three files can also be served as a static site (place the CSS and JS beside index.html). The production manual deployment adds restrictive CSP, frame, referrer and MIME headers. No secrets, model credentials, public API or analytics are required by the console.
