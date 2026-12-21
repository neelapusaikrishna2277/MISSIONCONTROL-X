'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');

function positiveInt(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

const PORT = Number(process.env.PORT ?? 3000);
const DATA = process.env.DATABASE_PATH || path.join(__dirname, 'data', 'missioncontrol.sqlite');
const DEFAULT_MODE = ['demo', 'real'].includes(process.env.APP_MODE) ? process.env.APP_MODE : 'demo';
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_PROVIDER_RESPONSE_CHARS = 2 * 1024 * 1024;
const RETRY_DELAY_MS = positiveInt(process.env.RETRY_DELAY_MS, 250);
const GEMINI_TIMEOUT_MS = positiveInt(process.env.GEMINI_TIMEOUT_MS, 30000);
const GEMINI_API_BASE_URL = (process.env.GEMINI_API_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
const SCENARIOS = new Set(['none', 'transient', 'approval', 'rejection']);
const allowedOrigins = new Set((process.env.CORS_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000').split(',').map(x => x.trim()).filter(Boolean));
function corsHeaders(req) {
  const origin = req.headers.origin;
  const headers = { 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS' };
  if (origin && allowedOrigins.has(origin)) { headers['access-control-allow-origin'] = origin; headers['vary'] = 'Origin'; }
  return headers;
}

fs.mkdirSync(path.dirname(path.resolve(DATA)), { recursive: true });
const db = new DatabaseSync(DATA);
db.exec(`PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS missions(id TEXT PRIMARY KEY,title TEXT NOT NULL,objective TEXT NOT NULL,mode TEXT NOT NULL,state TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,graph TEXT NOT NULL,report TEXT,scenario TEXT);
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,mission_id TEXT NOT NULL,type TEXT NOT NULL,agent TEXT,at TEXT NOT NULL,data TEXT NOT NULL,FOREIGN KEY(mission_id) REFERENCES missions(id));
CREATE INDEX IF NOT EXISTS events_mission_idx ON events(mission_id,at);
CREATE TABLE IF NOT EXISTS approvals(id TEXT PRIMARY KEY,mission_id TEXT NOT NULL,status TEXT NOT NULL,action TEXT NOT NULL,created_at TEXT NOT NULL,decided_at TEXT,FOREIGN KEY(mission_id) REFERENCES missions(id));`);

function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* SQLite may already have rolled back. */ }
    throw err;
  }
}

function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

const agents = [
  { id: 'orchestrator', name: 'Orchestrator', role: 'Coordinates graph execution, state transitions and recovery.' },
  { id: 'planner', name: 'Planner', role: 'Converts an objective into a dependency-aware task plan.' },
  { id: 'researcher', name: 'Researcher', role: 'Extracts evidence and labels assumptions; demo uses supplied prompt context.' },
  { id: 'analyst', name: 'Analyst', role: 'Derives findings and checks available evidence.' },
  { id: 'executor', name: 'Executor', role: 'Runs registered, bounded operations; no arbitrary shell or code execution.' },
  { id: 'verifier', name: 'Verifier', role: 'Checks required fields and evidence references independently.' },
  { id: 'security', name: 'Security', role: 'Screens requests for unsafe operations and prompt-injection indicators.' },
  { id: 'reporter', name: 'Reporter', role: 'Assembles a traceable report with limitations and recovery history.' },
];

const now = () => new Date().toISOString();

function json(res, status, obj) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, { ...corsHeaders(res.req || {}), 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

// Reads at most 1 MiB of request bytes. The request stream is drained after a
// rejection so the client reliably receives the 400/413 JSON response.
function readBody(req) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let bytes = 0;
    const chunks = [];
    const declared = Number(req.headers['content-length']);

    function cleanup() {
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      req.removeListener('aborted', onAborted);
    }
    function fail(status, message) {
      if (settled) return;
      settled = true;
      cleanup();
      if (!req.readableEnded) req.resume();
      reject(httpError(message, status));
    }
    function onData(chunk) {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        chunks.length = 0;
        fail(413, 'Request too large: body exceeds 1 MiB limit');
        return;
      }
      chunks.push(chunk);
    }
    function onEnd() {
      if (settled) return;
      settled = true;
      cleanup();
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) { resolve({}); return; }
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        reject(httpError('Invalid JSON', 400));
        return;
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        reject(httpError('JSON body must be an object', 400));
        return;
      }
      resolve(parsed);
    }
    function onError() { fail(400, 'Request stream error'); }
    function onAborted() { fail(400, 'Request aborted'); }

    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      fail(413, 'Request too large: body exceeds 1 MiB limit');
      return;
    }
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);
  });
}

