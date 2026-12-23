# NightGuard

NightGuard audits a local npm checkout and runs three Omega agents to prioritize findings, propose changes and review the plan. The six-hour CLI worker uses SQLite for recovery. The local API and React dashboard manage separate, in-memory scans.

## Start on macOS

Use Node 24 with npm 11 and a trusted checkout. Run these commands from its root in zsh. Keep the lid open and the Mac plugged in.

```zsh
npm ci && npm run build
read -rs 'GEMINI_API_KEY?Gemini API key: '; echo
export GEMINI_API_KEY
caffeinate -i node scripts/worker.mjs --smoke
```

Only after the smoke cycle succeeds, launch the unattended worker in the same shell.

```zsh
umask 077
mkdir -p runs
nohup caffeinate -i node scripts/worker.mjs > "runs/shift-$(date +%Y%m%d-%H%M%S).log" 2>&1 < /dev/null &
unset GEMINI_API_KEY
```

Run `node scripts/report.mjs` to list IDs and progress. Run `node scripts/report.mjs RUN_UUID` to print private evidence as JSON lines. After a kill, restore the key and original configuration, then run `caffeinate -i node scripts/worker.mjs --resume=RUN_UUID`. Add `--smoke` only for smoke runs. See [operations and limitations](docs/operations.md).

## Development

```sh
npm ci
npm audit
npm run typecheck
npm run lint
npm test -- --coverage
npm run build
npm start
```

In another terminal, run `npm run dev` and open http://localhost:5173. The API listens on loopback port 3000. Dashboard stop applies to its own scan, not a CLI shift. Use the worker PID in the shift log to interrupt a CLI shift. Run the worker from a trusted checkout only.

## Design references

The following original design documents describe goals. Use the operations guide for implemented behavior and required credentials.

- [Architecture](docs/architecture.md)
- [Threat model](docs/threat-model.md)
- [Tirion](docs/tirion-integration.md)
- [Omega](docs/omega-integration.md)
- [Evidence requirements](docs/judging-evidence.md)
- [MIT license](LICENSE)

## Live evidence dashboard

Open [NightGuard](https://nightguard-theta.vercel.app). The hosted console is read-only: it reads the public main revision, commit-specific SonarQube and GitHub Actions results, OSV advisory matches for the lockfile, and redacted worker checkpoints from the `nightguard-evidence` branch. A zero count means the latest scan returned no findings; compare it with the initial audit instead of treating it as proof of an autonomous fix. The hosted site cannot start or stop a local worker.

The published December 23 overnight shift was started with the earlier audit/triage worker. Its recorded runtime and model-response events do not establish that the newer three-role implementation completed that same shift. The full local run log, a real restart experiment, and Tirion coding evidence must be assessed separately. Never commit API keys, private model output, or the SQLite database.

To inspect an existing macOS shift without stopping it:

```sh
cd ~/Projects/nightguard
tail -n 5 runs/production.log
tail -n 5 runs/dashboard-sync.log
```
