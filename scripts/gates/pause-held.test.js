'use strict';
// #2388 (left out of #2287; REQ-FLOW-13; Delmar, 2026-12-20: "Blackjack and SecureClaw should be paused there should
// not be work on them."). #1949's gate held only a new slice: a run in flight still started (lib.js pauseDecision,
// rules 2 and 3), so under `paused: true` a fix round, a hand-off or a second attempt still ran and opened a PR, and
// a review that ended after the watcher had closed its PR (#2287) still started its fix round. This is the code that
// holds those runs. Asked as `gate.js pause-check --implementer <name> --apply`, the gate holds a run in flight and
// records it on its slice, and the hourly `gate.js held-run-sweep` starts each recorded run again once the overlay
// reads `paused: false`. `gate.js ladder-resume` goes by the same rules for the record of a usage limit. Asked with
// no `--apply`, as implement.yml asked before #2517 changed its line, the gate answers as before: a run held with no
// record would have nothing to start it again (design round 1 of #1949).
//
// The replay comes first: SecurityClaw#181 (`agent/178-claude`, slice #178) on 2026-12-20, under `paused: true`.
// GitHub's rows of it are not in the repo, so the slice's labels and body are this test's own. Then design round 1
// of #1949 through the ladder's own marker, the two findings of the code review of #2504 (a usage limit's fix round
// lost on resume, and a dropped record that lost its reason), and the design review's finding on incident work.
// Everything runs against a local GitHub API stub (no network, no gh) with an overlay of its own, so it runs the
// same in a rendered project and from the template's root.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const G = require('./lib.js');

const BASE = 'project: P\nrepo: o/r\nautonomy_level: 0\n';
const GATE_BOT = 'github-actions[bot]';
const A0 = 'clawworks-orchestrator[bot]';
const CONSOLE = 'clawworks-console[bot]';
// What the orchestrator's dispatch of a Planned slice gives implement.yml, and what review.yml's fix round on #181 gives it.
const NEW = 'attempt=1 pr= handoff_run= retry=0 pauses=0';
const FIX_181 = 'attempt=1 pr=181 handoff_run= retry=0 pauses=0';
// Every kind of run in flight the issue names, by its inputs: a fix round, a second attempt, a hand-off, an infra
// retry, a resumed attempt, and all of them at once.
const IN_FLIGHT = [FIX_181, 'attempt=2 pr= handoff_run= retry=0 pauses=0', 'attempt=1 pr= handoff_run=300 retry=0 pauses=0', 'attempt=1 pr= handoff_run= retry=1 pauses=0',
  'attempt=1 pr= handoff_run= retry=0 pauses=1', 'attempt=2 pr=181 handoff_run=300 retry=1 pauses=2'];
// A resume marker of a first attempt: of a usage limit, or with the word the project pause adds.
const marker = (pr = '', byPause = false, impl = 'claude') => `<!-- ladder-resume: implementer=${impl} attempt=1 handoff_run= retry=0 pr=${pr} pauses=0${byPause ? ' held=pause' : ''} -->`;
const HELD_181 = marker('181', true);
const THROTTLED = marker();
const L = (...names) => names.map((name) => ({ name }));
// The decision as a caller that records the held run asks it, and as implement.yml's gate asks it today.
const held = (o) => { const r = G.pauseDecision({ ...o, hold: true }); return `${r.start} ${r.reason}`; };
const asToday = (o) => { const r = G.pauseDecision(o); return `${r.start} ${r.reason}`; };

test('#2388 replay of SecurityClaw#181 under `paused: true`: asked by a caller that records the run, its fix round is held, and so is every other run in flight; incident and security work still starts', () => {
  // Slice #178 is in review, with PR #181 open, when review.yml dispatches the fix round.
  const S178 = ['slice', 'impl:claude', 'status:in-review'];
  assert.equal(held({ setting: 'true', run: FIX_181, labels: S178, parentLabels: ['enhancement'] }), 'false in-flight');
  assert.equal(held({ setting: 'true', run: FIX_181 }), 'false in-flight', 'before the slice is read: no run starts on its inputs alone');
  for (const run of IN_FLIGHT) {
    assert.equal(held({ setting: 'true', run, labels: ['slice', 'status:in-progress'] }), 'false in-flight', run);
    assert.equal(held({ setting: 'true', run, labels: ['slice', 'status:planned'] }), 'false in-flight', run);
  }
  // And a slice already started, whatever the inputs.
  assert.equal(held({ setting: 'true', run: NEW, labels: ['slice', 'status:in-progress'] }), 'false in-flight');
  assert.equal(held({ setting: 'true', run: NEW, labels: [{ name: 'ladder-paused' }] }), 'false in-flight');
  // A new slice is held as before, under its own reason: the gate records a run in flight, never a new slice.
  assert.equal(held({ setting: 'true', run: NEW, labels: ['slice', 'status:planned'] }), 'false paused');
  // Incident and security work goes on, in flight or not: that rule is asked first.
  assert.equal(held({ setting: 'true', run: FIX_181, labels: [...S178, 'incident'] }), 'true exempt');
  assert.equal(held({ setting: 'true', run: FIX_181, labels: S178, parentLabels: [{ name: 'security' }] }), 'true exempt');
  assert.equal(held({ setting: 'true', run: NEW, labels: ['status:in-progress', 'security'] }), 'true exempt');
  assert.equal(held({ setting: 'true', run: 'attempt=2 pr= handoff_run=300 retry=1 pauses=0', labels: ['ladder-paused'], parentLabels: ['incident'] }), 'true exempt');
  // Not paused: everything starts.
  assert.equal(held({ setting: 'false', run: FIX_181, labels: S178 }), 'true not-paused');
  // A pause line nobody can read holds a run in flight too (fail closed).
  assert.equal(held({ setting: 'invalid', run: FIX_181, labels: S178 }), 'false in-flight');
  assert.equal(held({ setting: 'invalid', run: NEW, labels: ['status:in-progress'] }), 'false in-flight');
  assert.equal(held({ setting: 'invalid', run: NEW, labels: ['slice', 'status:planned'] }), 'false pause-line-invalid');
  assert.equal(held({ setting: 'invalid', run: FIX_181, labels: ['incident'] }), 'true exempt');
  // So, asked this way, nothing starts in a paused project but incident and security work.
  for (const setting of ['true', 'invalid', undefined]) {
    for (const run of [NEW, ...IN_FLIGHT, undefined]) {
      for (const labels of [[], ['status:planned'], ['status:in-progress'], ['ladder-paused'], ['status:in-review']]) {
        assert.equal(G.pauseDecision({ setting, run, labels, hold: true }).start, false, JSON.stringify([setting, run, labels]));
      }
    }
  }
  assert.deepEqual(G.PAUSE_REASONS, ['not-paused', 'in-flight', 'exempt', 'paused', 'pause-line-invalid']);
});

