'use strict';
// #2204 (left out of #1949; REQ-FLOW-13; Delmar, 2026-12-14: "stop them properly"): a paused project plans no new
// work. #1949 built the switch (`paused: true` in the overlay) and implement.yml's gate, so only new slices were held:
// the spec writer and the planner still ran, and their specs and plans still reached Delmar as asks. spec-plan.yml's
// route now asks `gate.js pause-check --issue N --plan new|replan` (lib.js planPauseDecision) before it starts
// either, and the hourly default-plan sweep asks the same decision before it claims a default.
//
// This file tests the decision, the command and the sweep against a local GitHub API stub (no network, no gh) with an
// overlay of its own, and the route's own shell lines as spec-plan.yml has them, run by bash. So it runs the same in
// a rendered project and from the template's root. The sweep's first case replays spec-check.test.js's artefact
// (finance-insights #9: a defaulted approval whose `spec-approved` is already on the issue) in a paused project.
//
// The last tests are this spec's own review, rev-1. A label added while the project is paused has used up its event,
// so with the line back at `false` nothing started its run but the orchestrator, a model, remembering to dispatch
// it. `gate.js held-plan-sweep` (lib.js heldPlanDecision) starts it by code. The review's case is replayed first:
// the project is paused, Delmar adds `spec-approved` to a specced feature, and the line is then set to `false`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const G = require('./lib.js');

const BASE = 'project: P\nrepo: o/r\nautonomy_level: 0\nask_default_hours: 48\nask_default_scope: all\n';
const d = (o) => { const r = G.planPauseDecision(o); return `${r.start} ${r.reason}`; };

test('#2204: a paused project plans no new work; a re-plan, incidents and security go on', () => {
  assert.deepEqual(G.PLAN_KINDS, ['new', 'replan']);
  // Not paused: everything is planned, whatever else is true.
  assert.equal(d({ setting: 'false', kind: 'new' }), 'true not-paused');
  assert.equal(d({ setting: 'false', kind: 'replan' }), 'true not-paused');
  assert.equal(d({ setting: 'false' }), 'true not-paused');
  // Paused: a spec or a plan for new work is held.
  assert.equal(d({ setting: 'true', kind: 'new' }), 'false paused', 'before the issue is read');
  assert.equal(d({ setting: 'true', kind: 'new', labels: ['enhancement', 'needs-spec'] }), 'false paused');
  assert.equal(d({ setting: 'true', kind: 'new', labels: [{ name: 'enhancement' }, { name: 'spec-approved' }] }), 'false paused', 'the label objects of the API');
  assert.equal(d({ setting: 'true', kind: 'new', labels: ['bug'], parentLabels: ['enhancement'] }), 'false paused');
  // Only a re-plan is in flight: the state of the issue never makes new planning so.
  assert.equal(d({ setting: 'true', kind: 'new', labels: ['status:in-progress'] }), 'false paused');
  assert.equal(d({ setting: 'true', kind: 'new', labels: ['needs-replan'] }), 'false paused', 'the route says what the run is, not a label left on the issue');
  assert.equal(d({ setting: 'true', kind: 'replan' }), 'true in-flight', 'with nothing read');
  assert.equal(d({ setting: 'true', kind: 'replan', labels: ['slice', 'status:planned', 'needs-replan'] }), 'true in-flight');
  // Exempt: an incident or a security finding, by its own label or the label of its `Part of #n` parent.
  assert.equal(d({ setting: 'true', kind: 'new', labels: ['incident', 'needs-spec'] }), 'true exempt');
  assert.equal(d({ setting: 'true', kind: 'new', labels: [{ name: 'security' }] }), 'true exempt');
  assert.equal(d({ setting: 'true', kind: 'new', labels: ['bug'], parentLabels: [{ name: 'incident' }] }), 'true exempt');
  assert.equal(d({ setting: 'true', kind: 'new', labels: ['incident-followup', 'security-review'] }), 'false paused', 'only the exact labels');
  // A kind that is not one of PLAN_KINDS is never in flight.
  for (const kind of [undefined, null, true, '', 'Replan', 'replan ', 'plan', 'spec']) {
    assert.equal(d({ setting: 'true', kind, labels: ['enhancement'] }), 'false paused', String(JSON.stringify(kind)));
  }
  // A pause line that cannot be read holds too, under its own reason. It stops neither a re-plan nor exempt work.
  assert.equal(d({ setting: 'invalid', kind: 'new', labels: ['enhancement'] }), 'false pause-line-invalid');
  assert.equal(d({ setting: undefined, kind: 'new' }), 'false pause-line-invalid', 'anything but an exact false holds');
  assert.equal(d(), 'false pause-line-invalid', 'no input at all holds');
  assert.equal(d({ setting: 'invalid', kind: 'replan' }), 'true in-flight');
  assert.equal(d({ setting: 'invalid', kind: 'new', labels: ['security'] }), 'true exempt');
  for (const o of [{ setting: 'false' }, { setting: 'true', kind: 'new' }, { setting: 'true', kind: 'replan' }, { setting: 'invalid' }, { setting: 'true', labels: ['incident'] }]) {
    assert.ok(G.PAUSE_REASONS.includes(G.planPauseDecision(o).reason));
  }
});

