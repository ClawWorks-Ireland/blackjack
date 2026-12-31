'use strict';
// #1949 (Delmar, 2026-12-14: "stop them properly"): a project is paused by one overlay line, `paused: true`, and
// implement.yml's gate asks `gate.js pause-check` before it starts a run. The decision is lib.js pauseDecision. This
// file tests the readers, the decision and the command against a local GitHub API stub (no network, no gh), with an
// overlay of its own, so it runs the same in a rendered project and from the template's root.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const G = require('./lib.js');

const BASE = 'project: P\nrepo: o/r\nautonomy_level: 0\n';
// What the orchestrator's dispatch of a Planned slice gives implement.yml: attempt 1 and nothing else set.
const NEW = 'attempt=1 pr= handoff_run= retry=0 pauses=0';
const PLANNED = ['slice', 'status:planned'];
const d = (o) => { const r = G.pauseDecision(o); return `${r.start} ${r.reason}`; };

test('#1949: the pause line of the overlay reads as true, false or invalid, never as a guess', () => {
  assert.equal(G.pauseSetting(BASE), 'false', 'no line: not paused');
  assert.equal(G.pauseSetting(''), 'false');
  assert.equal(G.pauseSetting(null), 'false');
  assert.equal(G.pauseSetting(`${BASE}paused: false\n`), 'false');
  assert.equal(G.pauseSetting(`${BASE}paused: true\n`), 'true');
  assert.equal(G.pauseSetting(`${BASE}paused: true   # Delmar, 2026-12-16: paused this month\nwip_limit: 3\n`), 'true');
  assert.equal(G.pauseSetting(`${BASE}paused: false   # resumed\n`), 'false');
  assert.equal(G.pauseSetting('paused: true\r\nwip_limit: 3\r\n'), 'true', 'a file saved with CRLF');
  assert.equal(G.pauseSetting('paused:true'), 'true');
  assert.equal(G.pauseSetting('paused: true  '), 'true');
  // Anything else that starts with the word is a pause line nobody can read: invalid, which the gate holds on.
  for (const bad of ['paused: yes', 'paused: True', 'paused:', 'paused: "true"', 'Paused: true', ' paused: true', 'paused : true', 'PAUSED: false',
    'paused: true#x', 'paused: true false', 'paused: 1', 'paused: true\npaused: false', 'paused: false\npaused: false']) {
    assert.equal(G.pauseSetting(`${BASE}${bad}\n`), 'invalid', JSON.stringify(bad));
  }
  // Not a pause line at all.
  for (const other of ['# paused: true', 'implementer_notes: the team is paused: true story', '  - paused: true', 'paused_since: 2026-12-16', 'unpaused: true']) {
    assert.equal(G.pauseSetting(`${BASE}${other}\n`), 'false', JSON.stringify(other));
  }
});

test('#1949: the dispatch inputs are read strictly, and inputs that cannot be read are never in flight', () => {
  assert.deepEqual(G.pauseRunInputs(NEW), { attempt: '1', pr: '', handoff_run: '', retry: '0', pauses: '0' });
  assert.deepEqual(G.pauseRunInputs('attempt=2 pr=57 handoff_run=123 retry=1 pauses=1'), { attempt: '2', pr: '57', handoff_run: '123', retry: '1', pauses: '1' });
  assert.deepEqual(G.pauseRunInputs('  pauses=0 retry=0 handoff_run= pr= attempt=1 '), { attempt: '1', pr: '', handoff_run: '', retry: '0', pauses: '0' }, 'in any order');
  for (const bad of [undefined, null, true, 7, '', 'attempt=1', 'attempt=1 pr= handoff_run= retry=0', 'attempt=3 pr= handoff_run= retry=0 pauses=0',
    'attempt=1 pr=x handoff_run= retry=0 pauses=0', 'attempt=1 pr= handoff_run=1;rm retry=0 pauses=0', 'attempt=1 pr= handoff_run= retry=2 pauses=0',
    'attempt=1 pr= handoff_run= retry=0 pauses=100', `${NEW} attempt=2`, `${NEW} implementer=claude`, `${NEW} x`, `${NEW} =1`]) {
    assert.equal(G.pauseRunInputs(bad), null, String(JSON.stringify(bad)));
  }
});

test('#1949: a slice names its parent on a Part of line', () => {
  assert.equal(G.sliceParent('Part of #48\nFiles: `a.js`'), 48);
  assert.equal(G.sliceParent('Intro\nPart of #7: the import\nPart of #9'), 7, 'the first one');
  for (const none of ['', null, 'no parent', 'see Part of #48', 'part of #48', 'Part of #12345678', 'Part of 48']) {
    assert.equal(G.sliceParent(none), null, String(JSON.stringify(none)));
  }
});