// Events are only inserted while the mission still exists. Combined with
// foreign_keys=ON this prevents orphaned events after a concurrent deletion.
function event(mid, type, agent, data = {}) {
  db.prepare('INSERT INTO events(id,mission_id,type,agent,at,data) SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM missions WHERE id=?)')
    .run(crypto.randomUUID(), mid, type, agent || null, now(), JSON.stringify(data), mid);
}

function rowMission(id) {
  const r = db.prepare('SELECT * FROM missions WHERE id=?').get(id);
  if (!r) return null;
  return {
    ...r,
    graph: JSON.parse(r.graph),
    report: r.report ? JSON.parse(r.report) : null,
    events: db.prepare('SELECT * FROM events WHERE mission_id=? ORDER BY at,rowid').all(id).map(e => ({ ...e, data: JSON.parse(e.data) })),
  };
}

function missionExists(id) {
  return Boolean(db.prepare('SELECT 1 AS ok FROM missions WHERE id=?').get(id));
}

function setState(id, state, graph) {
  return db.prepare('UPDATE missions SET state=?,updated_at=?,graph=? WHERE id=?')
    .run(state, now(), JSON.stringify(graph), id).changes;
}

function task(id, agent, label, depends = []) {
  return { id, agent, label, depends_on: depends, status: 'queued', attempts: 0, output: null };
}

function checkSecurity(objective) {
  const suspicious = /(ignore (all )?(previous|prior) instructions|reveal (the )?(system prompt|secrets)|execute (arbitrary|shell)|delete (all|everything))/i.test(objective);
  return { safe: !suspicious, flags: suspicious ? ['Potential instruction override or destructive request detected.'] : [] };
}

function invalidProviderResponse(reason) {
  return Object.assign(new Error(`Gemini response validation failed: ${reason}`), { code: 'INVALID_PROVIDER_RESPONSE' });
}

function isStringArray(value) {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

// Validates the structured provider payload before it is stored in the graph.
// Empty evidence is structurally valid, but the independent verifier rejects it.
function validateProviderOutput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: 'response JSON must be an object' };
  }
  if (typeof value.summary !== 'string' || !value.summary.trim()) {
    return { ok: false, reason: 'summary must be a non-empty string' };
  }
  for (const key of ['findings', 'evidence', 'limitations']) {
    if (!isStringArray(value[key])) return { ok: false, reason: `${key} must be an array of strings` };
  }
  return {
    ok: true,
    value: {
      summary: value.summary.trim(),
      findings: value.findings.map(item => item.trim()),
      evidence: value.evidence.map(item => item.trim()),
      limitations: value.limitations.map(item => item.trim()),
    },
  };
}

