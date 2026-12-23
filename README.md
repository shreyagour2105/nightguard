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
