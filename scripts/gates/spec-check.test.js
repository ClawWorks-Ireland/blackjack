'use strict';
// #1439: a spec approval settled by the console's ask default starts the planner at every autonomy level, once per
// default, by code. Replays finance-insights #9: Level 0, `spec-approved` already on the issue, the default posted
// days ago, never planned. gate.js against a local GitHub API stub; no network, no gh.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const G = require('./lib.js');

const OWNER = G.OWNER;
const BOT = { login: 'github-actions[bot]' };
const POLICY = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-check-policy-'));
fs.mkdirSync(path.join(POLICY, '.agents'));
const overlay = (extra = '') => fs.writeFileSync(path.join(POLICY, '.agents', 'PROJECT.md'), `autonomy_level: 0\nask_default_hours: 48\nask_default_scope: all\n${extra}`);
test.after(() => fs.rmSync(POLICY, { recursive: true, force: true }));

const c = (id, login, body) => ({ id, user: { login }, body });
const SPEC = c(1, 'clawworks-spec-writer[bot]', '## Spec\nTIER: 2\nThe import.');
const ASK = c(2, 'clawworks-orchestrator[bot]', `NEXT: @${OWNER}, approve the spec? (A, recommended) yes\nDEFAULT-CHOICE: approve-spec`);
const DFLT = c(3, 'clawworks-console[bot]', '<!-- ask-default:2 choice:approve-spec -->\n**No answer** within 48 h.\n\n_(Posted by the console: ask default.)_');

/** One issue (#9) with `labels` and `comments`; records comments posted and dispatches. */
function stub({ labels = ['spec-approved'], comments = [SPEC, ASK, DFLT], failDispatch = 0 } = {}) {
  const st = { comments: { 9: comments.slice() }, nextId: 100, dispatches: [], failDispatch };
  const issue = { number: 9, labels: labels.map((name) => ({ name })) };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      const b = body ? JSON.parse(body) : null;
      const u = new URL(req.url, 'http://x'); const p = u.pathname.replace(/^\/repos\/o\/r/, ''); const page = u.searchParams.get('page');
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
      const list = (a) => send(200, page && page !== '1' ? [] : a);
      let m;
      if (req.method === 'GET' && p === '/issues') return list(u.searchParams.get('labels') === 'spec-approved' && issue.labels.some((l) => l.name === 'spec-approved') ? [issue, { number: 50, pull_request: {}, labels: issue.labels }] : []);
      if (req.method === 'GET' && p === '/issues/9') return send(200, issue);
      if ((m = /^\/issues\/(\d+)\/comments$/.exec(p))) {
        const n = m[1]; st.comments[n] = st.comments[n] || [];
        if (req.method === 'GET') return list(st.comments[n]);
        const x = { id: st.nextId++, user: BOT, body: b.body }; st.comments[n].push(x); return send(201, x);
      }
      if ((m = /^\/issues\/comments\/(\d+)$/.exec(p)) && req.method === 'DELETE') {
        for (const k of Object.keys(st.comments)) st.comments[k] = st.comments[k].filter((x) => x.id !== Number(m[1]));
        return send(204);
      }
      if ((m = /^\/actions\/workflows\/(.+)\/dispatches$/.exec(p))) {
        if (st.failDispatch > 0) { st.failDispatch--; return send(422, { message: 'dispatch refused' }); }
        st.dispatches.push({ workflow: m[1], inputs: b.inputs }); return send(204);
      }
      return send(404, { message: `not stubbed: ${req.method} ${p}` });
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => { st.port = server.address().port; st.server = server; resolve(st); }));
}

function gate(st, args) {
  return new Promise((resolve) => {
    const p = spawn('node', [path.join(__dirname, 'gate.js'), ...args], {
      cwd: path.join(__dirname, '..', '..'),
      env: { PATH: process.env.PATH, GITHUB_API_URL: `http://127.0.0.1:${st.port}`, GITHUB_TOKEN: 'x', GITHUB_REPOSITORY: 'o/r', GATE_POLICY_DIR: POLICY },
    });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out: out.trim() }));
  });
}
const claims = (st) => st.comments[9].filter((x) => x.user.login === 'github-actions[bot]' && x.body.startsWith('<!-- default-plan:2 -->'));