const POLICY = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-pause-policy-'));   // removed below: /tmp in WSL is RAM
fs.mkdirSync(path.join(POLICY, '.agents'));
const overlay = (extra = '') => fs.writeFileSync(path.join(POLICY, '.agents', 'PROJECT.md'), `${BASE}${extra}`);
test.after(() => fs.rmSync(POLICY, { recursive: true, force: true }));

const L = (...names) => names.map((name) => ({ name }));
const c = (id, login, body) => ({ id, user: { login }, body });

/**
 * A GitHub API stub for repo o/r. issues: by number, an issue or the HTTP status to answer its read with (anything
 * else is a 404); the list by label gives the issues that carry it. comments: by issue number. events: by issue
 * number, the issue's events as the API lists them. failDispatch: how many workflow dispatches to refuse first. It
 * keeps every request as `METHOD path`, every comment posted (as github-actions[bot]) and every workflow dispatch.
 */
function stub({ issues = {}, comments = {}, events = {}, failDispatch = 0 } = {}) {
  const st = { reqs: [], posted: [], dispatches: [], comments: {}, nextId: 100, failDispatch };
  for (const [n, list] of Object.entries(comments)) st.comments[n] = list.slice();
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (x) => { body += x; }).on('end', () => {
      const u = new URL(req.url, 'http://x');
      const p = u.pathname.replace(/^\/repos\/o\/r/, '');
      st.reqs.push(`${req.method} ${p}`);
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
      const page = (rows) => send(200, (u.searchParams.get('page') || '1') === '1' ? rows : []);
      let m;
      if (req.method === 'GET' && p === '/issues') {
        const label = u.searchParams.get('labels');
        return page(Object.values(issues).filter((it) => typeof it === 'object' && it.labels.some((l) => l.name === label)));
      }
      if (req.method === 'GET' && (m = /^\/issues\/(\d+)$/.exec(p))) {
        const it = Object.prototype.hasOwnProperty.call(issues, m[1]) ? issues[m[1]] : 404;
        return typeof it === 'number' ? send(it, { message: 'not stubbed' }) : send(200, it);
      }
      if (req.method === 'GET' && (m = /^\/issues\/(\d+)\/events$/.exec(p))) return page(events[m[1]] || []);
      if ((m = /^\/issues\/(\d+)\/comments$/.exec(p)) && (req.method === 'GET' || req.method === 'POST')) {
        st.comments[m[1]] = st.comments[m[1]] || [];
        if (req.method === 'GET') return page(st.comments[m[1]]);
        const x = { id: st.nextId++, user: { login: 'github-actions[bot]' }, body: JSON.parse(body).body, created_at: new Date().toISOString() };
        st.comments[m[1]].push(x);
        st.posted.push(x);
        return send(201, x);
      }
      if (req.method === 'DELETE' && (m = /^\/issues\/comments\/(\d+)$/.exec(p))) {
        for (const k of Object.keys(st.comments)) st.comments[k] = st.comments[k].filter((x) => x.id !== Number(m[1]));
        return send(204);
      }
      if (req.method === 'POST' && (m = /^\/actions\/workflows\/(.+)\/dispatches$/.exec(p))) {
        if (st.failDispatch > 0) { st.failDispatch--; return send(422, { message: 'dispatch refused' }); }
        st.dispatches.push({ workflow: m[1], inputs: JSON.parse(body).inputs });
        return send(204);
      }
      return send(404, { message: `not stubbed: ${req.method} ${p}` });
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => { st.server = server; st.port = server.address().port; resolve(st); }));
}

/** Runs gate.js with the overlay in POLICY; resolves to { code, out }, out being its stdout. */
function gate(st, ...args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'gate.js'), ...args], {
      env: { PATH: process.env.PATH, GITHUB_API_URL: `http://127.0.0.1:${st.port}`, GITHUB_TOKEN: 'x', GITHUB_REPOSITORY: 'o/r', GATE_POLICY_DIR: POLICY },
    });
    let out = '';
    p.stdout.on('data', (x) => { out += x; });
    p.stderr.resume();
    p.on('close', (code) => resolve({ code, out: out.trim() }));
  });
}

const ISSUES = {
  3: { number: 3, body: 'The feature.', labels: L('enhancement', 'needs-spec') },
  4: { number: 4, body: 'main-guard reverted a commit.', labels: L('incident', 'needs-spec') },
  5: { number: 5, body: 'Part of #4\nThe follow-up fix.', labels: L('bug', 'needs-spec') },
  6: { number: 6, body: 'A finding.', labels: L('security', 'needs-spec') },
  7: { number: 7, body: 'Part of #99\nIts parent is not there.', labels: L('enhancement', 'needs-spec') },
  8: 403,
  10: { number: 10, body: 'Part of #11\nIts parent cannot be read.', labels: L('enhancement', 'needs-spec') },
  11: 403,
  12: { number: 12, body: 'Part of #3\nFiles: `engine/a.js`', labels: L('slice', 'status:planned', 'needs-replan') },
};
const NEW_SLICE = 'attempt=1 pr= handoff_run= retry=0 pauses=0';