test('#2388: asked with no hold, as implement.yml asked before #2517, the decision is the one of #1949: a run in flight starts, because a run held with no record has nothing to start it again', () => {
  for (const run of IN_FLIGHT) assert.equal(asToday({ setting: 'true', run, labels: ['slice', 'status:planned'] }), 'true in-flight', run);
  assert.equal(asToday({ setting: 'true', run: NEW, labels: ['slice', 'status:in-progress'] }), 'true in-flight');
  assert.equal(asToday({ setting: 'true', run: NEW, labels: [{ name: 'ladder-paused' }] }), 'true in-flight');
  assert.equal(asToday({ setting: 'true', run: NEW, labels: ['slice', 'status:planned'] }), 'false paused');
  assert.equal(asToday({ setting: 'true', run: NEW, labels: ['slice', 'status:planned', 'incident'] }), 'true exempt');
  assert.equal(asToday({ setting: 'invalid', run: NEW, labels: ['slice', 'status:planned'] }), 'false pause-line-invalid');
  // The order of the rules is the only other difference: in flight was asked before exempt, and the hold asks exempt first.
  assert.equal(asToday({ setting: 'true', run: NEW, labels: ['status:in-progress', 'incident'] }), 'true in-flight');
  assert.equal(held({ setting: 'true', run: NEW, labels: ['status:in-progress', 'incident'] }), 'true exempt');
  // Only an exact true asks for the hold.
  for (const hold of [false, undefined, null, 'true', 1, 'yes']) {
    assert.equal(G.pauseDecision({ setting: 'true', run: FIX_181, hold }).start, true, String(hold));
  }
});

test('#2388: the record of a held run is the resume marker of the ladder with `held=pause`, and only that word', () => {
  assert.equal(G.PAUSE_HELD, 'pause');
  assert.equal(HELD_181, '<!-- ladder-resume: implementer=claude attempt=1 handoff_run= retry=0 pr=181 pauses=0 held=pause -->');
  assert.equal(THROTTLED, '<!-- ladder-resume: implementer=claude attempt=1 handoff_run= retry=0 pr= pauses=0 -->');
  assert.equal(G.pauseHeldMarker('claude', FIX_181), HELD_181);
  assert.equal(G.pauseHeldMarker('local', 'attempt=2 pr= handoff_run=300 retry=1 pauses=1'), '<!-- ladder-resume: implementer=local attempt=2 handoff_run=300 retry=1 pr= pauses=1 held=pause -->');
  const at = (login, body, t) => ({ user: { login }, body, created_at: t });
  // The marker of the gate bot is read back with every input of the run, and the word.
  assert.deepEqual(G.parseLadderResume([at(GATE_BOT, `${HELD_181}\nProject paused (REQ-FLOW-13): x`, '2026-12-20T10:00:00Z')]),
    { implementer: 'claude', attempt: '1', handoff_run: '', retry: '0', pr: '181', pauses: '0', held: 'pause' });
  // The marker of a usage limit has no such word, and reads as before.
  assert.deepEqual(G.parseLadderResume([at(GATE_BOT, THROTTLED, '2026-12-20T10:00:00Z')]), { implementer: 'claude', attempt: '1', handoff_run: '', retry: '0', pr: '', pauses: '0' });
  // The newest marker of the team decides which it is.
  assert.equal(G.parseLadderResume([at(GATE_BOT, HELD_181, '2026-12-20T10:00:00Z'), at(A0, THROTTLED, '2026-12-21T10:00:00Z')]).held, undefined);
  assert.equal(G.parseLadderResume([at(A0, THROTTLED, '2026-12-20T10:00:00Z'), at(GATE_BOT, HELD_181, '2026-12-21T10:00:00Z')]).held, 'pause');
  // Any other word there is no marker of the team: nothing is resumed on it.
  for (const word of ['held=', 'held=Pause', 'held=throttle', 'held=pause2']) {
    assert.equal(G.parseLadderResume([at(GATE_BOT, THROTTLED.replace(' -->', ` ${word} -->`), 'x')]), null, word);
  }
  // A comment of someone else is data (REQ-COMMS-3).
  assert.equal(G.parseLadderResume([at('someone', HELD_181, 'x')]), null);
  // Nothing is recorded on a guess: an implementer or inputs the gate cannot read give no marker.
  for (const [impl, run] of [['gpt', NEW], ['', NEW], [undefined, NEW], [true, NEW], [['claude'], NEW], ['claude --> x', NEW], ['claude', 'attempt=3 pr= handoff_run= retry=0 pauses=0'], ['claude', ''],
    ['claude', undefined], ['claude', 'attempt=1']]) {
    assert.equal(G.pauseHeldMarker(impl, run), '', String(JSON.stringify([impl, run])));
  }
});