test('#1439 replay of finance-insights #9: the hourly sweep plans a stuck defaulted approval once, with no model step', async () => {
  overlay();
  const st = await stub();
  try {
    const r1 = await gate(st, ['default-plan-sweep']);
    assert.equal(r1.code, 0, r1.out);
    assert.deepEqual(st.dispatches, [{ workflow: 'spec-plan.yml', inputs: { issue: '9', role: 'plan' } }], 'the PR in the list is skipped');
    assert.equal(claims(st).length, 1);
    // the next sweep (the planner may still be running, with no slices yet) starts nothing
    assert.equal((await gate(st, ['default-plan-sweep'])).code, 0);
    assert.equal(st.dispatches.length, 1, 'exactly one planner run per default');
    // nor does the orchestrator re-adding the label: spec-plan's route claim refuses a claimed default
    assert.match((await gate(st, ['spec-check', '--issue', '9', '--default-only', '--claim'])).out, /^ok=false/m);
    assert.equal(claims(st).length, 1);
  } finally { st.server.close(); }
});

test('#1439: spec-plan\'s route claims the default on the label, so the sweep never starts it again', async () => {
  overlay();
  const st = await stub();
  try {
    assert.match((await gate(st, ['spec-check', '--issue', '9', '--default-only', '--claim'])).out, /^ok=true/m);
    assert.equal(claims(st).length, 1, 'the claim is posted before the planner starts');
    assert.equal((await gate(st, ['default-plan-sweep'])).code, 0);
    assert.equal(st.dispatches.length, 0);
  } finally { st.server.close(); }
});

test('#1439: a dispatch that fails leaves no claim, and the next sweep starts it', async () => {
  overlay();
  const st = await stub({ failDispatch: 1 });
  try {
    assert.notEqual((await gate(st, ['default-plan-sweep'])).code, 0);
    assert.equal(claims(st).length, 0);
    assert.equal((await gate(st, ['default-plan-sweep'])).code, 0);
    assert.equal(st.dispatches.length, 1);
  } finally { st.server.close(); }
});

test('#1439: --default-only counts only the ask default; the TIER path still passes the plain check', async () => {
  overlay();
  const tier1 = c(1, 'clawworks-spec-writer[bot]', '## Spec\nTIER: 1');
  const st = await stub({ comments: [tier1] });
  try {
    assert.match((await gate(st, ['spec-check', '--issue', '9', '--default-only'])).out, /^ok=false/m);
    assert.match((await gate(st, ['spec-check', '--issue', '9'])).out, /^ok=true/m);
    assert.equal((await gate(st, ['default-plan-sweep'])).code, 0);
    assert.equal(st.dispatches.length, 0, 'no default, no sweep run');
  } finally { st.server.close(); }
});

for (const [name, labels, extra] of [
  ['defaults switched off', ['spec-approved'], 'ask_default_hours: 0\n'],
  ['needs-human', ['spec-approved', 'needs-human'], ''],
  ['security', ['spec-approved', 'security'], ''],
]) {
  test(`#1439: no default plan when ${name}`, async () => {
    fs.writeFileSync(path.join(POLICY, '.agents', 'PROJECT.md'), `autonomy_level: 0\n${extra || 'ask_default_hours: 48\n'}ask_default_scope: all\n`);
    const st = await stub({ labels });
    try {
      assert.match((await gate(st, ['spec-check', '--issue', '9', '--default-only', '--claim'])).out, /^ok=false/m);
      assert.equal((await gate(st, ['default-plan-sweep'])).code, 0);
      assert.equal(st.dispatches.length, 0);
      assert.equal(claims(st).length, 0);
    } finally { st.server.close(); }
  });
}

test('#1439: spec-plan routes the orchestrator\'s spec-approved through the default claim at every level', () => {
  const wf = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'spec-plan.yml'), 'utf8');
  const route = wf.slice(wf.indexOf('spec-approved)'), wf.indexOf('esac'));
  const claim = route.indexOf('spec-check --issue "$ISSUE" --default-only --claim');
  assert.ok(claim > 0, 'the claim line');
  assert.ok(claim < route.indexOf('"$LEVEL" -ge 3'), 'before, and outside, the Level 2/3 check');
  const orch = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'orchestrator.yml'), 'utf8');
  assert.match(orch, /run: node scripts\/gates\/gate\.js default-plan-sweep/);
});