test('#2204: gate.js pause-check --plan holds a spec or plan run for new work in a paused project, and writes nothing', async () => {
  overlay('paused: true   # Delmar, 2026-12-16\n');
  const st = await stub({ issues: ISSUES });
  try {
    const plan = (n, kind) => gate(st, 'pause-check', '--issue', String(n), '--plan', kind);
    assert.deepEqual(await plan(3, 'new'), { code: 0, out: 'start=false reason=paused' });
    assert.deepEqual(st.reqs, ['GET /issues/3'], 'the issue only: it names no parent');
    assert.deepEqual(await plan(4, 'new'), { code: 0, out: 'start=true reason=exempt' }, 'an incident is specced and planned');
    assert.deepEqual(await plan(6, 'new'), { code: 0, out: 'start=true reason=exempt' }, 'a security finding');
    assert.deepEqual(await plan(5, 'new'), { code: 0, out: 'start=true reason=exempt' }, 'work that is part of an incident');
    assert.deepEqual(st.reqs.slice(-2), ['GET /issues/5', 'GET /issues/4'], 'the issue, then its parent');
    assert.deepEqual(await plan(7, 'new'), { code: 0, out: 'start=false reason=paused' }, 'a parent that is not there exempts nothing');
    // A re-plan of work in flight goes on, answered with no API call.
    const before = st.reqs.length;
    assert.deepEqual(await plan(12, 'replan'), { code: 0, out: 'start=true reason=in-flight' });
    assert.deepEqual(await plan(3, 'replan'), { code: 0, out: 'start=true reason=in-flight' });
    assert.equal(st.reqs.length, before);
    // A read that fails is never an answer: the command fails, so the route job fails and nothing starts.
    for (const n of [8, 10]) {
      const r = await plan(n, 'new');
      assert.notEqual(r.code, 0, `#${n}`);
      assert.equal(r.out, '', `#${n}`);
    }
    // A kind the command does not know is a bad argument, never an answer.
    for (const bad of [['--plan'], ['--plan', 'spec'], ['--plan', 'Replan'], ['--plan', '']]) {
      const r = await gate(st, 'pause-check', '--issue', '3', ...bad);
      assert.notEqual(r.code, 0, JSON.stringify(bad));
      assert.equal(r.out, '', JSON.stringify(bad));
    }
    assert.notEqual((await gate(st, 'pause-check', '--issue', 'abc', '--plan', 'new')).code, 0);
    // Without --plan it is the slice question, as before: a Planned slice is held even with needs-replan on it.
    assert.deepEqual(await gate(st, 'pause-check', '--issue', '12', '--run', NEW_SLICE), { code: 0, out: 'start=false reason=paused' });
    assert.ok(st.reqs.every((q) => q.startsWith('GET ')) && st.posted.length === 0 && st.dispatches.length === 0, 'the check never writes');
  } finally { st.server.close(); }
});

test('#2204: a project that is not paused plans everything with no API call, and a pause line nobody can read holds new work', async () => {
  const st = await stub({ issues: ISSUES });
  try {
    // Resuming is the line set to false (or taken out), and nothing else.
    for (const extra of ['', 'paused: false\n', 'paused: false   # resumed 2026-12-21\n']) {
      overlay(extra);
      for (const kind of G.PLAN_KINDS) {
        assert.deepEqual(await gate(st, 'pause-check', '--issue', '3', '--plan', kind), { code: 0, out: 'start=true reason=not-paused' }, JSON.stringify([extra, kind]));
      }
    }
    assert.deepEqual(st.reqs, []);
    // render.js refuses to render such a line, so this is the backstop: new planning is held, the rest goes on.
    overlay('paused: yes\n');
    assert.deepEqual(await gate(st, 'pause-check', '--issue', '3', '--plan', 'new'), { code: 0, out: 'start=false reason=pause-line-invalid' });
    assert.deepEqual(await gate(st, 'pause-check', '--issue', '12', '--plan', 'replan'), { code: 0, out: 'start=true reason=in-flight' });
    assert.deepEqual(await gate(st, 'pause-check', '--issue', '4', '--plan', 'new'), { code: 0, out: 'start=true reason=exempt' });
  } finally { st.server.close(); }
});

// spec-check.test.js's artefact (#1439, finance-insights #9): the spec, the orchestrator's ask that recommends
// approval, and the console's default for that ask. `spec-approved` is already on the issue, so only the hourly
// sweep starts its planner.
const OWNER = G.OWNER;
const SPEC = c(1, 'clawworks-spec-writer[bot]', '## Spec\nTIER: 2\nThe import.');
const ASK = c(2, 'clawworks-orchestrator[bot]', `NEXT: @${OWNER}, approve the spec? (A, recommended) yes\nDEFAULT-CHOICE: approve-spec`);
const DFLT = c(3, 'clawworks-console[bot]', '<!-- ask-default:2 choice:approve-spec -->\n**No answer** within 48 h.\n\n_(Posted by the console: ask default.)_');
const claims = (st, n) => (st.comments[n] || []).filter((x) => x.user.login === 'github-actions[bot]' && x.body.startsWith('<!-- default-plan:2 -->'));
const PLANNED = [{ workflow: 'spec-plan.yml', inputs: { issue: '9', role: 'plan' } }];