test('#2388: what becomes of a recorded run, by its PR: a run with no PR and a fix round whose PR is open are resumed, a PR closed for the pause is waited for, and a PR that is not coming back ends the record', () => {
  const rec = (pr = '', word = 'pause') => ({ implementer: 'claude', attempt: '1', handoff_run: '', retry: '0', pr, pauses: '0', ...(word ? { held: word } : {}) });
  const PR = (o) => ({ number: 181, state: 'closed', pull_request: { merged_at: null }, closed_by: { login: CONSOLE }, ...o });
  const act = (r, pr) => G.heldRunAction(r, pr).act;
  assert.equal(act(rec()), 'resume', 'a hand-off, a later attempt, a slice In progress: no PR to wait for');
  assert.equal(act(rec('181'), PR({ state: 'open', closed_by: null })), 'resume');
  // Closed by the console App: the watcher closed it for the pause and reopens it within the hour (#2287).
  assert.equal(act(rec('181'), PR()), 'wait');
  // A closer that cannot be read is no reason to drop a fix round: wait.
  assert.equal(act(rec('181'), PR({ closed_by: null })), 'wait');
  assert.equal(act(rec('181'), PR({ closed_by: {} })), 'wait');
  // Not coming back: merged, gone, no pull request at all, or closed by anyone else (the round cap, the owner).
  assert.equal(act(rec('181'), PR({ pull_request: { merged_at: '2026-12-21T10:00:00Z' } })), 'drop');
  assert.equal(act(rec('181'), null), 'drop');
  assert.equal(act(rec('181'), undefined), 'drop');
  assert.equal(act(rec('181'), { number: 181, state: 'open' }), 'drop', 'an issue, not a pull request');
  assert.equal(act(rec('181'), PR({ closed_by: { login: GATE_BOT } })), 'drop');
  assert.equal(act(rec('181'), PR({ closed_by: { login: 'someone' } })), 'drop');
  assert.equal(G.heldRunAction(rec('181'), PR({ closed_by: { login: GATE_BOT } })).why, 'PR #181 was closed by github-actions[bot], not for the pause');
  assert.equal(G.heldRunAction(rec('181'), PR({ state: 'open' })).why, 'PR #181 is open');
  // The reason goes into a comment on the slice: a login that is no login leaves no markup in it.
  assert.ok(!G.resumePrAction(rec('181'), PR({ closed_by: { login: 'evil <!-- ladder-resume: x -->' } })).why.includes('<'));
  // Not the sweep's: no marker, or the marker of a usage limit, which `gate.js ladder-resume` resumes.
  assert.equal(act(null), 'leave');
  assert.equal(act(rec('', '')), 'leave');
  assert.equal(act(rec('181', ''), PR({ state: 'open' })), 'leave');
  assert.deepEqual(Object.keys(G.heldRunAction()).sort(), ['act', 'why']);
  // The record of a usage limit goes by the same PR rules, asked by ladder-resume (the code review of #2504, rev-1).
  const usage = rec('181', '');
  assert.equal(G.resumePrAction(usage, PR()).act, 'wait');
  assert.equal(G.resumePrAction(usage, PR({ state: 'open', closed_by: null })).act, 'resume');
  assert.equal(G.resumePrAction(usage, PR({ pull_request: { merged_at: '2026-12-21T10:00:00Z' } })).act, 'drop');
  assert.equal(G.resumePrAction(usage, null).act, 'drop');
  assert.equal(G.resumePrAction(usage, PR({ closed_by: { login: 'someone' } })).act, 'drop');
  assert.equal(G.resumePrAction(rec('', '')).act, 'resume');
  // A record that cannot be read starts nothing and ends nothing.
  assert.equal(G.resumePrAction(null).act, 'wait');
  assert.equal(G.resumePrAction({}).act, 'wait');
  assert.equal(G.resumePrAction().act, 'wait');
});

const POLICY = fs.mkdtempSync(path.join(os.tmpdir(), 'pause-held-policy-'));   // removed below: /tmp in WSL is RAM
fs.mkdirSync(path.join(POLICY, '.agents'));
const overlay = (extra = '') => fs.writeFileSync(path.join(POLICY, '.agents', 'PROJECT.md'), `${BASE}${extra}`);
test.after(() => fs.rmSync(POLICY, { recursive: true, force: true }));

/**
 * A GitHub API stub for repo o/r that keeps what the gate writes. issues: by number, an issue (or a pull request, as
 * the issues API gives one) or the HTTP status to answer its read with; anything else is a 404. The list by label
 * gives the open ones that carry it. It takes a comment, a label added to or taken off an issue, and a workflow
 * dispatch. failDispatch, failComment: how many dispatches, or comments, to refuse first. It keeps every request as
 * `METHOD path`, every comment posted (as github-actions[bot], each a second after the last, so the newest is never
 * in doubt) and every dispatch.
 */