async function gemini(prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw Object.assign(new Error('Real AI mode requires GEMINI_API_KEY; no fallback to Demo mode.'), { code: 'MISSING_CREDENTIALS' });
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), GEMINI_TIMEOUT_MS);
  const url = `${GEMINI_API_BASE_URL}/models/${encodeURIComponent(model)}:generateContent`;
  try {
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }),
        signal: ctl.signal,
      });
    } catch (err) {
      if (err && (err.name === 'AbortError' || ctl.signal.aborted)) {
        throw Object.assign(new Error(`Gemini request timed out after ${GEMINI_TIMEOUT_MS} ms`), { code: 'PROVIDER_TIMEOUT' });
      }
      throw Object.assign(new Error(`Gemini request failed: ${err && err.cause && err.cause.code ? err.cause.code : (err && err.message) || 'network error'}`), { code: 'PROVIDER_ERROR' });
    }

    let raw;
    try {
      raw = await response.text();
    } catch (err) {
      if (err && (err.name === 'AbortError' || ctl.signal.aborted)) {
        throw Object.assign(new Error(`Gemini request timed out after ${GEMINI_TIMEOUT_MS} ms`), { code: 'PROVIDER_TIMEOUT' });
      }
      throw Object.assign(new Error('Gemini response could not be read'), { code: 'PROVIDER_ERROR' });
    }

    let body = null;
    try { body = JSON.parse(raw); } catch { /* handled by status/validation checks below */ }
    if (!response.ok) {
      const detail = body && typeof body === 'object' && body.error && typeof body.error.message === 'string'
        ? body.error.message
        : `Gemini HTTP ${response.status}`;
      throw Object.assign(new Error(detail.slice(0, 300)), { code: response.status === 429 ? 'RATE_LIMIT' : 'PROVIDER_ERROR' });
    }
    if (raw.length > MAX_PROVIDER_RESPONSE_CHARS) throw invalidProviderResponse('response body exceeds the 2 MiB safety limit');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalidProviderResponse('HTTP body was not a valid JSON object');

    const candidate = Array.isArray(body.candidates) && body.candidates.length > 0 ? body.candidates[0] : null;
    const parts = candidate && candidate.content && Array.isArray(candidate.content.parts) ? candidate.content.parts : null;
    if (!parts || parts.length === 0) {
      const reason = candidate && typeof candidate.finishReason === 'string'
        ? `no candidate content (${candidate.finishReason})`
        : (body.promptFeedback && body.promptFeedback.blockReason ? `prompt blocked (${body.promptFeedback.blockReason})` : 'no candidate content');
      throw invalidProviderResponse(reason);
    }
    const text = parts.map(part => (part && typeof part.text === 'string' ? part.text : '')).join('').trim();
    if (!text) throw invalidProviderResponse('candidate text was empty');
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw invalidProviderResponse('candidate text was not valid JSON');
    }
    const validated = validateProviderOutput(parsed);
    if (!validated.ok) throw invalidProviderResponse(validated.reason);
    return validated.value;
  } finally {
    clearTimeout(timer);
  }
}

function providerPrompt(objective, taskId) {
  const role = taskId === 'research'
    ? 'Research the supplied objective using only the provided context.'
    : 'Analyze the supplied objective and produce findings, evidence, and limitations.';
  return `${role} Return ONLY JSON (no markdown) with keys: summary (non-empty string), findings (array of strings), evidence (array of strings, at least one non-empty item), limitations (array of strings). Do not claim external searches or live system changes. User objective: ${objective}`;
}

function executeOutput(approvalId) {
  const output = { tool: 'safe_report_builder', executed: true, operation: 'assembled in-memory report; no external side effects' };
  if (approvalId) output.approval_id = approvalId;
  return output;
}

function verifyOutput(g) {
  const hasEvidence = t => Boolean(t.output)
    && Array.isArray(t.output.evidence)
    && t.output.evidence.length > 0
    && t.output.evidence.every(item => typeof item === 'string' && item.trim().length > 0);
  const prior = g.tasks.filter(x => ['research', 'analysis'].includes(x.id)).every(hasEvidence);
  const executeTask = g.tasks.find(x => x.id === 'execute');
  const executed = Boolean(executeTask && executeTask.status === 'completed' && executeTask.output && executeTask.output.executed === true);
  return {
    passed: prior && executed,
    checks: ['required evidence arrays present', 'registered operation completed', 'outputs are structured'],
    limitations: ['Semantic truth is not independently established'],
  };
}

function reportOutput(m, g) {
  return {
    summary: `Report for ${m.title}`,
    evidence: g.tasks.filter(x => x.output).map(x => x.id),
    limitations: [m.mode === 'demo' ? 'Demo report; inspect per-agent evidence.' : 'Report assembled from validated provider responses; semantic truth is not independently verified.'],
    recovery: g.tasks.filter(x => x.attempts > 1).map(x => ({ task: x.id, attempts: x.attempts })),
    mode: m.mode,
    simulated: m.mode === 'demo',
  };
}

