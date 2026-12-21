# Devpost Submission Draft — MissionControl AI

> Replace every bracketed placeholder and verify every claim before submitting.

## Tagline
A transparent mission-control layer for coordinating specialist agents, recovering from failures and keeping humans in control.

## Inspiration
Multi-step operational tasks often require planning, evidence gathering, analysis, execution and verification. A single opaque AI response makes it difficult to understand what happened, recover from failures or decide when an action should proceed. MissionControl AI explores a more observable workflow model.

## What it does
MissionControl AI accepts a mission objective and creates a persisted task graph with specialist roles. It records task status and events, supports a deterministic demo provider, demonstrates a transient failure and retry, and pauses at a human approval gate before a bounded report operation. A reviewer can inspect mission traces and export mission JSON or event CSV.

## How it was built
The current package uses Node.js, the built-in HTTP server and SQLite via `node:sqlite`. The browser UI is served from the same process. The optional Gemini provider is called server-side and validates structured JSON output. Demo mode is deterministic and clearly marked simulated.

## Reliability and safety
The implementation includes bounded request-body parsing, structured provider-response validation, task failure handling, a SQLite transaction around approval decisions, duplicate-decision rejection and a bounded safe operation rather than arbitrary shell execution. The verifier checks required evidence fields and task completion; it does not establish semantic truth independently.

## Challenges
Coordinating asynchronous mission execution with persistence and approval decisions requires careful state handling. The approval path must resume the remaining graph and only complete after verification and reporting.

## Accomplishments
- A locally runnable mission dashboard.
- Persisted mission graph and event history.
- Deterministic failure/retry demonstration.
- Human approval and rejection paths.
- JSON and CSV exports.

## What is next
Authentication and workspace isolation, SSE streaming, a production database and migrations, broader failure simulation, semantic verification, browser E2E, deployment and stronger security controls.

## Built with
Node.js, SQLite (`node:sqlite`), vanilla JavaScript, HTML, CSS, optional Google Gemini API.

## Links — submitter must complete
- Live deployment: [ADD VERIFIED URL — currently not provided]
- Public source repository: [ADD VERIFIED URL]
- Demo video (2–4 minutes): [ADD PUBLIC OR UNLISTED VIDEO URL]
- Team members: [ADD ACTUAL TEAM MEMBERS]
- Third-party credits: [VERIFY AND COMPLETE]

## Disclosure
This package is a local MVP. No public deployment, live Gemini test, user authentication, PostgreSQL runtime, Docker build or browser E2E result is claimed. Verify hackathon eligibility and original-build-window compliance before submission.