function stub({ issues = {}, comments = {}, failDispatch = 0, failComment = 0 } = {}) {
  const st = { reqs: [], posted: [], dispatches: [], comments: {}, issues, nextId: 100, clock: Date.now(), failDispatch, failComment };
  for (const [n, list] of Object.entries(comments)) st.comments[n] = list.slice();
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (x) => { body += x; }).on('end', () => {
      const u = new URL(req.url, 'http://x');
      const seg = u.pathname.split('/').filter(Boolean).slice(3);   // after repos/o/r
      st.reqs.push(`${req.method} /${seg.join('/')}`);
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
      const page = (rows) => send(200, (u.searchParams.get('page') || '1') === '1' ? rows : []);
      const has = (n) => Object.prototype.hasOwnProperty.call(issues, n);
      const isIssue = (n) => has(n) && typeof issues[n] === 'object';
      const [a, n, b, c] = seg;
      if (a === 'issues' && seg.length === 1 && req.method === 'GET') {
        const label = u.searchParams.get('labels');
        return page(Object.values(issues).filter((it) => typeof it === 'object' && it.state === 'open' && it.labels.some((l) => l.name === label)));
      }
      if (a === 'issues' && seg.length === 2 && req.method === 'GET') {
        const it = has(n) ? issues[n] : 404;
        return typeof it === 'number' ? send(it, { message: 'not stubbed' }) : send(200, it);
      }
      if (a === 'issues' && b === 'comments' && seg.length === 3 && (req.method === 'GET' || req.method === 'POST')) {
        st.comments[n] = st.comments[n] || [];
        if (req.method === 'GET') return page(st.comments[n]);
        if (st.failComment > 0) { st.failComment--; return send(422, { message: 'comment refused' }); }
        st.clock += 1000;
        const x = { id: st.nextId++, user: { login: GATE_BOT }, body: JSON.parse(body).body, created_at: new Date(st.clock).toISOString() };
        st.comments[n].push(x);
        st.posted.push({ issue: n, body: x.body });
        return send(201, x);
      }
      if (a === 'issues' && b === 'labels' && seg.length === 3 && req.method === 'POST' && isIssue(n)) {
        for (const name of JSON.parse(body).labels) if (!issues[n].labels.some((l) => l.name === name)) issues[n].labels.push({ name });
        return send(200, issues[n].labels);
      }
      if (a === 'issues' && b === 'labels' && seg.length === 4 && req.method === 'DELETE' && isIssue(n)) {
        issues[n].labels = issues[n].labels.filter((l) => l.name !== decodeURIComponent(c));
        return send(200, issues[n].labels);
      }
      if (a === 'actions' && n === 'workflows' && c === 'dispatches' && req.method === 'POST') {
        if (st.failDispatch > 0) { st.failDispatch--; return send(422, { message: 'dispatch refused' }); }
        st.dispatches.push({ workflow: b, inputs: JSON.parse(body).inputs });
        return send(204);
      }
      return send(404, { message: `not stubbed: ${req.method} /${seg.join('/')}` });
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

// The gate of implement.yml as it asks since #2517; the hourly sweep; the command of the orchestrator; and what a run printed.
const check = (st, n, run, impl = 'claude') => gate(st, 'pause-check', '--issue', String(n), '--run', run, '--implementer', impl, '--apply');
const sweep = (st) => gate(st, 'held-run-sweep');
const resume = (st, n) => gate(st, 'ladder-resume', '--issue', String(n));
const said = (r, start) => r.out.split('\n').some((l) => l.startsWith(start));
const labelled = (st, n) => st.issues[n].labels.some((l) => l.name === 'ladder-paused');
const seeded = (id, login, body) => ({ id, user: { login }, body, created_at: '2020-01-01T00:00:00Z' });
const dispatched = (issue, o = {}) => ({ workflow: 'implement.yml', inputs: { issue: String(issue), implementer: 'claude', attempt: '1', pr: '', handoff_run: '', retry: '0', pauses: '0', ...o } });

// SecurityClaw on 2026-12-20: #160 a feature, #178 its slice in review with PR #181 open, #179 a Planned slice, #177 a
// slice In progress, #170 an incident with its slice #171 in review. #190 cannot be read.
const securityClaw = () => ({
  160: { number: 160, state: 'open', body: 'The feature.', labels: L('enhancement') },
  170: { number: 170, state: 'open', body: 'main-guard reverted a commit.', labels: L('incident') },
  171: { number: 171, state: 'open', body: 'Part of #170\nFiles: `claw/c.py`', labels: L('slice', 'impl:claude', 'status:in-review') },
  177: { number: 177, state: 'open', body: 'Part of #160\nFiles: `claw/d.py`', labels: L('slice', 'impl:claude', 'status:in-progress') },
  178: { number: 178, state: 'open', body: 'Part of #160\nFiles: `claw/a.py`', labels: L('slice', 'impl:claude', 'status:in-review') },
  179: { number: 179, state: 'open', body: 'Part of #160\nFiles: `claw/b.py`', labels: L('slice', 'status:planned') },
  181: { number: 181, state: 'open', pull_request: { merged_at: null }, closed_by: null, body: 'Closes #178', labels: L('impl:claude', 'round:1') },
  190: 403,
});

test('#2388 replay of SecurityClaw#181 through the commands: asked with no --apply the gate answers as before; asked with it, the fix round is held and recorded once on slice #178, nothing starts it while the pause lasts, and the hourly sweep starts it again once the line reads `false` and the watcher has reopened the PR', async () => {
  overlay('paused: true   # Delmar, 2026-12-20\n');
  const st = await stub({ issues: securityClaw() });
  try {
    // As implement.yml asked before #2517 changed its line, with no --apply: the answer of #1949, and nothing written.
    assert.deepEqual(await gate(st, 'pause-check', '--issue', '178', '--run', FIX_181), { code: 0, out: 'start=true reason=in-flight' });
    assert.deepEqual(st.reqs, [], 'in flight by its inputs: answered with no API call, as before');
    assert.deepEqual(await gate(st, 'pause-check', '--issue', '177', '--run', NEW), { code: 0, out: 'start=true reason=in-flight' });
    assert.deepEqual(st.reqs, ['GET /issues/177'], 'in flight by the state of its slice: one read, as before');
    assert.deepEqual(await gate(st, 'pause-check', '--issue', '179', '--run', NEW), { code: 0, out: 'start=false reason=paused' });
    st.reqs.length = 0;
    // As the gate asks since #2517: review.yml dispatches the fix round of the head of #181, and the gate asks first.
    assert.deepEqual(await check(st, 178, FIX_181), { code: 0, out: 'start=false reason=in-flight' });
    assert.deepEqual(st.reqs, ['GET /issues/178', 'GET /issues/160', 'POST /issues/178/comments', 'POST /issues/178/labels'], 'the slice, its parent, then the record: the marker before the label');
    assert.equal(st.posted.length, 1);
    assert.ok(st.posted[0].body.startsWith(`${HELD_181}\n`), st.posted[0].body);
    assert.ok(st.posted[0].body.includes('claude fix round on PR #181 not started'), st.posted[0].body);
    assert.ok(labelled(st, 178));
    assert.deepEqual(st.dispatches, []);
    // A second dispatch for the same slice (a change request of the owner, a QA round, a stray re-dispatch) adds
    // nothing: one record for a slice, and the first run held is the one that restarts.
    assert.deepEqual(await check(st, 178, FIX_181), { code: 0, out: 'start=false reason=in-flight' });
    assert.deepEqual(await check(st, 178, NEW), { code: 0, out: 'start=false reason=in-flight' }, 'the slice now carries the paused-attempt label');
    assert.equal(st.posted.length, 1);
    // What is no run in flight is recorded nowhere: a new slice and incident work.
    assert.deepEqual(await check(st, 179, NEW), { code: 0, out: 'start=false reason=paused' });
    assert.deepEqual(await check(st, 171, 'attempt=1 pr=186 handoff_run= retry=0 pauses=0'), { code: 0, out: 'start=true reason=exempt' }, 'a fix round of incident work starts');
    assert.equal(st.posted.length, 1);
    assert.deepEqual([179, 171, 177].map((n) => labelled(st, n)), [false, false, false]);
    // A bad implementer is a bad argument and a failed read is never an answer: the command fails, so the gate job
    // fails and nothing starts, and nothing is written.
    for (const bad of [['--apply'], ['--implementer', 'gpt', '--apply'], ['--implementer', '--apply']]) {
      const r = await gate(st, 'pause-check', '--issue', '177', '--run', NEW, ...bad);
      assert.notEqual(r.code, 0, JSON.stringify(bad));
      assert.equal(r.out, '', JSON.stringify(bad));
    }
    const blind = await check(st, 190, FIX_181);
    assert.notEqual(blind.code, 0);
    assert.equal(blind.out, '');
    assert.equal(st.posted.length, 1);
    assert.equal(labelled(st, 177), false);
    // While the pause lasts the hourly sweep starts nothing and takes nothing off.
    let r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#178: held: the project is paused (in-flight, REQ-FLOW-13)'), r.out);
    assert.deepEqual(st.dispatches, []);
    assert.ok(labelled(st, 178));
    // Nor does `ladder-resume`, the command of the orchestrator: a run the pause held is the sweep's alone.
    r = await resume(st, 178);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#178: held by the project pause; the hourly held-run sweep resumes it'), r.out);
    assert.deepEqual(st.dispatches, []);
    assert.ok(labelled(st, 178));
    // The watcher closes #181 for the pause (#2287), as the console App.
    Object.assign(st.issues[181], { state: 'closed', closed_by: { login: CONSOLE } });
    // Resuming is the line set to false. The sweep can run before the hourly run of the watcher has reopened the PR:
    // it waits, since a closed PR takes no fix round (lib.js fixRoundRefusal).
    overlay('paused: false\n');
    r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#178: wait: PR #181 is closed'), r.out);
    assert.deepEqual(st.dispatches, []);
    assert.ok(labelled(st, 178), 'the record stays for the next hour');
    // The watcher reopens #181. The next sweep starts the held fix round with its own inputs and ends the record.
    Object.assign(st.issues[181], { state: 'open', closed_by: null });
    r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#178: resume: PR #181 is open'), r.out);
    assert.deepEqual(st.dispatches, [dispatched(178, { pr: '181' })]);
    assert.equal(labelled(st, 178), false);
    // The gate of that run starts it now, and writes nothing more.
    assert.deepEqual(await check(st, 178, FIX_181), { code: 0, out: 'start=true reason=not-paused' });
    // Never twice.
    r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.equal(st.dispatches.length, 1);
    assert.equal(st.posted.length, 1, 'one comment in all: the record');
  } finally { st.server.close(); }
});

test('#2388, design round 1 of #1949: a held `ladder-resume` no longer leaves a slice In progress with nothing to restart it', async () => {
  // The artefact of the finding, through the code of the ladder: the first claude attempt of slice #12 was paused by a
  // usage limit and left no artifact, so its marker carries exactly the inputs of a new slice.
  const next = G.nextRung('claude', 1, { job: 'failure', retry: 0, run: '300', hasArtifact: false, throttled: true, pauses: 0 });
  const made = `<!-- ladder-resume: implementer=${next.implementer} attempt=${next.attempt} handoff_run=${next.handoffRun} retry=${next.retry} pr= pauses=${next.pauses} -->`;
  assert.equal(made, THROTTLED);
  const issues = {
    3: { number: 3, state: 'open', body: 'The feature.', labels: L('enhancement') },
    12: { number: 12, state: 'open', body: 'Part of #3\nFiles: `engine/a.js`', labels: L('slice', 'impl:claude', 'status:in-progress', 'ladder-paused') },
    13: { number: 13, state: 'open', body: 'Part of #3\nFiles: `engine/b.js`', labels: L('slice', 'impl:claude', 'status:in-progress') },
  };
  overlay('paused: true\n');
  const st = await stub({ issues, comments: { 12: [seeded(1, A0, `${made}\nROLE: Ladder (A0)   ITEM: #12   RESULT: blocked`)] } });
  try {
    // #12: the usage limit is over and the orchestrator runs ladder-resume in the paused project. Before, it
    // dispatched the run and took the label off, and a run held at the gate then had nothing left to restart it.
    let r = await resume(st, 12);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.out, '#12: the project is paused (in-flight, REQ-FLOW-13), not resuming');
    assert.deepEqual(st.dispatches, []);
    assert.ok(labelled(st, 12), 'the record of the usage limit stays');
    assert.ok(st.reqs.every((q) => q.startsWith('GET ')), 'reads only');
    // #13: the same inputs reach the gate for a slice already In progress whose label is off (the round-1 case).
    assert.deepEqual(await check(st, 13, NEW), { code: 0, out: 'start=false reason=in-flight' });
    assert.ok(st.posted[0].body.startsWith(`${marker('', true)}\n`), st.posted[0].body);
    assert.ok(st.posted[0].body.includes('claude attempt 1 not started'), st.posted[0].body);
    assert.ok(labelled(st, 13));
    // The sweep leaves the record of a usage limit to ladder-resume, and resumes nothing while the pause lasts.
    r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#12: left: a usage limit paused it'), r.out);
    assert.ok(said(r, '#13: held: the project is paused (in-flight, REQ-FLOW-13)'), r.out);
    assert.deepEqual(st.dispatches, []);
    // Resumed: the sweep restarts #13 and ladder-resume restarts #12, each with its own inputs, each once.
    overlay('paused: false\n');
    r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(st.dispatches, [dispatched(13)]);
    assert.deepEqual([12, 13].map((n) => labelled(st, n)), [true, false]);
    r = await resume(st, 12);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#12: resume: its run names no PR to wait for'), r.out);
    assert.deepEqual(st.dispatches, [dispatched(13), dispatched(12)]);
    assert.equal(labelled(st, 12), false);
    assert.equal((await resume(st, 13)).out, '#13: not a paused ladder attempt');
    assert.equal((await sweep(st)).code, 0);
    assert.equal(st.dispatches.length, 2, 'neither starts a second time');
  } finally { st.server.close(); }
});

test('#2388, the code review of #2504 (rev-1): a fix round that a usage limit paused is not lost on resume: `ladder-resume` keeps its record while the PR is closed for the pause and starts it once the PR is open, and ends a record whose PR is not coming back', async () => {
  // The case of the finding: slice #178 has `ladder-paused` and the marker of a usage limit that names PR #181. The
  // project is paused and the watcher has closed #181 as the console App.
  const issues = {
    160: { number: 160, state: 'open', body: 'The feature.', labels: L('enhancement') },
    178: { number: 178, state: 'open', body: 'Part of #160\nFiles: `claw/a.py`', labels: L('slice', 'impl:claude', 'status:in-review', 'ladder-paused') },
    181: { number: 181, state: 'closed', pull_request: { merged_at: null }, closed_by: { login: CONSOLE }, body: 'Closes #178', labels: L('impl:claude', 'round:1') },
    50: { number: 50, state: 'open', body: 'No parent line.', labels: L('slice', 'impl:claude', 'status:in-review', 'ladder-paused') },
    51: { number: 51, state: 'closed', pull_request: { merged_at: '2026-12-21T10:00:00Z' }, closed_by: { login: 'clawworks-release-manager[bot]' }, body: 'Closes #50', labels: [] },
  };
  const st = await stub({ issues, comments: {
    178: [seeded(1, GATE_BOT, `${marker('181')}\nThrottled (REQ-CB-4a): claude attempt 1 not started while the usage limit is in force.`)],
    50: [seeded(2, GATE_BOT, marker('51'))],
  } });
  try {
    // While the project is paused the record stays, and the sweep leaves it to ladder-resume.
    overlay('paused: true\n');
    let r = await resume(st, 178);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.out, '#178: the project is paused (in-flight, REQ-FLOW-13), not resuming');
    r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#178: left: a usage limit paused it'), r.out);
    // The throttled issue is closed and the overlay reads `paused: false`. The sweep of the orchestrator runs before
    // the watcher has reopened #181. Before: a dispatch with pr=181, which the gate refused ("PR is not open"), and
    // the label gone, so nothing restarted the fix round. Now: no dispatch, and the record kept.
    overlay('paused: false\n');
    const before = st.reqs.length;
    r = await resume(st, 178);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#178: wait: PR #181 is closed'), r.out);
    assert.deepEqual(st.dispatches, []);
    assert.ok(labelled(st, 178), 'the record is kept until #181 is open');
    assert.ok(st.reqs.slice(before).every((q) => q.startsWith('GET ')), 'waiting writes nothing');
    // The watcher reopens #181. A dry run says what it would do; the next run starts the fix round, once.
    Object.assign(issues[181], { state: 'open', closed_by: null });
    r = await gate(st, 'ladder-resume', '--issue', '178', '--dry');
    assert.ok(said(r, '#178: resume: PR #181 is open'), r.out);
    assert.deepEqual(st.dispatches, []);
    assert.ok(labelled(st, 178));
    r = await resume(st, 178);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#178: resume: PR #181 is open'), r.out);
    assert.deepEqual(st.dispatches, [dispatched(178, { pr: '181' })]);
    assert.equal(labelled(st, 178), false);
    assert.equal((await resume(st, 178)).out, '#178: not a paused ladder attempt');
    assert.equal(st.dispatches.length, 1);
    // #50: its PR #51 was merged meanwhile. No fix round is dispatched for it: the record ends, with the reason on
    // the slice first and the label off second.
    r = await resume(st, 50);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#50: drop: PR #51 is merged'), r.out);
    assert.equal(st.dispatches.length, 1);
    assert.equal(labelled(st, 50), false);
    assert.deepEqual(st.posted.map((x) => x.issue), ['50']);
    assert.ok(st.posted[0].body.startsWith('Paused attempt (REQ-FLOW-13): the claude fix round on PR #51 recorded on this slice is not started again, because PR #51 is merged.'), st.posted[0].body);
    assert.ok(!st.posted[0].body.includes('<!--'), 'a drop writes no marker');
    assert.ok(st.reqs.indexOf('POST /issues/50/comments') < st.reqs.indexOf('DELETE /issues/50/labels/ladder-paused'), 'the reason first, then the label');
  } finally { st.server.close(); }
});