test('#1949: a paused project starts no new slice; work in flight, incidents and security go on', () => {
  // Not paused: everything starts, whatever else is true.
  assert.equal(d({ setting: 'false', run: NEW, labels: PLANNED }), 'true not-paused');
  assert.equal(d({ setting: 'false' }), 'true not-paused');
  // Paused: a Planned slice, dispatched as the orchestrator dispatches a new one, is held.
  assert.equal(d({ setting: 'true', run: NEW, labels: PLANNED }), 'false paused');
  assert.equal(d({ setting: 'true', run: NEW, labels: [{ name: 'slice' }, { name: 'status:planned' }] }), 'false paused', 'the label objects of the API');
  assert.equal(d({ setting: 'true', run: NEW }), 'false paused', 'before the slice is read');
  // In flight by the inputs of the run: a fix round, a second attempt, a hand-off, an infra retry, a resumed pause.
  for (const run of ['attempt=1 pr=57 handoff_run= retry=0 pauses=0', 'attempt=2 pr= handoff_run= retry=0 pauses=0', 'attempt=1 pr= handoff_run=300 retry=0 pauses=0',
    'attempt=1 pr= handoff_run= retry=1 pauses=0', 'attempt=1 pr= handoff_run= retry=0 pauses=1']) {
    assert.equal(d({ setting: 'true', run, labels: PLANNED }), 'true in-flight', run);
  }
  // In flight by the state of the slice.
  assert.equal(d({ setting: 'true', run: NEW, labels: ['slice', 'status:in-progress'] }), 'true in-flight');
  assert.equal(d({ setting: 'true', run: NEW, labels: [{ name: 'ladder-paused' }] }), 'true in-flight');
  // Exempt: the slice of an incident or a security finding, by its own label or the label of its parent.
  assert.equal(d({ setting: 'true', run: NEW, labels: ['slice', 'status:planned', 'incident'] }), 'true exempt');
  assert.equal(d({ setting: 'true', run: NEW, labels: PLANNED, parentLabels: [{ name: 'security' }] }), 'true exempt');
  assert.equal(d({ setting: 'true', run: NEW, labels: PLANNED, parentLabels: ['bug', 'enhancement'] }), 'false paused');
  assert.equal(d({ setting: 'true', run: NEW, labels: ['status:planned', 'incident-followup', 'security-review'] }), 'false paused', 'only the exact labels');
  // Inputs that cannot be read are those of a new slice. A pause line that cannot be read holds too, under its own
  // reason. Neither stops work in flight.
  assert.equal(d({ setting: 'true', run: 'attempt=2', labels: PLANNED }), 'false paused');
  assert.equal(d({ setting: 'true', run: true, labels: PLANNED }), 'false paused');
  assert.equal(d({ setting: 'invalid', run: NEW, labels: PLANNED }), 'false pause-line-invalid');
  assert.equal(d({ setting: undefined, run: NEW, labels: PLANNED }), 'false pause-line-invalid', 'anything but an exact false holds');
  assert.equal(d({ setting: 'invalid', run: NEW, labels: ['status:in-progress'] }), 'true in-flight');
  assert.equal(d({ setting: 'invalid', run: NEW, labels: ['incident'] }), 'true exempt');
  for (const o of [{ setting: 'false' }, { setting: 'true', run: NEW }, { setting: 'invalid' }, { setting: 'true', labels: ['incident'] }, { setting: 'true', labels: ['ladder-paused'] }]) {
    assert.ok(G.PAUSE_REASONS.includes(G.pauseDecision(o).reason));
  }
});

