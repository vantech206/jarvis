// Hardening (round 2): shell commands run inside macOS's sandbox (sandbox-exec), so what a command can do is limited
// by the operating system, not only by safety.mjs reading the command line.
//
// Two policies, picked by how the command got to run:
//  - 'auto' (safety.mjs said SAFE, nobody was asked): no network; writes only in the allowed folders (the second
//    brain, ~/Jarvis, an agent's folder) and the temp folders.
//  - 'approved' (the user said Allow): writes anywhere in the home folder except protected spots (keys, startup
//    files, Jarvis's own settings, read-only folders); network only when the command plainly needs it, which the
//    Allow prompt says.
// Protected spots and read-only folders are never writable under either policy.
//
// macOS only: elsewhere commands run as before (safety.mjs's checks still apply). JARVIS_SANDBOX=off turns it off,
// for troubleshooting only.
import { existsSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

/** Whether commands get sandboxed on this computer. */
export const sandboxAvailable = (platform = process.platform, env = process.env, exists = existsSync) =>
  platform === 'darwin' && String(env.JARVIS_SANDBOX ?? '').toLowerCase() !== 'off' && exists(SANDBOX_EXEC);

// Under the home folder: places where a write could run code later, hand out keys, or change Jarvis's own settings.
export const PROTECTED = [
  '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.netrc', '.npmrc', '.pypirc', '.git-credentials',
  '.config/gh', '.config/gcloud', '.config/git', '.gitconfig', '.config/fish', '.config/autostart', '.config/systemd',
  '.zshrc', '.zprofile', '.zshenv', '.zlogin', '.bashrc', '.bash_profile', '.bash_login', '.profile', '.login', '.inputrc',
  '.vimrc', '.vim', '.config/nvim', '.emacs', '.emacs.d', '.tmux.conf', '.curlrc', '.wgetrc', '.envrc', '.pythonrc', '.ipython',
  'bin', '.local/bin', '.gg', '.tauri',
  'Library/LaunchAgents', 'Library/Keychains', 'Library/Scripts', 'Library/Services', 'Library/Workflows',
  'Library/Application Support/com.apple.TCC', 'Library/Application Support/Code/User',
  'Jarvis/Data', 'Jarvis/Skills',
];

const real = (p) => { try { return realpathSync.native(p); } catch { return path.resolve(p); } };
// A path as a sandbox profile string: quotes and backslashes escaped, nothing else can break out of it.
const q = (p) => `"${String(p).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const uniq = (xs) => [...new Set(xs.filter(Boolean))];

/** The folders temp files go in (TMPDIR, /tmp, /private/var/folders), as real paths. */
export function tempDirs(env = process.env) {
  return uniq([real('/tmp'), '/private/tmp', '/private/var/folders', env.TMPDIR && real(env.TMPDIR), real(os.tmpdir())]);
}

/**
 * The sandbox profile (SBPL) for one command.
 * @param {object} o
 * @param {'auto'|'approved'} o.policy
 * @param {string} o.home        the home folder
 * @param {string[]} o.roots     the allowed folders (second brain, ~/Jarvis, an agent's folder)
 * @param {string[]} [o.readOnly] folders nothing may change (the second brain's _raw)
 * @param {boolean} [o.network]  allow network (only ever for 'approved')
 * @param {string[]} [o.temp]    temp folders (tempDirs())
 */
export function sandboxProfile({ policy, home, roots = [], readOnly = [], network = false, temp = tempDirs() }) {
  if (policy !== 'auto' && policy !== 'approved') throw new Error(`unknown sandbox policy ${policy}`);
  const h = real(home);
  const writable = policy === 'approved' ? [h] : uniq(roots.map(real)).filter((d) => d !== h);
  const denied = uniq([...PROTECTED.map((p) => path.join(h, p)), ...readOnly.map(real)]);
  const lines = [
    '(version 1)',
    '(allow default)',
    // Writes: nowhere, then the allowed folders, temp and the terminal devices, then never the protected spots
    // (the last rule that matches wins).
    '(deny file-write*)',
    `(allow file-write* ${[...writable, ...temp].map((d) => `(subpath ${q(d)})`).join(' ')} (literal "/dev/null") (literal "/dev/tty") (literal "/dev/zero") (regex #"^/dev/fd/"))`,
    `(deny file-write* ${denied.map((d) => `(subpath ${q(d)})`).join(' ')})`,
  ];
  // Network: none (local Unix sockets, like the ssh agent and DNS, still work), unless an approved command needs it.
  if (!(policy === 'approved' && network)) lines.push('(deny network-outbound (remote ip "*:*"))');
  return lines.join('\n');
}

/** The program and arguments that run `[cmd, args]` inside the sandbox. */
export const sandboxed = (cmd, args, profile) => [SANDBOX_EXEC, ['-p', profile, cmd, ...args]];

/** sandbox-exec's own refusal (a profile it can't read), as opposed to the command failing: worth saying plainly. */
export const sandboxBroken = (r) => /^sandbox-exec: /m.test(String(r?.stderr ?? ''));