test('#2388, the design review (round 2, rev-1): while the project is paused `ladder-resume` still starts the incident and security work a usage limit paused, and nothing else', async () => {
  // The case of the finding: slice #171 is part of incident #170 and its attempt was paused by a usage limit. #172 is
  // a security slice whose fix round on PR #186 was paused the same way. #177 is feature work.
  const issues = {
    160: { number: 160, state: 'open', body: 'The feature.', labels: L('enhancement') },
    170: { number: 170, state: 'open', body: 'main-guard reverted a commit.', labels: L('incident') },
    171: { number: 171, state: 'open', body: 'Part of #170\nFiles: `claw/c.py`', labels: L('slice', 'impl:claude', 'status:in-progress', 'ladder-paused') },
    172: { number: 172, state: 'open', body: 'Files: `claw/e.py`', labels: L('slice', 'impl:claude', 'status:in-review', 'security', 'ladder-paused') },
    177: { number: 177, state: 'open', body: 'Part of #160\nFiles: `claw/d.py`', labels: L('slice', 'impl:claude', 'status:in-progress', 'ladder-paused') },
    186: { number: 186, state: 'open', pull_request: { merged_at: null }, closed_by: null, body: 'Closes #172', labels: L('impl:claude') },
  };
  overlay('paused: true\n');
  const st = await stub({ issues, comments: { 171: [seeded(1, A0, THROTTLED)], 172: [seeded(2, GATE_BOT, marker('186'))], 177: [seeded(3, A0, THROTTLED)] } });
  try {
    let r = await resume(st, 171);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#171: resume: its run names no PR to wait for'), r.out);
    r = await resume(st, 172);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#172: resume: PR #186 is open'), r.out);
    r = await resume(st, 177);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.out, '#177: the project is paused (in-flight, REQ-FLOW-13), not resuming');
    assert.deepEqual(st.dispatches, [dispatched(171), dispatched(172, { pr: '186' })]);
    assert.deepEqual([171, 172, 177].map((n) => labelled(st, n)), [false, false, true]);
    // The hourly sweep leaves the record of a usage limit where it is.
    r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#177: left: a usage limit paused it'), r.out);
    assert.equal(st.dispatches.length, 2);
    assert.equal(st.posted.length, 0);
  } finally { st.server.close(); }
});

