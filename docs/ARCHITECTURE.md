# Architecture

## Runtime

A single Node.js HTTP process serves the UI and JSON API. Node's built-in `node:sqlite` persists missions, approval records, and event rows. The frontend is a lightweight same-origin HTML/CSS/JavaScript control surface. No build chain or runtime package installation is required.

## Mission path

`CREATED → VALIDATING → PLANNING → EXECUTING → VERIFYING (task) → COMPLETED`

Approval demo: `EXECUTING → AWAITING_APPROVAL → APPROVED → COMPLETED` or `REJECTED`. A security heuristic can fail validation. Agent tasks are stored as a DAG with stable IDs, dependencies, attempt count, output, and status. Sequential execution currently avoids uncontrolled concurrency. A transient injected research error is retried once and recorded before continuation.

## Specialist responsibilities

- Orchestrator controls mission state and persistence.
- Planner creates a fixed task dependency plan from the mission context.
- Researcher records only supplied objective context in Demo mode.
- Analyst creates scoped findings and limitations.
- Executor invokes a fixed report-builder operation.
- Security checks risky instruction patterns using a small heuristic.
- Verifier checks required evidence fields and structured outputs.
- Reporter compiles a traceable summary.

These roles differ in deterministic code paths, not in independent model processes. Only research and analysis can use Gemini in Real mode; the rest remain local logic. This is a material MVP limitation.

## Reliability

Task attempts and events persist in SQLite. Current retry is bounded to one retry after a transient simulated failure. Errors are classified and recorded. There is no circuit breaker, jittered exponential backoff, worker queue, restart resume, or safe cancellation. A verifier's checks are structural and do not establish factual correctness.

## Trust boundaries

Gemini key remains server-side. Only fixed built-in operations are available. No filesystem/network/shell tool is exposed. However, the API currently has no auth, uses permissive CORS, and stores objective text and outputs without tenant boundaries. Do not host publicly in this state.