test('#2204 replay of finance-insights #9 in a paused project: the default-plan sweep starts no planner and claims nothing, and plans it once after the resume', async () => {
  const st = await stub({ issues: { 9: { number: 9, body: 'Import the statements.', labels: L('enhancement', 'spec-approved') } }, comments: { 9: [SPEC, ASK, DFLT] } });
  try {
    overlay('paused: true\n');
    let r = await gate(st, 'default-plan-sweep');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^#9: .*held: the project is paused \(paused, REQ-FLOW-13\)$/m);
    assert.deepEqual(st.dispatches, [], 'no planner run');
    assert.equal(st.posted.length, 0, 'and no claim: a claimed default would never plan again');
    assert.ok(st.reqs.every((q) => q.startsWith('GET ')), 'reads only');
    // A pause line nobody can read holds it too.
    overlay('paused: yes\n');
    r = await gate(st, 'default-plan-sweep');
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(st.dispatches, []);
    assert.equal(st.posted.length, 0);
    // Resuming is the line set to false: the next hourly sweep plans it, once, as #1439 has it.
    overlay('paused: false\n');
    r = await gate(st, 'default-plan-sweep');
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(st.dispatches, PLANNED);
    assert.equal(claims(st, 9).length, 1);
    assert.equal((await gate(st, 'default-plan-sweep')).code, 0);
    assert.equal(st.dispatches.length, 1, 'exactly one planner run per default');
  } finally { st.server.close(); }
});

test('#2204: while paused the sweep still plans a defaulted approval that is part of an incident, and a parent it cannot read fails the sweep with nothing claimed', async () => {
  overlay('paused: true\n');
  const part = { number: 9, body: 'Part of #4\nThe follow-up fix.', labels: L('bug', 'spec-approved') };
  let st = await stub({ issues: { 4: { number: 4, body: 'main-guard reverted a commit.', labels: L('incident') }, 9: part }, comments: { 9: [SPEC, ASK, DFLT] } });
  try {
    const r = await gate(st, 'default-plan-sweep');
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(st.dispatches, PLANNED);
    assert.equal(claims(st, 9).length, 1);
  } finally { st.server.close(); }
  st = await stub({ issues: { 4: 403, 9: part }, comments: { 9: [SPEC, ASK, DFLT] } });
  try {
    const r = await gate(st, 'default-plan-sweep');
    assert.notEqual(r.code, 0, 'a failed read is never an answer');
    assert.deepEqual(st.dispatches, []);
    assert.equal(st.posted.length, 0);
  } finally { st.server.close(); }
});