test('#1949 design round 1: a first attempt that a usage limit paused is resumed with the inputs of a new slice, and still goes on', () => {
  // The finding, replayed through the ladder's own code. Slice #12 was dispatched before the pause: the gate set
  // status:in-progress and the claude job started. A usage limit hit, and the run left no artifact.
  const next = G.nextRung('claude', 1, { job: 'failure', retry: 0, run: '300', hasArtifact: false, throttled: true, pauses: 0 });
  assert.deepEqual(next, { paused: true, implementer: 'claude', attempt: 1, handoffRun: '', retry: 0, pauses: 0 });
  // implement.yml's ladder step writes this marker and adds ladder-paused.
  const marker = `<!-- ladder-resume: implementer=${next.implementer} attempt=${next.attempt} handoff_run=${next.handoffRun} retry=${next.retry} pr= pauses=${next.pauses} -->`;
  assert.equal(marker, '<!-- ladder-resume: implementer=claude attempt=1 handoff_run= retry=0 pr= pauses=0 -->');
  // gate.js ladder-resume dispatches implement.yml with these inputs and takes ladder-paused off.
  const r = G.parseLadderResume([{ user: { login: 'github-actions[bot]' }, created_at: '2026-12-14T10:00:00Z', body: `${marker}\nROLE: Ladder (A0)   ITEM: #12   RESULT: blocked` }]);
  assert.deepEqual(r, { implementer: 'claude', attempt: '1', handoff_run: '', retry: '0', pr: '', pauses: '0' });
  const run = `attempt=${r.attempt} pr=${r.pr} handoff_run=${r.handoff_run} retry=${r.retry} pauses=${r.pauses}`;
  assert.equal(run, NEW, 'exactly the inputs of a new slice: the inputs alone cannot tell');
  // The state of the slice can: it is In progress, with ladder-paused already off. Held here, nothing would restart it.
  assert.equal(d({ setting: 'true', run, labels: ['slice', 'impl:claude', 'status:in-progress'] }), 'true in-flight');
  // A slice the throttle stopped at the gate never started: still Planned, it waits for the resume like any new slice.
  assert.equal(d({ setting: 'true', run, labels: ['slice', 'impl:claude', 'status:planned'] }), 'false paused');
});

const POLICY = fs.mkdtempSync(path.join(os.tmpdir(), 'pause-check-policy-'));   // removed below: /tmp in WSL is RAM
fs.mkdirSync(path.join(POLICY, '.agents'));
const overlay = (extra = '') => fs.writeFileSync(path.join(POLICY, '.agents', 'PROJECT.md'), `${BASE}${extra}`);
test.after(() => fs.rmSync(POLICY, { recursive: true, force: true }));

const L = (...names) => names.map((name) => ({ name }));
// The stub's issues by number: an issue, or the HTTP status to answer with. Anything else is a 404.
const ISSUES = {
  3: { number: 3, body: 'The feature.', labels: L('enhancement') },
  4: { number: 4, body: 'main-guard reverted a commit.', labels: L('incident') },
  12: { number: 12, body: 'Part of #3\nFiles: `engine/a.js`', labels: L('slice', 'status:planned') },
  13: { number: 13, body: 'Part of #3\nFiles: `engine/b.js`', labels: L('slice', 'status:in-progress') },
  14: { number: 14, body: 'Part of #4\nFiles: `engine/c.js`', labels: L('slice', 'status:planned') },
  15: { number: 15, body: 'Part of #99\nFiles: `engine/d.js`', labels: L('slice', 'status:planned') },
  16: { number: 16, body: 'Files: `engine/e.js`', labels: L('slice', 'status:planned', 'security') },
  17: 403,
  18: { number: 18, body: 'Part of #19\nFiles: `engine/f.js`', labels: L('slice', 'status:planned') },
  19: 403,
};

/** A GitHub API stub for repo o/r that answers issue reads from `issues` and keeps every request as `METHOD path`. */
function stub(issues) {
  const reqs = [];
  const prefix = '/repos/o/r/issues/';
  const server = http.createServer((req, res) => {
    req.on('data', () => {}).on('end', () => {
      const url = req.url.split('?')[0];
      reqs.push(`${req.method} ${url}`);
      const n = url.startsWith(prefix) ? url.slice(prefix.length) : '';
      const it = req.method === 'GET' && Object.prototype.hasOwnProperty.call(issues, n) ? issues[n] : 404;
      const code = typeof it === 'number' ? it : 200;
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(code === 200 ? it : { message: 'not stubbed' }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, reqs, port: server.address().port })));
}

/** Runs `gate.js pause-check` with the overlay in POLICY; resolves to { code, out }, out being its stdout. */
function gate(port, ...args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'gate.js'), 'pause-check', ...args], {
      env: { PATH: process.env.PATH, GITHUB_API_URL: `http://127.0.0.1:${port}`, GITHUB_TOKEN: 'x', GITHUB_REPOSITORY: 'o/r', GATE_POLICY_DIR: POLICY },
    });
    let out = '';
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.resume();
    p.on('close', (code) => resolve({ code, out: out.trim() }));
  });
}

