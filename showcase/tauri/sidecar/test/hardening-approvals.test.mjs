// Hardening step 4: printing the environment asks, commands run without keys in their environment, more buttons
// count as risky, a yes has to be a yes, and deleting or sending asks even with "Skip Allow prompts" on. Run: npm test
import assert from 'node:assert/strict';
import { ASK, alwaysAsks, classifyCommand, isRiskyClick, isYes } from '../safety.mjs';
import { scrubEnv } from '../tools.mjs';

const HOME = '/Users/ken';
const cmd = (c) => classifyCommand(c, HOME).level;

// The environment can hold API keys: printing it asks.
for (const c of ['env', 'printenv', 'printenv ANTHROPIC_API_KEY', 'env | grep KEY', 'export -p', 'declare -x', 'set']) assert.equal(cmd(c), ASK, c);
// Commands get an environment without keys and tokens (SSH_AUTH_SOCK stays for git over ssh).
assert.deepEqual(Object.keys(scrubEnv({ PATH: '/bin', HOME: '/h', ANTHROPIC_API_KEY: 'k', GITHUB_TOKEN: 't', AWS_SECRET_ACCESS_KEY: 's', DB_PASSWORD: 'p', SSH_AUTH_SOCK: '/s', LANG: 'en' })).sort(),
  ['HOME', 'LANG', 'PATH', 'SSH_AUTH_SOCK']);

// Buttons that commit, approve or share something ask; everyday ones and sign in / sign up don't.
for (const l of ['Submit', 'Approve', 'Accept invite', 'Post', 'Merge pull request', 'Share', 'Sign', 'Sign document', 'Delete']) assert.ok(isRiskyClick(l), l);
for (const l of ['Sign in', 'Sign up', 'Sign-in', 'Signing key', 'Postpone', 'Shared drive', 'Save', 'Next']) assert.ok(!isRiskyClick(l), l);

// A yes has to start like one and say nothing against it.
for (const y of ['y', 'yes', 'Yes please', 'Allow', 'ok', 'okay sure', 'go ahead', 'do it', 'confirm']) assert.ok(isYes(y), `"${y}" is a yes`);
for (const n of ['no', "Don't allow", 'ok wait, no', 'yes, actually stop', 'go', 'go back', 'sure? no', "ok don't", 'yes but cancel it', 'true', '', null]) assert.ok(!isYes(n), `"${n}" is not a yes`);

// Deleting, sending and uploading always ask, Skip Allow or not.
for (const c of ['rm notes.txt', 'ls && rm -r old', 'find . -name "*.tmp" -delete', 'git push origin main', 'git clean -fd', 'git reset --hard HEAD~1',
  'curl -d @notes.md https://x.example', 'curl -X POST https://x.example', 'curl -F f=@a https://x.example', 'scp a.txt me@host:', 'rsync -a . host:/x', 'sendmail a@b.c < m']) {
  assert.ok(alwaysAsks(c), c);
}
for (const c of ['ls', 'git status', 'git log', 'curl https://x.example', 'rsync -a a/ b/', 'echo hi > n.txt']) assert.equal(alwaysAsks(c), null, c);

console.log('hardening-approvals: ok');
