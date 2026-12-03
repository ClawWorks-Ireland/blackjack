import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAMES = [
  'cardValue', 'handValue', 'isBlackjack', 'isSoft', 'recommend', 'basicStrategy', 'insuranceAdvice',
  'tagOf', 'trueCount', 'runningCount', 'suggestedBet', 'settle', 'dealerShouldHit', 'dealerPlay', 'shuffle',
  // The old package's rule names (extension/IMPORT.md).
  'handTotal', 'betSizing', 'HiLoCounter',
];
const ALT = NAMES.join('|');
const PATTERNS = [
  [new RegExp(`\\bfunction\\s*\\*?\\s*(${ALT})\\b`), 'declares'],
  [new RegExp(`\\b(${ALT})\\s*[:=]\\s*(async\\s+)?function\\b`), 'assigns a function to'],
  [new RegExp(`\\b(${ALT})\\s*[:=]\\s*(async\\s*)?(\\([^)]*\\)|[\\w$]+)\\s*=>`), 'assigns an arrow function to'],
  [new RegExp(`^\\s*(async\\s+)?(static\\s+)?(${ALT})\\s*\\([^)]*\\)\\s*\\{`, 'm'), 'defines a method named'],
  [new RegExp(`\\bclass\\s+(${ALT})\\b`), 'declares a class'],
];

/** The reasons a source text breaks the no-rules rule. */
function ruleFindings(text) {
  const found = [];
  if (/\bMath\.random\b/.test(text)) found.push('calls Math.random');
  for (const [re, what] of PATTERNS) {
    const m = text.match(re);
    if (m) found.push(`${what} ${m[m.length - 1] && NAMES.includes(m[m.length - 1]) ? m[m.length - 1] : m.find((g) => NAMES.includes(g))}`);
  }
  return found;
}

const EXEMPT = ['engine', 'scripts', 'tests'].map((d) => path.join(EXT, d) + path.sep);
EXEMPT.push(path.join(EXT, 'advice.js'));

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (EXEMPT.some((x) => x === p || p.startsWith(x))) return [];
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(p);
    return /\.m?js$/.test(e.name) ? [p] : [];
  });
}

test('the checker flags rule code', () => {
  assert.notDeepEqual(ruleFindings('function handValue(cards) {}'), []);
  assert.notDeepEqual(ruleFindings('const trueCount = (r, d) => r / d'), []);
  assert.notDeepEqual(ruleFindings('settle(hand) {'), []);
  assert.notDeepEqual(ruleFindings('Math.random()'), []);
  assert.notDeepEqual(ruleFindings('class HiLoCounter {'), []);
  assert.notDeepEqual(ruleFindings('function handTotal(cards) {}'), []);
  assert.deepEqual(ruleFindings("import { advise } from './advice.js'"), []);
});

test('no extension file outside the engine copy computes rules', () => {
  for (const file of walk(EXT)) {
    assert.deepEqual(ruleFindings(fs.readFileSync(file, 'utf8')), [], path.relative(EXT, file));
  }
  const advice = path.join(EXT, 'advice.js');
  if (fs.existsSync(advice)) {
    assert.match(fs.readFileSync(advice, 'utf8'), /from\s+['"]\.\/engine\/index\.js['"]/);
  }
});
