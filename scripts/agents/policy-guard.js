#!/usr/bin/env node
'use strict';
/**
 * PreToolUse hook for implementer sessions (spec §8.1 .claude/settings.json,
 * "block policy-file edits from implementer sessions"). Exit 2 blocks the tool
 * call and shows the reason to the model. A deterministic diff check in
 * implement.yml backs this up: a slice whose diff touches a policy path is
 * rejected even if a tool slipped past this hook.
 */
const POLICY = [/^CLAUDE\.md$/, /^REVIEW\.md$/, /^RISK\.md$/, /^CODEOWNERS$/, /^\.agents\//, /^\.claude\//, /^\.github\//,
  /^scripts\/gates\//, /^scripts\/rollback$/, /^scripts\/agents\//, /^evals\//];
const isPolicy = (p) => POLICY.some((re) => re.test(p));
// Runner credentials, Claude config and process memory are never readable by a model (REQ-CFG-3).
// Defence in depth: test runs on the code runners execute repo code that could read these anyway,
// which is why no App key ever lives on those runners. The check works on resolved paths, not on
// raw text: words are split like a shell does, `cd` is followed, `~`/`$HOME` are expanded and
// `..` is resolved, so `../../proc/self/environ` and `/tmp/../proc` are caught while code text
// such as `this.credentials` or a quoted regex `'.*foo'` is not.
const fs = require('fs');
const path = require('path');
const os = require('os');
const JOB = process.env.GUARD_MODE === 'job';
const HOME = process.env.HOME || os.homedir();
const RUNNER_FILES = ['.credentials', '.credentials_rsaparams', '.runner', '.env'];
const LIT_DOLLAR = '\u0000';   // a $ inside single quotes: literal text, never an expansion
const EXPANSION = /\$/;   // after $HOME/$PWD/$OLDPWD are expanded, any $ left ($X, $1, $@, $'…', $"…") is unknown: refuse
// Commands that re-read a string as a new command line or run inline code: the guard can't see inside them.
const REPARSERS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'eval', 'exec', 'source', '.', 'xargs', 'env',
  'nice', 'setsid', 'stdbuf', 'command', 'builtin', 'awk', 'gawk', 'perl', 'python', 'python3', 'ruby', 'php', 'lua', 'tclsh', 'script',
  'printf', 'read', 'declare', 'typeset', 'export', 'local', 'let', 'readarray', 'mapfile']);
