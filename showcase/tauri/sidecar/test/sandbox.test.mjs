// Hardening round 2, step 5: the command sandbox. The profile is checked everywhere; on a Mac it is also run for
// real with sandbox-exec (writes and network are tried inside it). Run: npm test
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { needsNetwork } from '../safety.mjs';
import { PROTECTED, SANDBOX_EXEC, sandboxAvailable, sandboxBroken, sandboxProfile, sandboxed } from '../sandbox.mjs';

// ---------- which commands need the network ----------
for (const c of ['curl https://x.example', 'wget x.example', 'git pull', 'git clone https://github.com/a/b', 'git -C repo fetch', 'npm install', 'npm i left-pad',
  'pip install requests', 'brew install jq', 'ssh host ls', 'gh pr list', 'npx cowsay hi', 'ls && git push', 'rsync -a . host:/x']) assert.ok(needsNetwork(c), c);
for (const c of ['ls', 'git status', 'git log -5', 'git commit -m x', 'npm test', 'npm run build', 'pip list', 'brew list', 'rsync -a a/ b/', 'echo curl']) assert.ok(!needsNetwork(c), c);

// ---------- the profile ----------
const home = '/Users/ken';
const auto = sandboxProfile({ policy: 'auto', home, roots: ['/Users/ken/Notes', '/Users/ken/Jarvis'], readOnly: ['/Users/ken/Notes/_raw'], temp: ['/private/tmp'] });
assert.match(auto, /^\(version 1\)/);
assert.match(auto, /\(deny file-write\*\)\n\(allow file-write\* \(subpath "\/Users\/ken\/Notes"\) \(subpath "\/Users\/ken\/Jarvis"\) \(subpath "\/private\/tmp"\)/, 'auto: writes only in the roots and temp');
assert.ok(!/\(subpath "\/Users\/ken"\)/.test(auto), 'auto: never the whole home folder');
assert.match(auto, /\(deny file-write\* [^\n]*\(subpath "\/Users\/ken\/\.ssh"\)[^\n]*\(subpath "\/Users\/ken\/Notes\/_raw"\)\)/, 'protected spots and read-only folders are denied last');
assert.match(auto, /\(deny network-outbound \(remote ip "\*:\*"\)\)/, 'auto: no network');
assert.ok(auto.lastIndexOf('(deny file-write* ') > auto.indexOf('(allow file-write*'), 'the deny comes after the allow, so it wins');
for (const p of ['.ssh', '.zshrc', 'Library/LaunchAgents', 'Jarvis/Data', 'Jarvis/Skills', '.config/git']) assert.ok(PROTECTED.includes(p), p);

const approved = sandboxProfile({ policy: 'approved', home, roots: [], temp: [] });
assert.match(approved, /\(allow file-write\* \(subpath "\/Users\/ken"\)/, 'approved: the home folder');
assert.match(approved, /deny network-outbound/, 'approved without network: still none');
assert.ok(!/network/.test(sandboxProfile({ policy: 'approved', home, roots: [], temp: [], network: true })), 'approved with network: allowed');
assert.match(sandboxProfile({ policy: 'auto', home, roots: [], network: true, temp: [] }), /deny network-outbound/, 'auto never gets network');
assert.throws(() => sandboxProfile({ policy: 'loose', home }), /unknown sandbox policy/);
// A folder name with quotes can't break out of the profile string.
assert.match(sandboxProfile({ policy: 'auto', home, roots: ['/Users/ken/a"b\\c'], temp: [] }), /\(subpath "\/Users\/ken\/a\\"b\\\\c"\)/);

assert.deepEqual(sandboxed('/bin/zsh', ['-lc', 'ls'], 'P'), [SANDBOX_EXEC, ['-p', 'P', '/bin/zsh', '-lc', 'ls']]);
assert.ok(sandboxBroken({ stderr: 'sandbox-exec: syntax error' }) && !sandboxBroken({ stderr: 'ls: x: No such file' }));
assert.equal(sandboxAvailable('linux', {}), false);
assert.equal(sandboxAvailable('darwin', { JARVIS_SANDBOX: 'off' }, () => true), false);
assert.equal(sandboxAvailable('darwin', {}, () => true), true);

// ---------- run_command: with the sandbox on, network commands ask and say so ----------
{
  const { createTools } = await import('../tools.mjs');
  const asked = [];
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-tools-'));
  const { tools } = createTools({ allowActions: () => true, ui: () => {}, openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: String,
    commitmentsText: () => '', userName: 'Ken', workdir, sandbox: () => true, ask: async (o) => { asked.push(o.placeholder); return null; } });
  const run = tools.find((t) => t.name === 'run_command');
  await assert.rejects(run.execute({ command: 'curl https://x.example' }, {}), /said no/);
  assert.match(asked.at(-1), /network access/, 'the Allow prompt says the command gets the network');
  // npm view is read-only (SAFE) but needs the network: in the sandbox it asks.
  await assert.rejects(run.execute({ command: 'npm view left-pad' }, {}), /said no/);
  assert.equal(asked.length, 2);
  fs.rmSync(workdir, { recursive: true, force: true });
}

// ---------- for real, on a Mac ----------
if (sandboxAvailable()) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.homedir(), '.jarvis-sandbox-test-')));
  const notes = path.join(base, 'Notes'), other = path.join(base, 'Documents'), ssh = path.join(base, '.ssh');
  for (const d of [notes, other, ssh]) fs.mkdirSync(d);
  const runIn = (profile, cmd) => {
    try { execFileSync(SANDBOX_EXEC, ['-p', profile, '/bin/sh', '-c', cmd], { stdio: 'pipe', timeout: 20_000 }); return 'ok'; } catch (e) {
      if (sandboxBroken({ stderr: String(e.stderr) })) throw new Error(`profile rejected by sandbox-exec: ${e.stderr}`);
      return 'denied';
    }
  };
  try {
    const a = sandboxProfile({ policy: 'auto', home: base, roots: [notes], temp: [] });
    assert.equal(runIn(a, 'true'), 'ok', 'a plain command runs');
    assert.equal(runIn(a, `echo hi > "${notes}/a.txt"`), 'ok', 'auto: writes in the roots');
    assert.equal(runIn(a, `echo hi > "${other}/a.txt"`), 'denied', 'auto: not elsewhere in home');
    assert.equal(runIn(a, `cat "${notes}/a.txt" > /dev/null`), 'ok', 'reads still work');
    assert.equal(runIn(a, 'curl -sS -m 8 -o /dev/null https://example.com'), 'denied', 'auto: no network');
    const b = sandboxProfile({ policy: 'approved', home: base, roots: [notes], temp: [] });
    assert.equal(runIn(b, `echo hi > "${other}/a.txt"`), 'ok', 'approved: writes elsewhere in home');
    assert.equal(runIn(b, `echo hi > "${ssh}/authorized_keys"`), 'denied', 'approved: never the protected spots');
    assert.equal(runIn(b, `echo hi > "${base}/.zshrc"`), 'denied', 'approved: never startup files');
    assert.equal(runIn(b, 'echo hi > /usr/local/jarvis-test-x 2>/dev/null'), 'denied', 'approved: nothing outside home');
    assert.equal(runIn(b, 'curl -sS -m 8 -o /dev/null https://example.com'), 'denied', 'approved without network: none');
    console.log('sandbox (macOS, for real): ok');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
} else {
  console.log('sandbox: profile checks only (sandbox-exec is macOS only)');
}
console.log('sandbox: ok');
