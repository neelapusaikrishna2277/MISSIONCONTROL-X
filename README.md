# MissionControl X

**Trustworthy multi-agent operations and reliability platform (local MVP).** MissionControl X turns a user objective into a persisted task graph, runs specialist workflow roles, records an event trace, validates required output structure, and pauses at a human approval gate when the approval scenario is selected.

> **Honest scope:** This ZIP packages the supplied Node.js/SQLite implementation and a new browser interface. It is a functional local demo/MVP, not a production-secure public SaaS. The current server has no user authentication or workspace authorization. Demo mode uses deterministic local heuristics. Gemini mode requires a server-side API key and has not been live-verified in this package.

## Requirements

- Node.js **22.16+** (uses the built-in `node:sqlite` module; Node may print an experimental warning)
- No npm dependencies are required.

## Run on Windows PowerShell

```powershell
cd MissionControl-AI-Final
Copy-Item .env.example .env
node --version
node server.js
```

Open **http://localhost:3000**. The app creates `data/missioncontrol.sqlite` automatically.

To stop the server, press `Ctrl+C` in the terminal.

## Demo walkthrough

1. Keep **Deterministic Demo** selected.
2. Enter an objective of at least five characters and launch it.
3. Open the mission trace to inspect agent task states and persisted events.
4. Choose **Transient failure + retry** to see the research task fail once and retry.
5. Choose **Human approval gate** to pause before the registered report operation; approve it in Pending approvals.
6. Choose **Approval rejection** to verify the operation remains blocked after rejection.
7. Export completed mission JSON or event CSV from the mission detail panel.

All Demo-mode outputs are explicitly simulated and do not claim external research or real-world changes.

## Gemini mode

Set `GEMINI_API_KEY` in the server environment (never in frontend code). Optional settings:

```env
APP_MODE=demo
PORT=3000
DATABASE_PATH=./data/missioncontrol.sqlite
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
GEMINI_TIMEOUT_MS=30000
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
```

Restart the server after changing environment variables. Real mode makes Gemini generate structured JSON for research and analysis. It does not browse the web or execute arbitrary commands. A valid key/network connection is required; no live Gemini result is claimed in this delivery.

## Tests

```powershell
npm test
npm run check
```

## API summary

- `GET /api/health`
- `GET /api/health/providers`
- `GET /api/agents`
- `GET /api/missions`
- `POST /api/missions`
- `GET /api/missions/:id`
- `GET /api/missions/:id/events`
- `DELETE /api/missions/:id`
- `GET /api/approvals`
- `POST /api/approvals/:id/approve`
- `POST /api/approvals/:id/reject`
- `GET /api/reports/:id/export?format=json|csv`

See [`docs/API.md`](docs/API.md) and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Security and deployment limitations

- No authentication or workspace isolation is implemented. **Do not expose this server publicly or deploy it with real user data.**
- CORS is restricted to the configured `CORS_ORIGINS` list by default, but CORS is not authentication.
- Demo tools do not run shell commands or arbitrary code.
- The current SQLite database is local persistence; no PostgreSQL or migration framework is included.
- No SSE stream, Docker setup, cloud deployment, or browser automation suite is included.
- The server is intended for local evaluation and demo use until authentication, authorization, production database operations, rate limiting, and security review are added.

## Third-party components

- Node.js built-in modules (`node:http`, `node:fs`, `node:path`, `node:sqlite`, `node:crypto`).
- Google Gemini API is optional and accessed by server-side HTTP request when configured.

## Hackathon submission integrity

Do not claim public deployment, live Gemini verification, production security, benchmark performance, or completed external actions unless independently verified. Confirm eligibility, team information, credits and build-window compliance yourself before submission.