// Inline code for node-like runtimes only: -e/-p/--eval/--print. Config and loader flags (-c, -r,
// --import) name files, so `npx jest -c x` or `node --import tsx --test` are fine (template#12 review).
const INLINE_CODE = /^(?:-e|-p|-pe|--eval|--print)(?:=|$)/;
const NODE_LIKE = /^(?:node|nodejs|deno|bun|tsx|ts-node)$/;
// A shell or Python given a project file to run (`sh scripts/test.sh`, `venv/bin/python -m pytest`)
// reads no code from the command line, but every one was refused as a re-parser: 59 of SecurityClaw's
// implementer's 71 refused calls a day were its own test_tools (template#263). #392 and #516 let them
// through by parsing a shell or Python anywhere in a line, and nine review rounds each found a new way
// to hide inline code from that parse (an option value or a redirect's fd number read as the file,
// a pipe into a group, `set -a`, `pylint --init-hook`). So this accepts only a whole command of one
// fixed shape, which leaves nothing to parse around: the interpreter, a few value-less options, then a
// regular file inside the project or `-m` an allowed module, then plain words. No separator, pipe,
// redirect (but a trailing `2>&1`), assignment, $, backtick, glob or `~` anywhere; anything else stays a
// re-parser. Env from an earlier Bash call doesn't carry over (each runs in a new shell), so `set -a`
// or `export` elsewhere can't reach it. A project file can do anything, but so can the tests it runs:
// the guard is about code the model hides in the command line (REQ-CFG-3).
const PLAIN_WORD = /^(?:[\w./=:@,+%-]|'[^'\n]*'|"[^"$`\\!\n]*")+$/;   // unquoted safe chars, or quotes with nothing to expand
const RUN_SHELL = /^(?:sh|bash|dash)$/;
const RUN_SHELL_OPTS = /^-[eux]+$/;   // errexit, nounset, xtrace: no value, no stdin, no inline code
const RUN_PYTHON = /^python(?:3(?:\.\d+)?)?$/;
const RUN_PY_OPTS = /^-[BEIsuq]+$/;   // no value and no code; c, i, m-glued, W, X and the rest refuse
// `-m` only for modules that can't run code or a program given on the command line. Left out: timeit,
// pdb, code, cProfile, trace, runpy, coverage (`coverage run -m timeit '…'`), pylint (`--init-hook=code`,
// #516 review). unittest (`-m unittest os.environ.copy` calls the name and prints what it returns) runs only in
// the project-test shapes unittestRun checks (#1757).
// Each kept module's options were checked for one that names code or a program to run (#1049 review):
// pip's `config edit --editor 'sh -c …'` runs a shell string, so pip is held to PIP_SUBCOMMANDS, right
// after `pip`, and an `--editor` word refuses anywhere; mypy's `--python-executable` runs the program
// it's given, so it refuses (with its argparse abbreviations). The rest only name modules or files:
// pytest's `-p` and `--pdbcls` import a module by name, flake8's and isort's plugins are installed
// packages, ruff's `--config` is TOML, mypy's plugins come from its config file; black and venv have none.
const RUN_MODULES = new Set(['pytest', 'pip', 'venv', 'mypy', 'ruff', 'black', 'flake8', 'isort']);
const PIP_SUBCOMMANDS = new Set(['install', 'list', 'show', 'freeze', 'check']);   // none takes an editor or a program
// unittest only in shapes that name project tests (template#1757: finance-insights' test_command,
// `python3 -m unittest discover -s tests -t .`, was 47 of its implementer's 53 refusals a day). Its danger is a test
// name: loadTestsFromName calls a callable it reaches and prints any other object it can't run (`os.environ.copy`,
// `tests.test_x.os.environ`). So `discover` takes only project folders, and a name must be a project .py file or a
// dotted name whose module part is one, then at most `Class` (a class that file defines) and `method`. Each option is
// one argparse knows exactly, so no abbreviation or unknown flag is read as something else. `-I` refuses: without
// the cwd on sys.path the name could import some other module.
const UT_FLAGS = /^(?:-[vqfcb]+|--verbose|--quiet|--failfast|--catch|--buffer|--locals)$/;
const UT_DIRS = new Set(['-s', '--start-directory', '-t', '--top-level-directory']);   // discover only
const UT_PATTERNS = new Set(['-p', '--pattern']);   // discover only
const IDENT = /^[A-Za-z_]\w*$/;
/** An existing folder inside the project, or the project itself (not a symlink out). */
function projectDir(d, cwd, root) {
  if (!d || d.startsWith('-')) return false;
  const abs = path.resolve(cwd, d);
  if (abs !== root && !under(abs, root)) return false;
  let rootReal = root; try { rootReal = fs.realpathSync(root); } catch { /* not on this machine */ }
  let real; try { real = fs.realpathSync(abs); } catch { return false; }
  if (![root, rootReal].some((r) => real === r || under(real, r))) return false;
  try { return fs.statSync(real).isDirectory(); } catch { return false; }
}
/** A unittest name that can only load project tests (see UT_FLAGS above). */
function unittestName(n, cwd, root) {
  if (/\.py$/.test(n) && projectFile(n, cwd, root)) return true;   // a path: unittest imports that file as a module
  const parts = n.split('.');
  if (!parts.every((p) => IDENT.test(p))) return false;
  for (let k = parts.length; k >= 1; k--) {   // the longest importable prefix, as loadTestsFromName tries them
    const mod = parts.slice(0, k).join('/');
    const file = [`${mod}.py`, `${mod}/__init__.py`].find((f) => projectFile(f, cwd, root));
    if (!file) continue;
    const attrs = parts.slice(k);
    if (attrs.length > 2) return false;
    if (!attrs.length) return true;
    let src = ''; try { src = fs.readFileSync(path.resolve(cwd, file), 'utf8'); } catch { return false; }
    return new RegExp(`^class\\s+${attrs[0]}\\s*[(:]`, 'm').test(src);
  }
  return false;
}
/** `python -m unittest …`'s arguments: discover over project folders, or project test names. */
function unittestRun(args, cwd, root) {
  const discover = args[0] === 'discover';
  const pos = [];
  for (let j = discover ? 1 : 0; j < args.length; j++) {
    const a = args[j];
    if (UT_FLAGS.test(a)) continue;
    if (a === '--durations') { if (!/^\d+$/.test(args[++j] || '')) return false; continue; }
    if (a === '-k' || (discover && UT_PATTERNS.has(a))) { const v = args[++j]; if (!v || v.startsWith('-')) return false; continue; }
    if (discover && UT_DIRS.has(a)) { if (!projectDir(args[++j], cwd, root)) return false; continue; }
    if (a.startsWith('-')) return false;
    pos.push(a);
  }
  // discover's positionals are start, pattern and top: both folders must be the project's
  if (discover) return pos.length <= 3 && [pos[0], pos[2]].every((d) => d === undefined || projectDir(d, cwd, root));
  return pos.every((n) => unittestName(n, cwd, root));
}
// A long option or an unambiguous prefix of it (optparse and argparse accept `--edi`, `--python-exec`).
const longOpt = (w, full, min) => { const o = w.split('=')[0]; return o.length >= min && full.startsWith(o); };
const RUNS_PROGRAM = (w) => longOpt(w, '--editor', 4) || longOpt(w, '--python-executable', 10);
const under = (p, r) => p !== r && `${p}/`.startsWith(`${r}/`);
/** An existing regular file inside the project: not /dev/stdin, /proc/self/fd/0, a symlink out, or not there yet. */
function projectFile(f, cwd, root) {
  if (!f || f.startsWith('-')) return false;
  const abs = path.resolve(cwd, f);
  if (!under(abs, root)) return false;
  let rootReal = root; try { rootReal = fs.realpathSync(root); } catch { /* not on this machine */ }
  let real; try { real = fs.realpathSync(abs); } catch { return false; }   // missing (a file made later in the line would be anything)
  if (!under(real, root) && !under(real, rootReal)) return false;
  try { return fs.statSync(real).isFile(); } catch { return false; }
}
/** Is the whole command just a shell or Python running a project file (or an allowed `-m` module)? */
function plainRun(cmd, cwd, root) {
  if (/[\n\r]/.test(cmd)) return false;
  const TOKEN = /(?:[^\s'"]|'[^']*'|"[^"]*")+/g;
  if (cmd.replace(TOKEN, '').trim()) return false;   // an unclosed quote
  const raw = cmd.match(TOKEN) || [];
  if (raw[raw.length - 1] === '2>&1') raw.pop();   // stderr into stdout: changes nothing the guard reads
  if (!raw.length || !raw.every((w) => PLAIN_WORD.test(w))) return false;
  const words = raw.map((w) => w.replace(/'([^']*)'|"([^"]*)"/g, '$1$2'));
  // a URL (`pip install pkg@file:///proc/…`) is a path the secret check can't see; an option that names a program runs it
  if (words.some((w) => w.includes(':/') || RUNS_PROGRAM(w))) return false;
  const [w0, ...rest] = words;
  let i = 0;
  if (RUN_SHELL.test(w0)) {
    while (rest[i] && RUN_SHELL_OPTS.test(rest[i])) i++;
    return projectFile(rest[i], cwd, root);
  }
  // python, python3, python3.12 on the PATH, or the project's own venv/bin/python (a link out of the project, so judged by where it sits)
  const py = RUN_PYTHON.test(w0) || (w0.includes('/') && RUN_PYTHON.test(path.basename(w0)) && under(path.resolve(cwd, w0), root));
  if (!py) return false;
  while (rest[i] && RUN_PY_OPTS.test(rest[i])) i++;
  if (rest[i] === '-m') {
    const mod = rest[i + 1];
    if (mod === 'unittest') return !rest.slice(0, i).some((o) => o.includes('I')) && unittestRun(rest.slice(i + 2), cwd, root);
    if (!RUN_MODULES.has(mod)) return false;
    return mod !== 'pip' || PIP_SUBCOMMANDS.has(rest[i + 2]);   // `pip config edit`, `pip --isolated config …`: refused
  }
  return projectFile(rest[i], cwd, root);
}
// Shell reserved words that start a simple command but aren't it: `then bash -c …`, `{ python3; }` (#516 review).
const RESERVED = /^(?:if|then|else|elif|do|while|until|!|\{|\}|fi|done|esac|coproc)$/;
// Prefix commands that just run the next word (with their own options): look through them.
const WRAPPERS = { timeout: 1, nice: 0, stdbuf: 0, nohup: 0, ionice: 0, time: 0 };   // value: positional args before the command

/** Remove heredoc bodies (`<<'EOF' … EOF`): they are text fed to stdin, not paths. */
// The rest of the opening line stays: `cat <<'EOF' /proc/self/environ` names a file (A7 sec-2 on BlackJack #33).
// Only a QUOTED delimiter (<<'EOF', <<"EOF") makes the body plain text; an unquoted body still runs
// $( ) and backticks, so it stays in view (template#12 review).
const stripHeredocs = (cmd) => cmd.replace(/<<-?[ \t]*(['"])(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g, '<<HEREDOC$3');

/** Split a shell command into simple commands of words: [{ text, glob }], glob = unquoted * ? [ {. */
function shellWords(cmd) {
  const cmds = []; let words = []; let w = null; let q = null; let glob = false;
  const end = () => { if (w !== null) words.push({ text: w, glob }); w = null; glob = false; };
  const sep = () => { end(); if (words.length) cmds.push(words); words = []; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) {
      if (c === q) q = null;
      else if (c === '\\' && q === '"' && i + 1 < cmd.length) { const n = cmd[++i]; w += n === '$' ? LIT_DOLLAR : n; }
      else w += (q === "'" && c === '$') ? LIT_DOLLAR : c;
      continue;
    }
    if (c === "'" || c === '"') { q = c; w = w ?? ''; continue; }
    if (c === '\\' && i + 1 < cmd.length) { const n = cmd[++i]; w = (w ?? '') + (n === '$' ? LIT_DOLLAR : n); continue; }
    if (/\s/.test(c)) { if (c === '\n') sep(); else end(); continue; }
    if (';&|()<>'.includes(c)) { sep(); continue; }
    if ('*?[{'.includes(c)) glob = true;
    w = (w ?? '') + c;
  }
  sep();
  return cmds;
}
/** Shell glob segment → RegExp: * ? [..] and {a,b} (anything unparseable matches everything: refuse). */
function globRe(seg) {
  let re = '';
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (c === '*') re += '.*'; else if (c === '?') re += '.';
    else if (c === '[') { const j = seg.indexOf(']', i + 1); if (j < 0) return /.*/; re += `[${seg.slice(i + 1, j).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`; i = j; }
    else if (c === '{') { const j = seg.indexOf('}', i + 1); if (j < 0) return /.*/; re += `(?:${seg.slice(i + 1, j).split(',').map((x) => x.replace(/[.+^$()|\\*?]/g, '\\$&')).join('|')})`; i = j; }
    else re += c.replace(/[.+^${}()|\\\]]/g, '\\$&');
  }
  try { return new RegExp(`^${re}$`); } catch { return /.*/; }
}
/** Does a path segment name `name`? A glob that starts with * ? or [ never matches a leading dot (as in the shell). */
const segIs = (seg, name, glob) => {
  if (!glob) return seg === name;
  if (name.startsWith('.') && '*?['.includes(seg[0])) return false;
  return globRe(seg).test(name);
};
/** Expand ~, ~user, $HOME, $PWD, $OLDPWD at the start of a word. Returns null if another $ remains. */
function expand(p, cwd, oldpwd) {
  const out = p.replace(/^~(?=\/|$)/, HOME).replace(/^~([a-z_][\w-]*)(?=\/|$)/, (m, u) => (u === 'root' ? '/root' : `/home/${u}`))
    .replace(/^\$\{?HOME\}?(?=\/|$)/, HOME).replace(/^\$\{?PWD\}?(?=\/|$)/, cwd).replace(/^\$\{?OLDPWD\}?(?=\/|$)/, oldpwd || cwd);
  // ~+ / ~- (the shell's PWD/OLDPWD from earlier commands) and other ~ forms are unknown here
  if (EXPANSION.test(out) || out.startsWith('~')) return null;
  return out;
}
/**
 * Resolve like the kernel: follow symlinks segment by segment, so `/dev/fd/..` lands in /proc.
 * Returns [lexical, physical]; physical is null if a `..` follows a symlink we couldn't resolve.
 */
function resolveBoth(abs) {
  const lexical = path.resolve(abs);
  let real = '/'; let broken = false;
  for (const seg of abs.split('/').filter(Boolean)) {
    if (seg === '.') continue;
    if (seg === '..') { if (broken) return [lexical, null]; real = path.dirname(real); continue; }
    const next = path.join(real, seg);
    let st = null; try { st = fs.lstatSync(next); } catch { /* doesn't exist: lexical from here */ }
    if (st && st.isSymbolicLink()) { try { real = fs.realpathSync(next); } catch { broken = true; real = next; } } else real = next;
  }
  return [lexical, real];
}
/** True if the path (maybe a glob) could name a runner file, Claude config or /proc. */
function secretPath(raw, cwd, glob = false, root = cwd, oldpwd = cwd) {
  if (!raw) return false;
  const e = expand(String(raw), cwd, oldpwd);
  // A variable we can't expand could be anything (`${X:-/proc}`, `$1/proc`, `$'\x2fproc'`): refuse
  // (A7 on BlackJack #32 round 3 and #33). Write values out literally instead.
  if (e === null) return true;
  const [lexical, real] = resolveBoth(path.isAbsolute(e) ? e : `${cwd}/${e}`);   // unnormalised: `..` must follow symlinks
  if (real === null) return true;   // a `..` after an unresolvable symlink (/dev/stdin/..): refuse
  return [lexical, real].some((abs) => {
    const segs = abs.split('/').filter(Boolean);
    const is = (seg, name) => segIs(seg, name, glob);
    if (segs.length && is(segs[0], 'proc')) return true;
    if (segs[0] === 'dev' && segs.length > 2 && /^(?:fd|std)/.test(segs[1])) return true;
    // Runner files: in a runner directory, or anywhere outside the project (a project fixture named .runner is fine).
    const outside = !(`${abs}/`).startsWith(`${root}/`);
    const inRunnerDir = (i) => i > 0 && /^actions-runner/.test(segs[i - 1]);
    // .env only in a runner directory (projects have their own .env files); the others also anywhere outside the project.
    if (segs.some((s, i) => RUNNER_FILES.some((n) => is(s, n) && (inRunnerDir(i) || (outside && n !== '.env'))))) return true;
    // ~/.claude of any user (the project's own .claude/ is under the workspace, not a home root)
    if (segs[0] === 'home' && segs.length >= 3 && is(segs[2], '.claude')) return true;
    return segs[0] === 'root' && segs.length >= 2 && is(segs[1], '.claude');
  });
}
/** Every word of a Bash command that is (or ends in, after `=`) a path, checked with `cd` followed. */
function bashReadsSecret(cmd, cwd0, root) {
  let cwd = cwd0; let oldpwd = cwd0;
  // Claude jobs' `$(cat <<'EOF' … EOF)` body (allowed by hidesArgs) is text, not a path.
  const text = stripHeredocs(cmd).replace(/\$\(\s*cat\s+<<HEREDOC\s*\)/g, JOB ? 'HEREDOC_TEXT' : '$&');
  for (const words of shellWords(text)) {
    if (words[0] && /^(?:popd|dirs)$/.test(words[0].text)) return true;   // the directory stack is unknown here
    if (words[0] && /^(?:cd|pushd)$/.test(words[0].text)) {
      const rest = words.slice(1).map((x) => x.text);
      const dd = rest.indexOf('--');   // `cd -- DIR`: the word after -- is the folder (blackjack#36)
      const arg = dd >= 0 ? rest[dd + 1] : rest.find((x) => !/^-[LPe@]+$/.test(x));
      if (arg === '-' || (words[0].text === 'pushd' && !arg) || /^[+-]\d+$/.test(arg || '')) return true;   // cd -, pushd +N: unknown target
      const to = expand(arg || '~', cwd, oldpwd);
      if (to === null) return true;   // cd into an unknown variable: we'd lose track of the cwd
      oldpwd = cwd; cwd = path.resolve(cwd, to);
      if (secretPath(cwd, cwd, false, root, oldpwd)) return true;
      continue;
    }
    for (const { text, glob } of words) {
      for (const cand of [text, text.includes('=') ? text.slice(text.indexOf('=') + 1) : null]) {
        if (cand && /[/~.$]/.test(cand) && secretPath(cand, cwd, glob, root, oldpwd)) return true;
      }
    }
  }
  return false;
}
/** Command or process substitution hides the real argument from this check. */
/** The text a shell would still expand: single-quoted spans removed ('…' is literal; inside "…" a ' is literal). */
function expandable(cmd) {
  let out = ''; let q = null;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q === "'") { if (c === "'") q = null; continue; }
    if (q === '"') { if (c === '\\' && i + 1 < cmd.length) { out += c + cmd[++i]; continue; } if (c === '"') q = null; out += c; continue; }
    if (c === '\\' && i + 1 < cmd.length) { i++; continue; }   // an escaped char is literal
    if (c === "'" || c === '"') { q = c; if (c === '"') out += c; continue; }
    out += c;
  }
  return out;
}
function hidesArgs(cmd) {
  const c = stripHeredocs(cmd);
  // A command that re-parses a string (bash -c '…', eval, xargs, find -exec) or runs inline code
  // (node -e, python -c): single-quoted text there is code, so the guard refuses it.
  for (const ws of shellWords(c)) {
    let i = 0;
    for (let n = -1; n !== i;) {   // leading reserved words, `function NAME` and VAR=value words, in any order
      n = i;
      while (i < ws.length && (RESERVED.test(ws[i].text) || /^[A-Za-z_]\w*=/.test(ws[i].text))) i++;
      if (ws[i] && ws[i].text === 'function') i += 2;
    }
    // look through wrappers: `timeout 300 npm test`, `nice -n 5 node x`
    for (let guard = 0; ws[i] && path.basename(ws[i].text) in WRAPPERS && guard < 5; guard++) {
      const pos = WRAPPERS[path.basename(ws[i].text)]; i++;
      while (ws[i] && ws[i].text.startsWith('-')) i += /^-(?:n|s|k|o|e|i|c)$/.test(ws[i].text) ? 2 : 1;   // options, some with a value
      i += pos;
    }
    let cmd0 = ws[i] ? path.basename(ws[i].text) : '';
    if (/^(?:npx|bunx|pnpx)$/.test(cmd0)) {   // npx <tool>: judge the tool
      // npx's own options come before the tool: -c/--call runs a shell string; -p/--package take a value
      let j = i + 1;
      while (ws[j] && ws[j].text.startsWith('-')) {
        if (/^(?:-c|--call)(?:=|$)/.test(ws[j].text)) return true;   // npx -c '<shell string>'
        j += /^(?:-p|--package)$/.test(ws[j].text) ? 2 : 1;
      }
      i = j; cmd0 = ws[i] ? path.basename(ws[i].text) : '';
    }
    if (REPARSERS.has(cmd0)) return true;
    if (ws.slice(i + 1).some((w) => /^-(?:exec|execdir|ok|okdir)$/.test(w.text) && cmd0 === 'find')) return true;
    if (NODE_LIKE.test(cmd0) && ws.slice(i + 1).some((w) => INLINE_CODE.test(w.text))) return true;
  }
  // Backticks and process substitution only run outside single quotes (and quoted heredoc bodies are
  // already gone): code spans in '…' or <<'EOF' text are fine (spec writer on blackjack#39/#40).
  const live = expandable(c);
  if (/`|<\(|>\(/.test(live.replace(/\\`/g, ''))) return true;
  // Claude jobs pass long text as --body "$(cat <<'EOF' … EOF)": a heredoc into cat reads no file.
  const subs = c.match(/\$\([^)]*/g) || [];
  return subs.some((x) => !(JOB && /^\$\(\s*cat\s+<<HEREDOC\s*$/.test(x.trim())));
}
/** A gh command in the line uses a flag that reads a local file. */
function ghReadsFile(cmd) {
  return shellWords(stripHeredocs(cmd)).some((ws) => ws.some((w, i) => {
    if (w.text !== 'gh') return false;
    const sub = ws[i + 1] ? ws[i + 1].text : '';
    const rest = ws.slice(i + 2).map((x) => x.text);
    return rest.some((a, j) => {
      if (/^--(?:body-file|input)(?:=|$)/.test(a)) return true;
      if (sub === 'api') {   // gh api: -F/--field reads a file only for an @ value
        if (/^(?:-F|--field)$/.test(a)) return /^[^=]*=@/.test(rest[j + 1] || '');
        return /^(?:-F|--field=)[^=]*=@/.test(a);
      }
      return /^-F(?:=|$)|^-F./.test(a);   // issue/pr/release …: -F is --body-file / --notes-file
    });
  }));
}

