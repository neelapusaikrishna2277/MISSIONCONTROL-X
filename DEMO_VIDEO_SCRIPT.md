# Demo Video Script (2–4 minutes)

Record the actual running local app. Do not add simulated overlays or imply Demo Mode used live Gemini, external browsing, or real-world tools.

- **0:00–0:20 — Problem:** Explain why multi-step operational work needs coordinated agents, traceability, recovery and human control.
- **0:20–0:45 — Product:** Show the MissionControl dashboard and explain that the local workspace persists missions in SQLite.
- **0:45–1:20 — Normal run:** Launch a Demo-mode objective. Open the mission trace and show the persisted planner, research, analysis, security, execution, verification and reporting task roles.
- **1:20–1:55 — Resilience:** Launch a second mission with “Transient failure + retry.” Show the research attempt count and retry events. Clearly say the failure is injected for demonstration.
- **1:55–2:30 — Human approval:** Launch an approval-gated mission. Show it waiting, approve it, then show executor, verifier and reporter tasks finish. Optionally show a rejected mission remains blocked.
- **2:30–3:00 — Evidence and limits:** Export the JSON or CSV trace. State that demo output is deterministic, Gemini mode requires a key, and this package is a local MVP rather than a production deployment.
- **3:00–3:20 — Close:** Summarize the value of visible orchestration, persisted evidence and explicit approval control.

## Recording checklist

- Start with a clean browser and fresh test database if appropriate.
- Keep secrets and terminal environment variables off-screen.
- Show actual successful runs, not edited result states.
- Ensure the mission ID and timestamps are readable.
- Keep the final video between 2 and 4 minutes.
- Upload as public or unlisted and verify playback before inserting the link in Devpost.