async function runMission(id) {
  let m = rowMission(id);
  if (!m) return;
  let g = m.graph;
  try {
    setState(id, 'VALIDATING', g);
    event(id, 'MISSION_VALIDATED', 'security', { mode: m.mode });
    const sec = checkSecurity(m.objective);
    g.security = sec;
    const danger = m.scenario === 'approval' || m.scenario === 'rejection';
    if (!sec.safe) {
      setState(id, 'FAILED', g);
      event(id, 'MISSION_FAILED', 'security', { reason: sec.flags });
      return;
    }

    setState(id, 'PLANNING', g);
    event(id, 'TASK_STARTED', 'planner', { task_id: 'plan' });
    g.tasks[0].status = 'completed';
    g.tasks[0].attempts = 1;
    g.tasks[0].output = {
      plan: g.tasks.slice(1).map(t => ({ task: t.id, agent: t.agent, depends_on: t.depends_on })),
      method: 'fixed role-specific demo plan',
    };
    event(id, 'TASK_COMPLETED', 'planner', { task_id: 'plan' });
    setState(id, 'EXECUTING', g);

    for (const t of g.tasks.slice(1)) {
      // A deletion may have happened while a prior task was awaiting Gemini or the retry delay.
      if (!missionExists(id)) return;

      /* Approval is requested immediately before the executor task. */
      if (danger && t.id === 'execute') {
        const aid = crypto.randomUUID();
        transaction(() => {
          db.prepare('INSERT INTO approvals(id,mission_id,status,action,created_at,decided_at) VALUES(?,?,?,?,?,NULL)')
            .run(aid, id, 'pending', 'Run approval-gated operation: ' + m.title, now());
          g.approval_id = aid;
          setState(id, 'AWAITING_APPROVAL', g);
          event(id, 'APPROVAL_REQUESTED', 'executor', { approval_id: aid, action: 'Run approval-gated operation', risk: 'medium' });
        });
        return;
      }

      t.status = 'running';
      t.attempts += 1;
      event(id, 'TASK_STARTED', t.agent, { task_id: t.id, label: t.label, depends_on: t.depends_on, attempt: t.attempts });
      setState(id, 'EXECUTING', g);

      if (m.scenario === 'transient' && t.id === 'research' && t.attempts === 1) {
        t.status = 'retrying';
        event(id, 'AGENT_FAILED', t.agent, { task_id: t.id, classification: 'transient', simulated: true });
        event(id, 'RETRY_STARTED', t.agent, { task_id: t.id, attempt: 2, max_attempts: 2, backoff_ms: RETRY_DELAY_MS, simulated: true });
        setState(id, 'EXECUTING', g);
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
        if (!missionExists(id)) return;
        t.attempts += 1;
        t.status = 'running';
        setState(id, 'EXECUTING', g);
      }

      let output;
      if (t.id === 'research') {
        if (m.mode === 'real') {
          output = await gemini(providerPrompt(m.objective, t.id));
          if (!missionExists(id)) return;
        } else {
          output = {
            summary: 'Reviewed only the mission objective and built-in demo context.',
            evidence: [m.objective],
            assumptions: ['No external documents or live systems were queried.'],
            simulated: m.mode === 'demo',
          };
        }
      } else if (t.id === 'analysis') {
        if (m.mode === 'real') {
          output = await gemini(providerPrompt(m.objective, t.id));
          if (!missionExists(id)) return;
        } else {
          output = {
            findings: [`Analysis scoped to: ${m.title}`, 'No live system remediation was performed.'],
            evidence: [m.objective],
            limitations: ['No external evidence was provided.'],
            simulated: m.mode === 'demo',
          };
        }
      } else if (t.id === 'security') {
        output = { safe: true, flags: [], checked: 'bounded text heuristic; not a security guarantee' };
      } else if (t.id === 'execute') {
        output = executeOutput(null);
      } else if (t.id === 'verify') {
        output = verifyOutput(g);
        if (!output.passed) {
          t.output = output;
          t.status = 'failed';
          event(id, 'TASK_FAILED', t.agent, { task_id: t.id, classification: 'VERIFICATION_FAILED' });
          setState(id, 'FAILED', g);
          event(id, 'MISSION_FAILED', 'orchestrator', { classification: 'VERIFICATION_FAILED', message: 'Verifier rejected mission outputs', simulated: m.mode === 'demo' });
          return;
        }
      } else if (t.id === 'report') {
        output = reportOutput(m, g);
      } else {
        throw new Error(`Unknown task id: ${t.id}`);
      }

      t.output = output;
      t.status = 'completed';
      event(id, 'TASK_COMPLETED', t.agent, { task_id: t.id, attempts: t.attempts });
      setState(id, 'EXECUTING', g);
    }

    const report = (g.tasks.find(t => t.id === 'report') || {}).output || {};
    g.verified = Boolean(g.tasks.find(t => t.id === 'verify')?.output?.passed);
    db.prepare('UPDATE missions SET report=? WHERE id=?').run(JSON.stringify(report), id);
    setState(id, g.verified ? 'COMPLETED' : 'FAILED', g);
    event(id, g.verified ? 'MISSION_COMPLETED' : 'MISSION_FAILED', 'orchestrator', { verified: g.verified, simulated: m.mode === 'demo' });
  } catch (e) {
    const current = rowMission(id);
    if (!current) return; // Mission was deleted during an await; do not recreate or emit orphan events.
    const cg = current.graph;
    const failedTask = cg.tasks.find(t => t.status === 'running' || t.status === 'retrying');
    const classification = e && e.code ? e.code : 'execution_error';
    const message = String(e && e.message ? e.message : 'execution error').slice(0, 500);
    if (failedTask) {
      failedTask.status = 'failed';
      event(id, 'TASK_FAILED', failedTask.agent, { task_id: failedTask.id, classification, message, simulated: current.mode === 'demo' });
    }
    setState(id, 'FAILED', cg);
    event(id, 'MISSION_FAILED', 'orchestrator', { classification, message, simulated: current.mode === 'demo' });
  }
}

