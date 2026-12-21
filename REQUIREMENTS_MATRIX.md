# Requirements Matrix

| Requirement | Status | Evidence / limitation |
|---|---|---|
| Preserve and audit existing code | Complete | Empty baseline captured in `PROJECT_BASELINE.md` |
| Eight distinct role definitions | Partial | Roles and distinct demo operations in `server.js`; no eight independent LLM instances |
| Mission DAG and persisted replay | Implemented (MVP) | Task graph and ordered SQLite events; inspect UI/API |
| Demo mode | Implemented | Deterministic local heuristics labeled simulated |
| Gemini provider | Partial | Server-side key, timeout, JSON parsing; untested without credentials/network |
| Safe registered tool | Partial | Fixed report builder only; no arbitrary commands; not a generalized registry |
| Retry/recovery | Partial | One transient research failure, max two attempts, fixed short delay; no exponential jitter or breaker |
| Output verification | Partial | Required evidence fields and completion; not semantic truth verification |
| Approval/rejection | Partial | Exact single pending action; reject closes workflow; approval demo path |
| SQLite persistence | Implemented | Missions, graph, reports, approvals, events |
| Authentication / ownership | Missing | No users or authorization; unsafe for public exposure |
| SSE, pause/resume/cancel | Missing | No event stream or execution controls |
| Reports JSON/CSV/PDF | Partial | JSON mission record and CSV event export; no PDF |
| Responsive frontend | Implemented (basic) | Single-file app CSS, not React; no automated browser test |
| Failure lab | Partial | transient and approval/rejection only; rate-limit/schema/timeout demos absent |
| Docker/PostgreSQL/migrations | Missing | No production container or migration system |
| Public deployment/repository/video | Missing | No credentials or external publication authorized/performed |
| Judge reviews / competitive / business docs | Prepared as internal analysis | See individual files; not judges' actual opinions |
| Eligibility confirmation | User-dependent | Participant must confirm age/student rules |