test('#2204: the route of spec-plan.yml asks the planning hold before it reads or writes anything else, and a held request starts no job', () => {
  const wf = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'spec-plan.yml'), 'utf8');
  const route = wf.slice(wf.indexOf('\n  route:\n'), wf.indexOf('\n  agent:\n'));
  const at = (s) => { const i = route.indexOf(s); assert.ok(i > 0, `the route job has: ${s}`); return i; };
  at('\n          IN_REPLAN: ${{ inputs.replan }}\n');
  const ask = at('PLAN_PAUSE=$(node scripts/gates/gate.js pause-check --issue "$ISSUE" --plan "$KIND")');
  // After the inputs are validated (they reach this shell), and before anything that reads, claims or routes.
  assert.ok(at('echo "bad role"') < ask);
  for (const later of ['gate.js level', 'case "$LABEL" in', 'spec-check --issue "$ISSUE" --default-only --claim', 'echo "role=$ROLE" >> "$GITHUB_OUTPUT"']) {
    assert.ok(ask < at(later), later);
  }
  // The agent job, which runs the spec writer or the planner, starts only with a role.
  assert.ok(wf.includes("\n  agent:\n    needs: route\n    if: needs.route.outputs.role != ''\n"), 'the agent job needs a role');

  // The route's own lines, run by bash. First the kind: which label or dispatch is a re-plan of work in flight.
  const lines = route.split('\n').map((l) => l.trim());
  const k = lines.indexOf('KIND=new');
  const askLine = lines.findIndex((l) => l.startsWith('PLAN_PAUSE=$('));
  assert.ok(k > 0 && lines[k + 1].startsWith('if [ "$LABEL" = needs-replan ]') && lines[k + 1].endsWith('then KIND=replan; fi') && k + 2 === askLine, 'the kind is set by two lines, right before the ask');
  const kind = (LABEL, ROLE, IN_REPLAN) => execFileSync('bash', ['-c', `${lines[k]}\n${lines[k + 1]}\nprintf %s "$KIND"`], { env: { PATH: process.env.PATH, LABEL, ROLE, IN_REPLAN }, encoding: 'utf8' });
  for (const [LABEL, ROLE, IN_REPLAN, want] of [
    ['needs-spec', '', '', 'new'], ['spec-approved', '', '', 'new'], ['needs-replan', '', '', 'replan'],
    ['', 'spec', 'false', 'new'], ['', 'plan', 'false', 'new'], ['', 'plan', 'true', 'replan'],
    ['', 'spec', 'true', 'new'], ['', 'plan', '', 'new'], ['', 'plan', 'TRUE', 'new'], ['', '', 'true', 'new'],
  ]) assert.equal(kind(LABEL, ROLE, IN_REPLAN), want, JSON.stringify([LABEL, ROLE, IN_REPLAN]));

  // Then the hold: every answer but `start=true <reason>` ends the step with an empty role and nothing else done.
  const h = askLine + 2;
  assert.equal(lines[askLine + 1], 'echo "$PLAN_PAUSE"');
  assert.ok(lines[h].startsWith('if [[ "$PLAN_PAUSE" != "start=true "* ]]; then ') && lines[h].endsWith('; exit 0; fi'), lines[h]);
  assert.equal(lines[h + 1], 'LEVEL=$(node scripts/gates/gate.js level)', 'the hold comes right before the first read');
  const OUT = path.join(POLICY, 'github-output');
  const held = (answer) => {
    fs.writeFileSync(OUT, '');
    const stdout = execFileSync('bash', ['-c', `${lines[h]}\necho went-on`], { env: { PATH: process.env.PATH, PLAN_PAUSE: answer, ISSUE: '7', GITHUB_OUTPUT: OUT }, encoding: 'utf8' });
    return { wentOn: /^went-on$/m.test(stdout), output: fs.readFileSync(OUT, 'utf8') };
  };
  for (const answer of ['start=true reason=not-paused', 'start=true reason=in-flight', 'start=true reason=exempt']) {
    assert.deepEqual(held(answer), { wentOn: true, output: '' }, answer);
  }
  for (const answer of ['start=false reason=paused', 'start=false reason=pause-line-invalid', '', 'start=true', 'start=truthy reason=x']) {
    assert.deepEqual(held(answer), { wentOn: false, output: 'role=\nissue=7\n' }, JSON.stringify(answer));
  }
});

// ---- The requests a pause held, started again by code (this spec's own review, rev-1): lib.js heldPlanDecision and
//      gate.js held-plan-sweep. The decision is tested on a fixed clock, the command on the real one.
const HOUR = 3600e3;
const NOW = Date.parse('2026-12-21T12:00:00Z');
const hoursAgo = (h, from = NOW) => new Date(from - h * HOUR).toISOString();
const labeled = (id, label, login, h, from = NOW) => ({ id, event: 'labeled', label: { name: label }, actor: { login }, created_at: hoursAgo(h, from) });
const said = (login, h, body = 'x') => ({ login, body, at: hoursAgo(h) });
const A0 = 'clawworks-orchestrator[bot]';
const A1 = 'clawworks-spec-writer[bot]';
const A2 = 'clawworks-planner[bot]';
const hd = (o) => { const r = G.heldPlanDecision({ now: NOW, ...o }); return r.start ? `start ${r.role} ${r.event.id}` : 'no'; };