test('#2388: a held fix round whose PR is not coming back is dropped with its reason on the slice, one whose PR the pause closed keeps its record, and a read that fails leaves the record for the next hour', async () => {
  const slice = (n) => ({ number: n, state: 'open', body: 'No parent line.', labels: L('slice', 'impl:local', 'status:in-review', 'ladder-paused') });
  const pull = (n, o) => ({ number: n, state: 'closed', pull_request: { merged_at: null }, closed_by: { login: CONSOLE }, body: '', labels: [], ...o });
  const heldOn = (pr) => marker(String(pr), true, 'local');
  const issues = {
    20: slice(20), 30: pull(30, { closed_by: { login: GATE_BOT } }),                        // the round cap closed it
    21: slice(21), 31: pull(31, { pull_request: { merged_at: '2026-12-21T10:00:00Z' } }),   // merged
    22: slice(22),                                                                          // its PR #99 is gone
    23: slice(23), 33: 403,                                                                 // a PR that cannot be read
    24: slice(24), 34: pull(34),                                                            // closed for the pause, not reopened yet
  };
  const comments = { 20: [seeded(1, GATE_BOT, heldOn(30))], 21: [seeded(2, GATE_BOT, heldOn(31))], 22: [seeded(3, GATE_BOT, heldOn(99))], 23: [seeded(4, GATE_BOT, heldOn(33))], 24: [seeded(5, GATE_BOT, heldOn(34))] };
  overlay('paused: false\n');
  const st = await stub({ issues, comments });
  try {
    const r = await sweep(st);
    assert.notEqual(r.code, 0, 'the PR it could not read fails the sweep, after the others are done');
    assert.deepEqual(st.dispatches, [], 'no fix round is dispatched for a PR that is not open');
    assert.deepEqual([20, 21, 22, 23, 24].map((n) => labelled(st, n)), [false, false, false, true, true]);
    assert.ok(said(r, '#20: drop: PR #30 was closed by github-actions[bot], not for the pause'), r.out);
    assert.ok(said(r, '#21: drop: PR #31 is merged'), r.out);
    assert.ok(said(r, '#22: drop: PR #99 is gone or is no pull request'), r.out);
    assert.ok(said(r, '#24: wait: PR #34 is closed'), r.out);
    assert.deepEqual(st.posted.map((x) => x.issue), ['20', '21', '22'], 'each dropped record says why on its slice');
    for (const x of st.posted) {
      assert.ok(x.body.startsWith('Paused attempt (REQ-FLOW-13): the local fix round on PR #'), x.body);
      assert.ok(!x.body.includes('<!--'), 'a drop writes no marker');
    }
    // A dry run says what it would do and does none of it.
    const dry = await gate(st, 'held-run-sweep', '--dry');
    assert.ok(said(dry, '#24: wait: PR #34 is closed'), dry.out);
    assert.equal(st.posted.length, 3);
    assert.ok(labelled(st, 24));
  } finally { st.server.close(); }
});

