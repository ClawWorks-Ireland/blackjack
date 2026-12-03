import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'sidepanel');
const read = (name) => fs.readFileSync(path.join(DIR, name), 'utf8');
const html = read('sidepanel.html');
const css = read('sidepanel.css');
const js = read('sidepanel.js');

/** The first `<tag …>` in the page whose attribute `attr` equals `value`. */
function tagWith(tag, attr, value) {
  const tags = html.match(new RegExp(`<${tag}\\b[^>]*>`, 'g')) ?? [];
  return tags.find((t) => new RegExp(`\\b${attr}\\s*=\\s*["']${value}["']`).test(t));
}

test('the page loads its own files', () => {
  assert.ok(tagWith('link', 'href', 'sidepanel.css'), 'links sidepanel.css');
  assert.match(tagWith('link', 'href', 'sidepanel.css'), /rel\s*=\s*["']stylesheet["']/);
  const script = tagWith('script', 'src', 'sidepanel.js');
  assert.ok(script, 'loads sidepanel.js');
  assert.match(script, /type\s*=\s*["']module["']/);
  assert.ok(fs.existsSync(path.join(DIR, 'sidepanel.css')));
  assert.ok(fs.existsSync(path.join(DIR, 'sidepanel.js')));
  assert.doesNotMatch(html, /https?:\/\//, 'the page loads nothing from the network');
  assert.doesNotMatch(css, /https?:\/\//);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline event handlers');
  for (const s of html.match(/<script\b[^>]*>/g)) assert.match(s, /\bsrc\s*=/, 'no inline scripts');
  assert.doesNotMatch(html, /<script\b[^>]*>\s*[^<\s]/, 'no script bodies');
});

test('every element the script uses is on the page', () => {
  const used = [
    ...[...js.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]),
    ...[...js.matchAll(/querySelector\(\s*['"]#([\w-]+)['"]\s*\)/g)].map((m) => m[1]),
  ];
  assert.ok(used.length >= 10, `the script looks up its elements (found ${used.length})`);
  for (const id of used) {
    assert.match(html, new RegExp(`\\bid\\s*=\\s*["']${id}["']`), `#${id} is on the page`);
  }
});

test('every view class has a style', () => {
  const classes = [
    'phase-idle', 'phase-betting', 'phase-dealing', 'phase-resolved',
    'action-hit', 'action-stand', 'action-double', 'action-split', 'action-surrender', 'action-none',
    'positive', 'negative', 'neutral',
  ];
  for (const c of classes) {
    assert.match(css, new RegExp(`\\.${c}(?![\\w-])`), `.${c} has a rule`);
  }
  for (const old of ['action-H', 'action-S', 'action-D', 'action-SP']) {
    assert.doesNotMatch(css, new RegExp(`\\.${old}(?![\\w-])`), `.${old} is gone`);
  }
});

test('the script never writes HTML', () => {
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML/);
});