test('#2204: a request nobody answered is started by code: the newest needs-spec, or Delmar\'s own spec-approved, two hours old, once per label event', () => {
  assert.deepEqual(G.HELD_PLAN_ROLES, { 'needs-spec': 'spec', 'spec-approved': 'plan' });
  assert.equal(G.HELD_PLAN_MIN_HOURS, 2);
  assert.equal(G.HELD_PLAN_MARKER(73), '<!-- held-plan:73 -->');
  const both = ['enhancement', 'needs-spec', 'spec-approved'];
  const asked = [labeled(72, 'needs-spec', A0, 50), labeled(73, 'spec-approved', OWNER, 30)];
  const spec = said(A1, 45, '## Spec\nTIER: 1\nThe feature.');
  const one = [labeled(71, 'needs-spec', A0, 30)];
  // The review's case first: Delmar added `spec-approved` to a specced feature while the project was paused.
  assert.equal(hd({ labels: both, events: asked, comments: [spec] }), 'start plan 73');
  const r = G.heldPlanDecision({ labels: L(...both), events: asked, comments: [spec], now: new Date(NOW) });
  assert.deepEqual({ start: r.start, role: r.role, id: r.event.id, label: r.event.label, actor: r.event.actor }, { start: true, role: 'plan', id: 73, label: 'spec-approved', actor: OWNER });
  assert.match(r.why, /^`spec-approved` was added at 2026-12-20T06:00:00\.000Z and neither the spec writer nor the planner has answered it$/);
  // A `needs-spec`, whoever added it: spec-plan's route takes that label from anyone.
  assert.equal(hd({ labels: ['enhancement', 'needs-spec'], events: one }), 'start spec 71');
  assert.equal(hd({ labels: ['needs-spec'], events: [labeled(71, 'needs-spec', 'someone-else', 30)] }), 'start spec 71');
  // Only Delmar's own approval: a dispatch skips the route's sender, level and TIER checks.
  for (const login of [A0, 'clawworks-console[bot]', 'someone-else', '']) {
    assert.equal(hd({ labels: both, events: [asked[0], labeled(74, 'spec-approved', login, 30)], comments: [spec] }), 'no', login);
  }
  assert.equal(hd({ labels: both, events: [asked[0], { ...asked[1], actor: null }], comments: [spec] }), 'no', 'no actor');
  assert.equal(G.heldPlanDecision({ labels: both, events: [asked[0], labeled(74, 'spec-approved', 'delmar', 30)], comments: [spec], now: NOW }, 'delmar').start, true, 'the owner is a parameter');
  // The newest request decides. A re-plan asked for last is never the sweep's: a re-plan is never held.
  assert.equal(hd({ labels: [...both, 'needs-replan'], events: [...asked, labeled(75, 'needs-replan', A0, 10)], comments: [spec] }), 'no');
  assert.equal(hd({ labels: [...both, 'needs-replan'], events: [labeled(75, 'needs-replan', A0, 40), ...asked], comments: [spec] }), 'start plan 73');
  assert.equal(hd({ labels: both, events: [...asked, labeled(75, 'needs-replan', A0, 10)], comments: [spec] }), 'start plan 73', 'a label no longer on the issue asks for nothing');
  assert.equal(hd({ labels: ['needs-spec'], events: [one[0], { ...one[0], id: 76, event: 'unlabeled', created_at: hoursAgo(20) }, labeled(77, 'needs-spec', A0, 3)] }), 'start spec 77', 'taken off and added again: the last add');
  // Answered: a comment by the spec writer or the planner since the label. Anyone else's is no answer: the
  // orchestrator's own hand-off on a held issue must not hide the request.
  const ns = { labels: ['needs-spec'], events: one };
  assert.equal(hd({ ...ns, comments: [said(A1, 29)] }), 'no');
  assert.equal(hd({ ...ns, comments: [said(A2, 1)] }), 'no');
  assert.equal(hd({ ...ns, comments: [said(A1, 31)] }), 'start spec 71', 'before the label');
  for (const login of [A0, 'clawworks-console[bot]', G.GATE_BOT, OWNER, 'someone-else']) {
    assert.equal(hd({ ...ns, comments: [said(login, 1, 'ROLE: Orchestrator (A0)   ITEM: #3   RESULT: done\nWHAT CHANGED: the project is paused.')] }), 'start spec 71', login);
  }
  assert.equal(hd({ ...ns, comments: [{ login: A1, body: 'x' }] }), 'no', 'a comment with no readable time counts as an answer');
  // Once per label event: the gate bot's claim, and only the gate bot's, for this very event.
  assert.equal(hd({ ...ns, comments: [said(G.GATE_BOT, 1, `${G.HELD_PLAN_MARKER(71)}\nROLE: Orchestrator (A0)`)] }), 'no');
  assert.equal(hd({ ...ns, comments: [said(G.GATE_BOT, 1, G.HELD_PLAN_MARKER(711))] }), 'start spec 71', 'another event');
  assert.equal(hd({ ...ns, comments: [said('someone-else', 1, G.HELD_PLAN_MARKER(71))] }), 'start spec 71', 'a look-alike counts for nothing');
  assert.equal(hd({ labels: ['needs-spec'], events: [labeled(77, 'needs-spec', A0, 3)], comments: [said(G.GATE_BOT, 20, G.HELD_PLAN_MARKER(71))] }), 'start spec 77', 'a new label event is a new request');
  // A planner started for an ask default since the approval is not started a second time.
  assert.equal(hd({ labels: both, events: asked, comments: [spec, said(G.GATE_BOT, 1, '<!-- default-plan:2 -->\nROLE: Orchestrator (A0)')] }), 'no');
  assert.equal(hd({ labels: both, events: asked, comments: [spec, said(G.GATE_BOT, 40, '<!-- default-plan:2 -->')] }), 'start plan 73', 'a default claimed before the approval');
  // Not before the label's own run has had its time.
  for (const [h, want] of [[0, 'no'], [1, 'no'], [1.99, 'no'], [2, 'start spec 71'], [200, 'start spec 71']]) {
    assert.equal(hd({ labels: ['needs-spec'], events: [labeled(71, 'needs-spec', A0, h)] }), want, `${h} h`);
  }
  assert.equal(hd({ ...ns, now: 'soon' }), 'no', 'a clock that cannot be read starts nothing');
  // The labels alone settle it: no request, one that waits for Delmar, or work whose plan exists.
  assert.equal(G.heldPlanLabels(['needs-spec']), '');
  assert.equal(G.heldPlanLabels(L('enhancement', 'spec-approved')), '');
  for (const labels of [[], ['enhancement'], ['needs-replan'], ['needs-spec', 'needs-human'], ['spec-approved', 'status:awaiting-human'],
    ...G.HELD_PLAN_PAST_LABELS.map((l) => ['needs-spec', 'spec-approved', l])]) {
    assert.notEqual(G.heldPlanLabels(labels), '', JSON.stringify(labels));
    assert.equal(hd({ labels, events: [...asked, one[0]], comments: [spec] }), 'no', JSON.stringify(labels));
  }
  assert.ok(G.HELD_PLAN_PAST_LABELS.includes('status:planned') && G.HELD_PLAN_ASK_LABELS.includes('needs-human'));
  // What can't be read starts nothing.
  assert.equal(hd({ labels: ['needs-spec'], events: [] }), 'no', 'no label event');
  assert.equal(hd({ labels: ['needs-spec'] }), 'no');
  assert.equal(hd({ labels: ['needs-spec'], events: [{ ...one[0], created_at: '' }] }), 'no', 'a label event with no readable time');
  for (const id of [undefined, null, '71', 0, -1, 7.5]) assert.equal(hd({ labels: ['needs-spec'], events: [{ ...one[0], id }] }), 'no', String(JSON.stringify(id)));
  assert.equal(hd({ labels: ['needs-spec'], events: [null, 'x', { event: 'labeled' }, ...one] }), 'start spec 71', 'rows that are no label event are passed over');
  assert.equal(hd(), 'no');
  assert.equal(G.heldPlanDecision().start, false);
  assert.deepEqual(Object.keys(G.heldPlanDecision()).sort(), ['event', 'role', 'start', 'why']);
});

