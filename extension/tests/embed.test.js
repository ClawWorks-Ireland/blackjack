import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, sources, check } from '../scripts/embed-engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('the extension embeds the current engine', () => {
  const out = render();
  assert.ok(Object.keys(out).length >= 6);
  for (const [rel, text] of Object.entries(out)) {
    assert.equal(fs.readFileSync(path.join(ROOT, rel), 'utf8'), text, rel);
  }
});

test('the check passes on the tree', () => {
  assert.deepEqual(check(), []);
});

test('a copy edited by hand fails the check', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'embed-'));
  try {
    fs.cpSync(path.join(ROOT, 'engine'), path.join(tmp, 'engine'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'web'));
    fs.copyFileSync(path.join(ROOT, 'web', 'index.html'), path.join(tmp, 'web', 'index.html'));
    fs.cpSync(path.join(ROOT, 'extension'), path.join(tmp, 'extension'), { recursive: true });
    assert.deepEqual(check(tmp), []);
    fs.appendFileSync(path.join(tmp, 'extension', 'engine', 'strategy.js'), '// edited\n');
    assert.deepEqual(check(tmp), ['extension/engine/strategy.js']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('the engine index loads dependencies first', async () => {
  const s = sources();
  const at = (f) => s.indexOf(`engine/${f}`);
  assert.ok(at('sidebets.js') >= 0 && at('sidebets.js') < at('blackjack.js'));
  assert.ok(at('blackjack.js') < at('strategy.js'));
  assert.ok(at('blackjack.js') < at('counting.js'));
  const { BlackjackStrategy } = await import('../engine/index.js');
  assert.equal(typeof BlackjackStrategy.recommend, 'function');
});
