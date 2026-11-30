// Hardening step 3: new files go in the notes and Jarvis folders without asking, anywhere else asks, and more places
// that run code on their own are never written. Run: npm test
import assert from 'node:assert/strict';
import { ASK, BLOCK, SAFE, checkWrite, classifyCommand } from '../safety.mjs';

const HOME = '/Users/ken';
const roots = ['/Users/ken/Notes', '/Users/ken/Jarvis'];
const w = (p, o = {}) => checkWrite(p, HOME, { roots, ...o }).level;

// Inside the roots: as before.
assert.equal(w('~/Notes/today.md'), SAFE);
assert.equal(w('~/Jarvis/files/report.html'), SAFE);
assert.equal(w('/tmp/scratch.txt'), SAFE);
assert.equal(w('~/Notes/today.md', { exists: true }), ASK, 'overwriting still asks');
// Elsewhere in the home folder: a yes first.
assert.equal(w('~/Documents/new.txt'), ASK);
assert.equal(w('~/Desktop/plan.md'), ASK);
assert.equal(w('~/NotesEvil/x.md'), ASK, 'a folder that only starts with a root name is not inside it');
// No roots given: the old behaviour (new files anywhere in the home folder).
assert.equal(checkWrite('~/Documents/new.txt', HOME).level, SAFE);

// Places that run code later: never, roots or not.
for (const p of [
  '~/.config/git/config', '~/projects/app/.git/config', '~/projects/app/.git/hooks/pre-commit',
  '~/Library/Python/3.12/lib/python/site-packages/evil.pth', '~/Notes/sitecustomize.py', '~/.ipython/profile_default/startup/a.py',
  '~/.vimrc', '~/.vim/plugin/x.vim', '~/.config/nvim/init.lua', '~/.emacs.d/init.el', '~/.tmux.conf', '~/.curlrc', '~/.envrc',
  '~/projects/app/.vscode/tasks.json', '~/Library/Application Support/Code/User/settings.json',
  '~/bin/ls', '~/.local/bin/git', '~/Library/Scripts/Folder Action Scripts/x.scpt', '~/Library/Services/x.workflow/Contents/document.wflow',
]) {
  assert.equal(checkWrite(p, HOME).level, BLOCK, p);
  assert.equal(w(p), BLOCK, `${p} (with roots)`);
}
// Not over-broad: a project's own bin folder is fine to write in (it asks only for being outside the roots).
assert.equal(checkWrite('~/projects/app/bin/run.sh', HOME).level, SAFE);

// Commands meet the same rules for files they make.
const c = (cmd) => classifyCommand(cmd, HOME, { exists: () => false, cwd: '/Users/ken/Notes', roots }).level;
assert.equal(c('echo hi > today.md'), SAFE);
assert.equal(c('echo hi > ~/Documents/x.txt'), ASK);
assert.equal(c('mkdir ~/Notes/new'), SAFE);
assert.equal(c('mkdir ~/Documents/new'), ASK);
assert.equal(c('echo "[core] fsmonitor=evil" > ~/.config/git/config'), BLOCK);

console.log('hardening-writes: ok');