// The command, against the stub, on the real clock (the sweep reads it): each label event is some hours old.
const live = (id, label, login, h) => labeled(id, label, login, h, Date.now());
const cAt = (id, login, body, h) => ({ ...c(id, login, body), created_at: hoursAgo(h, Date.now()) });
const sweep = (st) => gate(st, 'held-plan-sweep');
const heldClaims = (st, n, id) => (st.comments[n] || []).filter((x) => x.user.login === 'github-actions[bot]' && x.body.startsWith(G.HELD_PLAN_MARKER(id)));
// #3: a feature whose `needs-spec` was held. #20: the review's case, Delmar's `spec-approved` on a specced feature.
// #21: the orchestrator's own approval. #22: answered by the spec writer. #23: waits for Delmar. #24: labelled half
// an hour ago. #50: a pull request.
const HELD = {
  3: { number: 3, body: 'The feature.', labels: L('enhancement', 'needs-spec') },
  20: { number: 20, body: 'A specced feature.', labels: L('enhancement', 'needs-spec', 'spec-approved') },
  21: { number: 21, body: 'A specced fix.', labels: L('bug', 'needs-spec', 'spec-approved') },
  22: { number: 22, body: 'A feature with its spec.', labels: L('enhancement', 'needs-spec') },
  23: { number: 23, body: 'A feature that waits for Delmar.', labels: L('enhancement', 'needs-spec', 'needs-human') },
  24: { number: 24, body: 'A feature labelled just now.', labels: L('enhancement', 'needs-spec') },
  50: { number: 50, pull_request: {}, body: '', labels: L('needs-spec') },
};
const heldEvents = () => ({
  3: [live(71, 'needs-spec', A0, 30)],
  20: [live(72, 'needs-spec', A0, 50), live(73, 'spec-approved', OWNER, 30)],
  21: [live(74, 'needs-spec', A0, 50), live(75, 'spec-approved', A0, 30)],
  22: [live(76, 'needs-spec', A0, 30)],
  23: [live(79, 'needs-spec', A0, 30)],
  24: [live(77, 'needs-spec', A0, 0.5)],
  50: [live(78, 'needs-spec', A0, 30)],
});
const heldComments = () => ({
  20: [cAt(1, A1, '## Spec\nTIER: 1\nA specced feature.', 45)],
  21: [cAt(2, A1, '## Spec\nTIER: 1\nA specced fix.', 45)],
  22: [cAt(3, A1, '## Spec\nTIER: 1\nA feature with its spec.', 29)],
});