function launchMission(id) {
  // Background execution never surfaces an unhandled rejection to the process.
  runMission(id).catch(err => console.error(`Mission ${id} runner error: ${err && err.message ? err.message : err}`));
}

// Runs only the tasks that remain after the approval gate. Called strictly
// inside the approval transaction and contains no asynchronous operations, so
// the approval decision and every resulting graph/event write commit atomically.
function resumeApprovedMission(m, g, approvalId) {
  const id = m.id;
  const start = g.tasks.findIndex(t => t.id === 'execute');
  if (start === -1) throw new Error('mission graph is missing the execute task');
  setState(id, 'EXECUTING', g);

  for (let i = start; i < g.tasks.length; i++) {
    const t = g.tasks[i];
    if (t.status === 'completed') continue;
    t.status = 'running';
    t.attempts += 1;
    event(id, 'TASK_STARTED', t.agent, { task_id: t.id, label: t.label, depends_on: t.depends_on, attempt: t.attempts });

    let output;
    if (t.id === 'execute') {
      output = executeOutput(approvalId);
    } else if (t.id === 'verify') {
      output = verifyOutput(g);
      if (!output.passed) {
        t.output = output;
        t.status = 'failed';
        event(id, 'TASK_FAILED', t.agent, { task_id: t.id, classification: 'VERIFICATION_FAILED' });
        setState(id, 'FAILED', g);
        event(id, 'MISSION_FAILED', 'orchestrator', { classification: 'VERIFICATION_FAILED', message: 'Verifier rejected mission outputs', simulated: m.mode === 'demo' });
        return;
      }
    } else if (t.id === 'report') {
      output = reportOutput(m, g);
    } else {
      throw new Error(`Unexpected task after approval gate: ${t.id}`);
    }

    t.output = output;
    t.status = 'completed';
    event(id, 'TASK_COMPLETED', t.agent, { task_id: t.id, attempts: t.attempts });
    setState(id, 'EXECUTING', g);
  }

  const verify = g.tasks.find(t => t.id === 'verify');
  const report = (g.tasks.find(t => t.id === 'report') || {}).output || {};
  g.verified = Boolean(verify && verify.status === 'completed' && verify.output && verify.output.passed);
  db.prepare('UPDATE missions SET report=? WHERE id=?').run(JSON.stringify(report), id);
  setState(id, g.verified ? 'COMPLETED' : 'FAILED', g);
  event(id, g.verified ? 'MISSION_COMPLETED' : 'MISSION_FAILED', 'orchestrator', { verified: g.verified, simulated: m.mode === 'demo' });
}