let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  let ev; try { ev = JSON.parse(input); } catch { process.exit(0); }
  const root = (process.env.CLAUDE_PROJECT_DIR || ev.cwd || process.cwd()).replace(/\/$/, '');
  const cwd = ev.cwd || root;
  const t = ev.tool_input || {};
  const rel = (p) => String(p || '').replace(`${root}/`, '').replace(/^\.\//, '');
  if (['Read', 'Grep', 'Glob'].includes(ev.tool_name)) {
    // Grep's `pattern` is a search string, not a path; Glob's pattern is a path glob.
    const hit = secretPath(t.file_path, cwd, false, root) || secretPath(t.path, cwd, false, root)
      || (ev.tool_name === 'Glob' && secretPath(path.isAbsolute(String(t.pattern || '')) ? t.pattern : path.join(t.path || cwd, t.pattern || ''), cwd, true, root));
    // A recursive search rooted at /, a home folder or a runner's root directory would reach the credentials.
    const root2 = ['Grep', 'Glob'].includes(ev.tool_name) && t.path ? path.resolve(cwd, expand(String(t.path), cwd) || '/') : '';
    const tooWide = root2 && (/^\/(?:home(?:\/[^/]+)?|root|proc)?\/?$/.test(root2) || /^\/home\/[^/]+\/actions-runner[^/]*\/?$/.test(root2) || root2 === HOME);
    if (hit || tooWide) block('runner credentials, Claude config and /proc are not readable by models (search inside the project instead)');
  }
  if (ev.tool_name === 'Bash') {
    const c = String(t.command || '');
    if (!plainRun(c, cwd, root) && hidesArgs(c)) block('the guard must be able to read the whole command: no $( ), backticks, <( ), bash -c/eval/xargs/env, or inline code (node -e, python -c). A shell or Python may run a project file only as the whole command (sh scripts/x.sh, venv/bin/python -m pytest -q), with nothing piped, redirected or set around it. Write paths and values out literally');
    if (bashReadsSecret(c, cwd, root)) block('runner credentials, Claude config and /proc are not readable by models');
    if (JOB && ghReadsFile(c)) block('gh flags that read local files (--body-file, --input, -F file) are not allowed; pass text with --body');
  }
  if (JOB) process.exit(0);   // Claude jobs: the rules below are the implementer's
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(ev.tool_name)) {
    const p = rel(t.file_path || t.notebook_path);
    const abs = String(t.file_path || t.notebook_path || '');
    if (isPolicy(p) || (abs.startsWith('/') && !abs.startsWith(`${root}/`))) {
      block(`${p} is a policy file or outside the worktree; implementers can't edit it. Stop with RESULT: blocked if the slice needs it.`);
    }
  }
  if (ev.tool_name === 'Bash') {
    const c = String(t.command || '');
    const touches = c.match(/(?:>|>>|tee|sed\s+-i|mv|cp|rm|chmod|truncate)\s+[^|;&]*?(CLAUDE\.md|REVIEW\.md|RISK\.md|CODEOWNERS|\.agents\/|\.claude\/|\.github\/|scripts\/gates|scripts\/rollback|scripts\/agents|evals\/)/);
    if (touches) block(`shell command would modify a policy path (${touches[1]})`);
    if (/\bgit\s+(push|remote|config)\b|\bgh\s|curl\s|wget\s|\bsudo\b/.test(c)) block('network, credential and push commands are not allowed for implementers');
  }
  process.exit(0);
});
function block(reason) { process.stderr.write(`policy-guard: ${reason}\n`); process.exit(2); }