test('#2204 replay of the review\'s case: a label held during the pause starts no run while the line is `true`, one run once it is `false`, and never a second', async () => {
  const st = await stub({ issues: HELD, events: heldEvents(), comments: heldComments() });
  try {
    // Paused, or a pause line nobody can read: nothing starts, and nothing is written.
    for (const line of ['paused: true\n', 'paused: yes\n']) {
      overlay(line);
      const r = await sweep(st);
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, /^#3: held: the project is paused \((paused|pause-line-invalid), REQ-FLOW-13\)$/m, line);
      assert.match(r.out, /^#20: held: the project is paused /m, line);
      assert.deepEqual(st.dispatches, [], line);
      assert.equal(st.posted.length, 0, 'and no claim');
      assert.ok(st.reqs.every((q) => q.startsWith('GET ')), 'reads only');
    }
    // Resuming is the line set to false, and nothing else: the next hourly sweep starts #3's spec writer and #20's
    // planner, with no label touched and no model asked.
    overlay('paused: false\n');
    let r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(st.dispatches, [
      { workflow: 'spec-plan.yml', inputs: { issue: '3', role: 'spec' } },
      { workflow: 'spec-plan.yml', inputs: { issue: '20', role: 'plan' } },
    ]);
    assert.equal(heldClaims(st, 3, 71).length, 1, 'the claim of the needs-spec event');
    assert.equal(heldClaims(st, 20, 73).length, 1, 'the claim of Delmar\'s spec-approved event');
    assert.match(heldClaims(st, 20, 73)[0].body, /so the planner starts \(via the hourly held-plan sweep; REQ-FLOW-13, template #2204\)/);
    assert.equal(st.posted.length, 2, 'nothing is written on the others');
    for (const n of [21, 22, 24]) assert.match(r.out, new RegExp(`^#${n}: not started: `, 'm'));
    assert.ok(!st.reqs.some((q) => /\/issues\/(23|50)\//.test(q)), 'no read is spent on an item that waits for Delmar, or on a PR');
    // Never twice: the claim holds while the spec writer and the planner are still running, with no comment yet.
    r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.equal(st.dispatches.length, 2, 'exactly one run per label event');
    assert.equal(st.posted.length, 2);
  } finally { st.server.close(); }
});

test('#2204: while paused the held-plan sweep still starts an unanswered request of incident work, and a parent it cannot read fails the sweep with nothing claimed', async () => {
  overlay('paused: true\n');
  const issues = {
    4: { number: 4, body: 'main-guard reverted a commit.', labels: L('incident', 'needs-spec') },
    5: { number: 5, body: 'Part of #4\nThe follow-up fix.', labels: L('bug', 'needs-spec') },
  };
  const events = () => ({ 4: [live(81, 'needs-spec', A0, 30)], 5: [live(82, 'needs-spec', A0, 30)] });
  let st = await stub({ issues, events: events() });
  try {
    const r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(st.dispatches.map((x) => x.inputs), [{ issue: '4', role: 'spec' }, { issue: '5', role: 'spec' }]);
    assert.equal(heldClaims(st, 4, 81).length + heldClaims(st, 5, 82).length, 2);
  } finally { st.server.close(); }
  st = await stub({ issues: { 4: 403, 5: issues[5] }, events: events() });
  try {
    const r = await sweep(st);
    assert.notEqual(r.code, 0, 'a failed read is never an answer');
    assert.deepEqual(st.dispatches, []);
    assert.equal(st.posted.length, 0);
  } finally { st.server.close(); }
});

test('#2204: a held-plan dispatch that fails leaves no claim, and the next sweep starts it', async () => {
  overlay('paused: false\n');
  const st = await stub({ issues: { 3: HELD[3] }, events: { 3: [live(71, 'needs-spec', A0, 30)] }, failDispatch: 1 });
  try {
    assert.notEqual((await sweep(st)).code, 0);
    assert.deepEqual(st.dispatches, []);
    assert.equal(heldClaims(st, 3, 71).length, 0, 'the claim is taken down again');
    assert.equal((await sweep(st)).code, 0);
    assert.deepEqual(st.dispatches, [{ workflow: 'spec-plan.yml', inputs: { issue: '3', role: 'spec' } }]);
    assert.equal(heldClaims(st, 3, 71).length, 1);
  } finally { st.server.close(); }
});

test('#2204: while a usage limit is open (a `throttled` issue) the held-plan sweep starts nothing and spends no claim, and starts the request once the limit is over', async () => {
  overlay('paused: false\n');
  const issues = { 3: HELD[3], 90: { number: 90, body: 'Usage limit reached.', labels: L('throttled') } };
  const st = await stub({ issues, events: { 3: [live(71, 'needs-spec', A0, 30)] } });
  try {
    let r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /a throttled issue is open/);
    assert.deepEqual(st.dispatches, []);
    assert.equal(st.posted.length, 0, 'the one claim of the label is not spent on a run that would die');
    delete issues[90];
    r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(st.dispatches, [{ workflow: 'spec-plan.yml', inputs: { issue: '3', role: 'spec' } }]);
  } finally { st.server.close(); }
});

test('#2204: orchestrator.yml runs the held-plan sweep in its hourly model-free job, right after the default-plan sweep, and the model is not allowed it', () => {
  const orch = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'orchestrator.yml'), 'utf8');
  const start = orch.indexOf('\n  qa-sweep:\n');
  assert.ok(start > 0, 'the model-free job');
  const job = orch.slice(start);
  const first = job.indexOf('run: node scripts/gates/gate.js default-plan-sweep');
  const step = '      - if: success() || failure()\n        env: { GITHUB_TOKEN: "${{ github.token }}" }\n        run: node scripts/gates/gate.js held-plan-sweep';
  assert.ok(first > 0 && job.indexOf(step) > first, 'a step of its own after the default-plan sweep, run even if a step before it failed');
  assert.ok(!/--allowedTools "[^"]*held-plan-sweep/.test(orch), 'never the model\'s to run');
});
