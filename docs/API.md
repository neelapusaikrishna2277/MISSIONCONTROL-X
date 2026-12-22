# API Reference

All routes are served from the same origin. JSON errors use `{ "error": "..." }`.

- `GET /api/health` — application, mode, database and credential status.
- `GET /api/health/providers` — Demo/Gemini provider availability.
- `GET /api/agents` — specialist definitions.
- `GET /api/missions` — mission summaries.
- `POST /api/missions` — body `{ "objective": "...", "mode": "demo|real", "scenario": "none|transient|approval|rejection" }`.
- `GET /api/missions/:id` — persisted graph, report and ordered event history.
- `DELETE /api/missions/:id` — delete mission and associated events/approval records.
- `GET /api/missions/:id/events` — mission event replay.
- `GET /api/approvals` — pending approval requests.
- `POST /api/approvals/:id/approve` — authorize this exact pending action once.
- `POST /api/approvals/:id/reject` — reject and close the mission without execution.
- `GET /api/reports/:missionId/export?format=json|csv` — download mission evidence or event CSV.
The execution is currently in-process and most demo missions finish during the request. Approval scenarios persist as `AWAITING_APPROVAL` until decided. No authentication is implemented; do not expose this API to untrusted users.