test('#1949: gate.js pause-check holds a new slice of a paused project and writes nothing', async () => {
  overlay('paused: true   # Delmar, 2026-12-16\n');
  const s = await stub(ISSUES);
  try {
    const run = (n, inputs = NEW) => gate(s.port, '--issue', String(n), '--run', inputs);
    assert.deepEqual(await run(12), { code: 0, out: 'start=false reason=paused' });
    assert.deepEqual(s.reqs, ['GET /repos/o/r/issues/12', 'GET /repos/o/r/issues/3'], 'the slice, then its parent: reads only');
    assert.deepEqual(await run(13), { code: 0, out: 'start=true reason=in-flight' }, 'already In progress (design round 1)');
    assert.deepEqual(await run(14), { code: 0, out: 'start=true reason=exempt' }, 'the slice of an incident');
    assert.deepEqual(await run(16), { code: 0, out: 'start=true reason=exempt' }, 'a security slice');
    assert.deepEqual(await run(15), { code: 0, out: 'start=false reason=paused' }, 'a parent that is not there exempts nothing');
    // In flight by its inputs: answered with no API call.
    const before = s.reqs.length;
    assert.deepEqual(await run(12, 'attempt=1 pr=57 handoff_run= retry=0 pauses=0'), { code: 0, out: 'start=true reason=in-flight' });
    assert.deepEqual(await run(12, 'attempt=2 pr= handoff_run=300 retry=0 pauses=0'), { code: 0, out: 'start=true reason=in-flight' });
    assert.equal(s.reqs.length, before);
    // A read that fails is never an answer: the command fails, so the gate job fails and nothing starts.
    for (const n of [17, 18]) {
      const r = await run(n);
      assert.notEqual(r.code, 0, `#${n}`);
      assert.equal(r.out, '', `#${n}`);
    }
    // Inputs the gate cannot read are those of a new slice, and a bad issue argument is refused.
    assert.deepEqual(await gate(s.port, '--issue', '12'), { code: 0, out: 'start=false reason=paused' });
    assert.notEqual((await gate(s.port, '--issue', 'abc', '--run', NEW)).code, 0);
    assert.ok(s.reqs.every((q) => q.startsWith('GET ')), 'pause-check never writes');
  } finally { s.server.close(); }
});

test('#1949: a project that is not paused starts everything with no API call, and a pause line nobody can read holds', async () => {
  const s = await stub(ISSUES);
  try {
    // Resuming is the line set to false (or taken out), and nothing else.
    for (const extra of ['', 'paused: false\n', 'paused: false   # resumed 2026-12-20\n']) {
      overlay(extra);
      assert.deepEqual(await gate(s.port, '--issue', '12', '--run', NEW), { code: 0, out: 'start=true reason=not-paused' }, JSON.stringify(extra));
    }
    assert.deepEqual(s.reqs, []);
    // render.js refuses to render such a line, so this is the backstop: it holds a new slice, and work in flight goes on.
    overlay('paused: yes\n');
    assert.deepEqual(await gate(s.port, '--issue', '12', '--run', NEW), { code: 0, out: 'start=false reason=pause-line-invalid' });
    assert.deepEqual(await gate(s.port, '--issue', '13', '--run', NEW), { code: 0, out: 'start=true reason=in-flight' });
  } finally { s.server.close(); }
});

test('#1949: the gate of implement.yml asks pause-check first, and anything but start=true starts nothing', () => {
  const wf = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'implement.yml'), 'utf8');
  const gateJob = wf.slice(wf.indexOf('\n  gate:\n'), wf.indexOf('\n  source:\n'));
  const at = (s) => { const i = gateJob.indexOf(s); assert.ok(i > 0, `the gate job has: ${s}`); return i; };
  const ask = at('PROJ_PAUSE=$(node scripts/gates/gate.js pause-check --issue "$ISSUE" --run "attempt=$ATTEMPT pr=$FIX_PR handoff_run=$HANDOFF_RUN retry=$RETRY pauses=$PAUSES" --implementer "$IMPL" --apply)');   // #2517 added the hold's two flags
  // After the inputs are validated (they reach this shell), and before anything that writes or starts.
  assert.ok(at('Validate dispatch inputs') < ask);
  for (const later of ['gate.js slice-check', '--label throttled', 'ladder-paused', 'echo "go=true"', '--add-label status:in-progress']) {
    assert.ok(ask < at(later), later);
  }
  const hold = at('case "$PROJ_PAUSE" in "start=true "*) ;; *)');
  assert.ok(ask < hold && hold < at('gate.js slice-check'));
  const line = gateJob.slice(hold, gateJob.indexOf('\n', hold));
  assert.ok(line.includes('*) echo "::notice::') && line.endsWith('; echo "go=false" >> "$GITHUB_OUTPUT"; exit 0 ;; esac'), line);
});