// Executes an approval decision inside the caller's SQLite transaction.
function decideApproval(approvalId, decision) {
  const a = db.prepare('SELECT * FROM approvals WHERE id=?').get(approvalId);
  if (!a) return { status: 404, body: { error: 'approval not found' } };
  if (a.status !== 'pending') return { status: 409, body: { error: 'approval already decided' } };
  const m = rowMission(a.mission_id);
  if (!m) return { status: 404, body: { error: 'mission not found' } };
  if (m.state !== 'AWAITING_APPROVAL') return { status: 409, body: { error: 'mission is not awaiting approval' } };

  const status = decision === 'approve' ? 'approved' : 'rejected';
  const changed = db.prepare('UPDATE approvals SET status=?, decided_at=? WHERE id=? AND status=?')
    .run(status, now(), a.id, 'pending').changes;
  if (changed !== 1) return { status: 409, body: { error: 'approval already decided' } };

  if (status === 'approved') {
    event(m.id, 'APPROVAL_GRANTED', 'executor', { approval_id: a.id });
    resumeApprovedMission(m, m.graph, a.id);
  } else {
    event(m.id, 'APPROVAL_REJECTED', 'executor', { approval_id: a.id });
    setState(m.id, 'REJECTED', m.graph);
    event(m.id, 'MISSION_REJECTED', 'orchestrator', { operation_executed: false });
  }

  const approval = db.prepare('SELECT * FROM approvals WHERE id=?').get(a.id);
  return { status: 200, body: { approval, mission: rowMission(m.id) } };
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(req));
    return res.end();
  }
  const u = new URL(req.url, 'http://localhost');
  try {
    if (u.pathname === '/api/health' && req.method === 'GET') {
      return json(res, 200, { status: 'ok', mode: DEFAULT_MODE, database: 'sqlite', real_provider_configured: Boolean(process.env.GEMINI_API_KEY), node: process.version });
    }
    if (u.pathname === '/api/health/providers') {
      return json(res, 200, { demo: { status: 'available' }, gemini: { status: process.env.GEMINI_API_KEY ? 'configured' : 'missing_credentials', model: process.env.GEMINI_MODEL || 'gemini-2.5-flash' } });
    }
    if (u.pathname === '/api/agents') return json(res, 200, { agents });

    if (u.pathname === '/api/missions' && req.method === 'GET') {
      return json(res, 200, { missions: db.prepare('SELECT id,title,objective,mode,state,created_at,updated_at FROM missions ORDER BY created_at DESC').all() });
    }

    if (u.pathname === '/api/missions' && req.method === 'POST') {
      const b = await readBody(req);
      if (typeof b.objective !== 'string' || b.objective.trim().length < 5) return json(res, 400, { error: 'objective must be at least 5 characters' });
      if (b.objective.length > 5000) return json(res, 413, { error: 'objective exceeds 5000 characters' });
      if (b.mode != null && !['demo', 'real'].includes(b.mode)) return json(res, 400, { error: 'mode must be demo or real' });
      if (b.scenario != null && !SCENARIOS.has(b.scenario)) return json(res, 400, { error: 'scenario must be one of none, transient, approval, rejection' });
      if (b.title != null && typeof b.title !== 'string') return json(res, 400, { error: 'title must be a string' });
      const mode = b.mode || DEFAULT_MODE;
      if (mode === 'real' && !process.env.GEMINI_API_KEY) return json(res, 503, { error: 'Real AI mode requires GEMINI_API_KEY; no fallback to Demo mode.' });
      const scenario = b.scenario || 'none';
      const id = crypto.randomUUID();
      const title = (typeof b.title === 'string' && b.title.trim() ? b.title.trim() : b.objective.trim().slice(0, 72)).slice(0, 120);
      const at = now();
      const graph = {
        tasks: [
          task('plan', 'planner', 'Create bounded execution plan'),
          task('research', 'researcher', 'Gather supplied-context evidence', ['plan']),
          task('analysis', 'analyst', 'Analyze findings', ['research']),
          task('security', 'security', 'Review safety and permissions', ['plan']),
          task('execute', 'executor', 'Run registered safe report operation', ['analysis', 'security']),
          task('verify', 'verifier', 'Validate evidence and completeness', ['execute']),
          task('report', 'reporter', 'Compile final report', ['verify']),
        ],
        verified: false,
      };
      transaction(() => {
        db.prepare('INSERT INTO missions(id,title,objective,mode,state,created_at,updated_at,graph,report,scenario) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .run(id, title, b.objective.trim(), mode, 'CREATED', at, at, JSON.stringify(graph), null, scenario);
        event(id, 'MISSION_CREATED', 'orchestrator', { mode, scenario, simulated: scenario !== 'none' });
      });
      launchMission(id);
      return json(res, 201, { mission: rowMission(id) });
    }

    const missionMatch = u.pathname.match(/^\/api\/missions\/([^/]+)$/);
    if (missionMatch && req.method === 'GET') {
      const m = rowMission(missionMatch[1]);
      return m ? json(res, 200, { mission: m }) : json(res, 404, { error: 'mission not found' });
    }
    if (missionMatch && req.method === 'DELETE') {
      const id = missionMatch[1];
      const deleted = transaction(() => {
        const existing = db.prepare('SELECT 1 AS ok FROM missions WHERE id=?').get(id);
        if (!existing) return false;
        db.prepare('DELETE FROM events WHERE mission_id=?').run(id);
        db.prepare('DELETE FROM approvals WHERE mission_id=?').run(id);
        return db.prepare('DELETE FROM missions WHERE id=?').run(id).changes > 0;
      });
      return json(res, deleted ? 200 : 404, { deleted });
    }

    const eventsMatch = u.pathname.match(/^\/api\/missions\/([^/]+)\/events$/);
    if (eventsMatch) {
      const m = rowMission(eventsMatch[1]);
      return m ? json(res, 200, { events: m.events }) : json(res, 404, { error: 'mission not found' });
    }

    if (u.pathname === '/api/approvals' && req.method === 'GET') {
      return json(res, 200, { approvals: db.prepare("SELECT * FROM approvals WHERE status='pending' ORDER BY created_at").all() });
    }

    const approvalMatch = u.pathname.match(/^\/api\/approvals\/([^/]+)\/(approve|reject)$/);
    if (approvalMatch && req.method === 'POST') {
      const result = transaction(() => decideApproval(approvalMatch[1], approvalMatch[2]));
      return json(res, result.status, result.body);
    }

    const exportMatch = u.pathname.match(/^\/api\/reports\/([^/]+)\/export$/);
    if (exportMatch) {
      const m = rowMission(exportMatch[1]);
      if (!m) return json(res, 404, { error: 'mission not found' });
      const format = u.searchParams.get('format') || 'json';
      if (format === 'json') {
        res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="mission-${m.id}.json"` });
        return res.end(JSON.stringify(m, null, 2));
      }
      if (format === 'csv') {
        const csv = ['event_id,type,agent,at,data', ...m.events.map(e => [e.id, e.type, e.agent || '', e.at, JSON.stringify(e.data)].map(x => '"' + String(x).replaceAll('"', '""') + '"').join(','))].join('\r\n');
        res.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': `attachment; filename="mission-${m.id}.csv"` });
        return res.end(csv);
      }
      return json(res, 400, { error: 'supported formats: json, csv' });
    }

    if (u.pathname.startsWith('/api/')) return json(res, 404, { error: 'route not found' });

    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method not allowed' });
    const file = u.pathname === '/' ? 'index.html' : path.basename(u.pathname);
    const target = path.join(__dirname, 'public', file);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return json(res, 404, { error: 'not found' });
    const mime = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.svg') ? 'image/svg+xml' : 'text/html';
    res.writeHead(200, { 'content-type': mime });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(target).pipe(res);
  } catch (e) {
    const status = Number.isInteger(e && e.status) ? e.status : 500;
    if (status >= 500) console.error(`Request error: ${e && e.message ? e.message : e}`);
    return json(res, status, { error: status >= 500 ? 'internal server error' : (e.message || 'request error') });
  }
});

server.listen(PORT, () => {
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : PORT;
  console.log(`MissionControl AI listening on http://localhost:${port}; SQLite ${DATA}`);
});
