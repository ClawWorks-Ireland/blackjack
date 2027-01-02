'use strict';
// #2822 (REQ-FLOW-13; Delmar, 2026-12-29: "at least not model work"): a paused project's orchestrator sweep runs no
// model unless an incident or security issue is open. On 2026-12-29 at 20:05Z finance-insights, home-automation and
// property-search ran their orchestrator's model into the plan's 5-hour limit. This file runs `gate.js sweep-check`
// against a local GitHub API stub (no network, no gh), with an overlay of its own, as pause-check.test.js does, so it
// runs the same in a rendered project and from the template's root.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const BASE = 'project: P\nrepo: o/r\nautonomy_level: 0\n';
const PAUSED = 'paused: true   # REQ-FLOW-13 (#1949): paused by Delmar until goal set 4 is done (#2822). Resuming is this line set to false\n';
const POLICY = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-pause-policy-'));   // removed below: /tmp in WSL is RAM
fs.mkdirSync(path.join(POLICY, '.agents'));
const overlay = (extra = '') => fs.writeFileSync(path.join(POLICY, '.agents', 'PROJECT.md'), `${BASE}${extra}`);
test.after(() => fs.rmSync(POLICY, { recursive: true, force: true }));

// The last sweep started a minute before each request, so no clock sweep hour (lib.js clockHourPassed) falls between it
// and the run.
const prev = () => { const at = new Date(Date.now() - 60e3).toISOString(); return { id: 500, event: 'schedule', created_at: at, run_started_at: at, path: '.github/workflows/orchestrator.yml' }; };
const PREV = { id: 500 };

/**
 * A GitHub API stub for repo o/r. open: { incident: [...], security: [...] }, the open issues by label (a PR carries
 * `pull_request`); notes: the last sweep job's annotations. Keeps every request as `METHOD path?query`.
 */
function stub({ open = {}, notes = [] } = {}) {
  const reqs = [];
  const server = http.createServer((req, res) => {
    req.on('data', () => {}).on('end', () => {
      reqs.push(`${req.method} ${req.url}`);
      const u = new URL(req.url, 'http://x');
      let body = null;
      if (u.pathname === '/repos/o/r/issues' && u.searchParams.get('state') === 'open') body = open[u.searchParams.get('labels')] || [];
      else if (u.pathname === '/repos/o/r/actions/workflows/orchestrator.yml/runs') body = { workflow_runs: u.searchParams.get('event') === 'schedule' ? [prev()] : [] };
      else if (u.pathname === `/repos/o/r/actions/runs/${PREV.id}/jobs`) body = { jobs: [{ id: 77, name: 'sweep', conclusion: 'success' }] };
      else if (u.pathname === '/repos/o/r/check-runs/77/annotations') body = notes;
      else if (u.pathname === '/repos/o/r/issues') body = [];
      else if (u.pathname === '/repos/o/r/actions/runs') body = { workflow_runs: [] };
      res.writeHead(body === null ? 404 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body === null ? { message: 'not stubbed' } : body));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, reqs, port: server.address().port })));
}

/** Runs `gate.js sweep-check` with the overlay in POLICY; resolves to { code, run, kind }. */
function sweep(port, { ev = 'schedule', force = '', digest = 'false' } = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'gate.js'), 'sweep-check', '--digest', digest], {
      env: { PATH: process.env.PATH, GITHUB_API_URL: `http://127.0.0.1:${port}`, GITHUB_TOKEN: 'x', GITHUB_REPOSITORY: 'o/r', GATE_POLICY_DIR: POLICY, EV: ev, FORCE: force, GITHUB_RUN_ID: '900' },
    });
    let out = '';
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.resume();
    p.on('close', (code) => {
      const get = (k) => (new RegExp(`^${k}=(.*)$`, 'm').exec(out) || [])[1];
      resolve({ code, run: get('run'), kind: get('kind') });
    });
  });
}

test('#2822: a paused project\'s sweep runs no model, whatever started it: the schedule, an event, the digest or a forced dispatch', async () => {
  overlay(PAUSED);
  const s = await stub();
  try {
    for (const o of [{}, { ev: 'issue_comment' }, { ev: 'issues' }, { ev: 'workflow_dispatch', force: 'true' }, { digest: 'true' }]) {
      assert.deepEqual(await sweep(s.port, o), { code: 0, run: 'false', kind: 'paused' }, JSON.stringify(o));
    }
    assert.ok(s.reqs.every((r) => r.startsWith('GET ')), 'reads only');
    overlay('paused: yes\n');
    assert.deepEqual(await sweep(s.port, { ev: 'issue_comment' }), { code: 0, run: 'false', kind: 'paused' }, 'a line the reader cannot read holds');
  } finally { s.server.close(); }
});

test('#2822: an open incident or security issue lets the model run; a PR that carries the label does not', async () => {
  overlay(PAUSED);
  for (const [open, want] of [
    [{ incident: [{ number: 5 }] }, 'true'],
    [{ security: [{ number: 6 }] }, 'true'],
    [{ security: [{ number: 7, pull_request: { url: 'x' } }] }, 'false'],
  ]) {
    const s = await stub({ open });
    try { assert.equal((await sweep(s.port, { ev: 'issue_comment' })).run, want, JSON.stringify(open)); } finally { s.server.close(); }
  }
});

test('#2822: the first sweep after a held one runs the model, so what changed during the pause is not left for the clock sweep', async () => {
  overlay('paused: false   # resumed\n');
  let s = await stub({ notes: [{ title: 'sweep-check', message: 'paused' }] });
  try { assert.deepEqual(await sweep(s.port), { code: 0, run: 'true', kind: 'unfinished' }); } finally { s.server.close(); }
  // A last sweep that ran as always is judged as always: nothing changed, so no model.
  s = await stub({ notes: [{ title: 'sweep-check', message: 'idle' }] });
  try { assert.equal((await sweep(s.port)).run, 'false'); } finally { s.server.close(); }
});

test('#2822: orchestrator.yml lets sweep-check read the last sweep\'s notices (checks: read) and lists the `paused` notice', () => {
  const wf = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'orchestrator.yml'), 'utf8');
  assert.match(wf, /^ {2}checks: read\b/m);
  assert.match(wf, /case "\$KIND" in [^)]*\|paused\)/);
});