test('#2388, the code review of #2504 (rev-2): a dropped record says why on its slice before the label comes off, so a comment that fails keeps the record for the next sweep', async () => {
  // The case of the finding: a held fix round on slice #20 whose PR #30 the round cap closed. The comment is refused.
  // Before, the label was already off, so the next sweep no longer listed the slice and the reason was never posted.
  const issues = {
    20: { number: 20, state: 'open', body: 'No parent line.', labels: L('slice', 'impl:local', 'status:in-review', 'ladder-paused') },
    30: { number: 30, state: 'closed', pull_request: { merged_at: null }, closed_by: { login: GATE_BOT }, body: '', labels: [] },
  };
  overlay('paused: false\n');
  const st = await stub({ issues, comments: { 20: [seeded(1, GATE_BOT, marker('30', true, 'local'))] }, failComment: 1 });
  try {
    let r = await sweep(st);
    assert.notEqual(r.code, 0, 'the comment was refused: the sweep fails, so the run shows it');
    assert.ok(labelled(st, 20), 'and the label, which is the record, is still there');
    assert.ok(!st.reqs.some((q) => q.startsWith('DELETE ')), 'nothing was taken off');
    assert.equal(st.posted.length, 0);
    // The next hour: the slice is still listed, the reason is posted and the label comes off.
    r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.ok(said(r, '#20: drop: PR #30 was closed by github-actions[bot], not for the pause'), r.out);
    assert.equal(labelled(st, 20), false);
    assert.deepEqual(st.posted.map((x) => x.issue), ['20']);
    assert.ok(st.reqs.indexOf('POST /issues/20/comments') < st.reqs.indexOf('DELETE /issues/20/labels/ladder-paused'), 'the reason first, then the label');
  } finally { st.server.close(); }
});

test('#2388: the sweep resumes nothing while a usage limit is open, resumes incident work even while the project is paused, and a dispatch that fails keeps the record', async () => {
  const heldAttempt = '<!-- ladder-resume: implementer=claude attempt=2 handoff_run=300 retry=0 pr= pauses=0 held=pause -->';
  const issues = {
    40: { number: 40, state: 'open', body: 'A slice labelled an incident after its run was held.', labels: L('slice', 'incident', 'status:in-progress', 'ladder-paused') },
    41: { number: 41, state: 'open', body: 'No parent line.', labels: L('slice', 'status:in-progress', 'ladder-paused') },
    90: { number: 90, state: 'open', body: 'Usage limit reached.', labels: L('throttled') },
  };
  const st = await stub({ issues, comments: { 40: [seeded(1, GATE_BOT, heldAttempt)], 41: [seeded(2, GATE_BOT, heldAttempt)] }, failDispatch: 1 });
  try {
    overlay('paused: true\n');
    let r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.ok(r.out.includes('a throttled issue is open'), r.out);
    assert.deepEqual(st.dispatches, []);
    assert.equal(st.failDispatch, 1, 'no dispatch was even tried: that run would die on the limit (REQ-CB-4)');
    delete issues[90];
    // The dispatch is refused once: the record stays, and the sweep fails so the run shows it.
    r = await sweep(st);
    assert.notEqual(r.code, 0);
    assert.deepEqual(st.dispatches, []);
    assert.ok(labelled(st, 40));
    // The next hour: #40 is incident work, so it is resumed though the project is paused; #41 waits for the resume.
    r = await sweep(st);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(st.dispatches, [dispatched(40, { attempt: '2', handoff_run: '300' })]);
    assert.deepEqual([40, 41].map((n) => labelled(st, n)), [false, true]);
    assert.ok(said(r, '#41: held: the project is paused (in-flight, REQ-FLOW-13)'), r.out);
    assert.equal(st.posted.length, 0, 'a resume writes no comment');
  } finally { st.server.close(); }
});

// #2517: the two workflow lines that switch this on, which the team's route can't build (publish's workflow guard,
// #2428), so a bridge PR added them. implement.yml's gate asks with the implementer and --apply, right where #1949's
// question was, and orchestrator.yml's hourly model-free job runs the sweep after the held-plan sweep. The model is
// never given the sweep.
test('#2517: implement.yml\'s gate asks pause-check with --implementer and --apply, and orchestrator.yml runs the held-run sweep in its hourly model-free job, after the held-plan sweep', () => {
  const wf = (f) => fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', f), 'utf8');
  const impl = wf('implement.yml');
  const gateJob = impl.slice(impl.indexOf('\n  gate:\n'), impl.indexOf('\n  source:\n'));
  const ask = 'PROJ_PAUSE=$(node scripts/gates/gate.js pause-check --issue "$ISSUE" --run "attempt=$ATTEMPT pr=$FIX_PR handoff_run=$HANDOFF_RUN retry=$RETRY pauses=$PAUSES" --implementer "$IMPL" --apply)';
  assert.equal(gateJob.split(ask).length, 2, 'the gate job asks once, with the hold and its record');
  const valid = gateJob.indexOf('[[ "$IMPL" =~ ^(');
  assert.ok(valid > 0 && valid < gateJob.indexOf(ask), 'after the implementer is validated: it reaches the record');
  assert.ok(!/gate\.js pause-check(?![^\n]*--apply)/.test(impl), 'no pause-check in implement.yml without --apply');
  const orch = wf('orchestrator.yml');
  const job = orch.slice(orch.indexOf('\n  qa-sweep:\n'));
  const plan = job.indexOf('run: node scripts/gates/gate.js held-plan-sweep');
  const step = '      - if: success() || failure()\n        env: { GITHUB_TOKEN: "${{ github.token }}" }\n        run: node scripts/gates/gate.js held-run-sweep';
  assert.ok(plan > 0 && job.indexOf(step) > plan, 'a step of its own after the held-plan sweep, run even if a step before it failed');
  assert.ok(/permissions: \{[^}]*issues: write[^}]*actions: write/.test(job.slice(0, plan)), 'the job may write the slice and dispatch implement.yml');
  assert.ok(!orch.slice(0, orch.indexOf('\n  qa-sweep:\n')).includes('held-run-sweep'), 'only the model-free job runs it');
  assert.ok(!/--allowedTools "[^"]*held-run-sweep/.test(orch), 'never the model\'s to run');
});
