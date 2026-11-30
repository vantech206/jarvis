// Spoken replies with the voices already on this Mac (replaces VoiceStudio). macOS's own `say` turns each sentence
// into 16-bit PCM on this computer: no app to install, no key, nothing sent anywhere.
// - The voices are the ones `say -v ?` lists: the system's, plus any Enhanced or Premium ones downloaded in System
//   Settings → Accessibility → Spoken Content → System voice → Manage Voices. "System voice" (no voice picked) is
//   whatever that setting is, which can also be a Siri voice.
// - One `say` per sentence, in order: each sentence's audio goes out as soon as it's rendered (much faster than it
//   plays), so the next one is ready before the first ends.
// - It never falls back to anything else: a failure is reported (onError, with a reason) and the reply stays text.
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const SAY = '/usr/bin/say';
export const MAC_RATE = 24000;
export const SENTENCE_TIMEOUT = 30_000;

// What the user reads when it isn't working, by reason.
export const MAC_MESSAGES = {
  unsupported: 'Mac voices only work on a Mac. Pick Fish Audio or Gemini instead.',
  offline: "macOS's speech command (say) isn't there, so Mac voices can't speak.",
  voice: "That Mac voice isn't installed anymore. Pick another one on the Speaking page.",
  timeout: 'The Mac voice took too long to answer.',
  error: 'The Mac voice ran into a problem',
};

// Voice cues ([warm], [laughing]) are Fish Audio's; `say` would read them out.
export const plain = (text) => String(text ?? '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();

/** The voices in `say -v ?` output: [{ id, name, lang, quality }], English first, then by language and name.
 *  A line is the name (it can hold spaces and brackets), its locale, then "# sample text". */
export function parseVoices(out, preferLang = 'en') {
  const seen = new Set(), voices = [];
  for (const line of String(out ?? '').split('\n')) {
    const left = line.split('#')[0];
    const m = left.match(/^(.*\S)\s+([a-z]{2,3}[_-][A-Za-z0-9_-]+)\s*$/);
    if (!m) continue;
    const name = m[1].trim(), lang = m[2].replace('-', '_');
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const quality = /\(Premium\)/i.test(name) ? 'premium' : /\(Enhanced\)/i.test(name) ? 'enhanced' : 'standard';
    voices.push({ id: name, name: `${name} · ${lang.replace('_', '-')}`, lang, quality });
  }
  const rank = { premium: 0, enhanced: 1, standard: 2 };
  const mine = (v) => (v.lang.toLowerCase().startsWith(`${preferLang.toLowerCase()}_`) ? 0 : 1);
  return voices.sort((a, b) => mine(a) - mine(b) || a.lang.localeCompare(b.lang) || rank[a.quality] - rank[b.quality] || a.name.localeCompare(b.name));
}

const runOut = (cmd, args, timeout) => new Promise((res) => {
  execFile(cmd, args, { timeout, maxBuffer: 4 << 20 }, (err, stdout, stderr) => res({ err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }));
});

/**
 * Can this computer speak with Mac voices, and which are installed? Never throws.
 * { ok, reason, message, engine, engineName, voices: [{ id, name, lang, quality }] }
 */
export async function macStatus({ platform = process.platform, exists = existsSync, run = runOut, lang = (Intl.DateTimeFormat().resolvedOptions().locale || 'en').split('-')[0] } = {}) {
  if (platform !== 'darwin') return { ok: false, reason: 'unsupported', message: MAC_MESSAGES.unsupported, engine: null, engineName: null, voices: [] };
  if (!exists(SAY)) return { ok: false, reason: 'offline', message: MAC_MESSAGES.offline, engine: null, engineName: null, voices: [] };
  const r = await run(SAY, ['-v', '?'], 10_000);
  const voices = r.err ? [] : parseVoices(r.stdout, lang);
  return { ok: true, reason: null, message: null, engine: 'macos', engineName: 'macOS', voices };
}

/** The 16-bit PCM inside a WAVE file (the "data" chunk), or null when it isn't one. */
export function wavPcm(buf) {
  if (!buf || buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  let at = 12, rate = MAC_RATE;
  while (at + 8 <= buf.length) {
    const id = buf.toString('ascii', at, at + 4), size = buf.readUInt32LE(at + 4);
    if (id === 'fmt ' && at + 16 <= buf.length) rate = buf.readUInt32LE(at + 12);
    if (id === 'data') { const end = Math.min(buf.length, at + 8 + size); const pcm = buf.subarray(at + 8, end - ((end - at - 8) % 2)); return { pcm, rate }; }
    at += 8 + size + (size % 2);
  }
  return null;
}

const fail = (reason, detail, heard) => {
  const msg = MAC_MESSAGES[reason] ?? MAC_MESSAGES.error;
  const e = new Error(detail && reason === 'error' ? `${msg}: ${String(detail).slice(0, 200)}` : /[.!?]$/.test(msg) ? msg : `${msg}.`);
  e.reason = reason; e.heard = heard;
  return e;
};

/**
 * One reply's voice, the same shape as the other voices: say() as many times as needed, then end(); abort() stops at
 * once. onAudio(Uint8Array, rate) gets whole 16-bit samples; onEnd() after the last audio; onError(err) instead, with
 * err.reason ('unsupported' | 'offline' | 'voice' | 'timeout' | 'error') and err.heard.
 */
export class MacVoice {
  // Nothing to keep warm: `say` starts in a fraction of a second.
  static needsWarm = false;

  constructor({ voice = null, onAudio, onEnd, onError, spawnImpl = spawn, tmpDir = os.tmpdir(), sentenceTimeout = SENTENCE_TIMEOUT, platform = process.platform } = {}) {
    Object.assign(this, { voice, onAudio, onEnd, onError, spawnImpl, tmpDir, sentenceTimeout, platform });
    this.queue = [];
    this.state = 'new'; // new → open → done
    this.ending = false;
    this.busy = false;
    this.heard = false;
    this.child = null;
    this.n = 0;
  }

  open() { if (this.state === 'new') this.state = 'open'; return this; }

  say(text) {
    if (this.state === 'done' || this.ending) return;
    const t = plain(text);
    if (!t) return;
    this.open();
    this.queue.push(t);
    this.pump();
  }

  end() {
    if (this.state === 'done' || this.ending) return;
    this.ending = true;
    if (!this.busy && !this.queue.length) this.finish();
  }

  abort() { this.close(); }

  pump() {
    if (this.state !== 'open' || this.busy) return;
    const text = this.queue.shift();
    if (text == null) { if (this.ending) this.finish(); return; }
    this.busy = true;
    this.render(text).then((out) => {
      this.busy = false;
      if (this.state === 'done') return;
      if (out.pcm.length) { this.heard = true; this.onAudio?.(new Uint8Array(out.pcm.buffer, out.pcm.byteOffset, out.pcm.length), out.rate); }
      this.pump();
    }, (err) => { this.busy = false; this.fail(err.reason ?? 'error', err.detail); });
  }

  // One sentence through `say`, into a WAVE file in the temp folder (removed after). The text goes in on stdin, so
  // nothing in it is ever read as an option.
  async render(text) {
    if (this.platform !== 'darwin') throw Object.assign(new Error('unsupported'), { reason: 'unsupported' });
    const file = path.join(this.tmpDir, `jarvis-say-${process.pid}-${Date.now()}-${this.n++}.wav`);
    const args = [...(this.voice ? ['-v', this.voice] : []), '-o', file, '--file-format=WAVE', `--data-format=LEI16@${MAC_RATE}`, '-f', '-'];
    try {
      await new Promise((resolve, reject) => {
        let child, stderr = '';
        try { child = this.spawnImpl(SAY, args, { stdio: ['pipe', 'ignore', 'pipe'] }); } catch (e) { return reject(Object.assign(e, { reason: e?.code === 'ENOENT' ? 'offline' : 'error', detail: e?.message })); }
        this.child = child;
        const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(Object.assign(new Error('timeout'), { reason: 'timeout' })); }, this.sentenceTimeout);
        child.stderr?.on('data', (d) => { stderr += d; });
        child.on('error', (e) => { clearTimeout(timer); reject(Object.assign(e, { reason: e?.code === 'ENOENT' ? 'offline' : 'error', detail: e?.message })); });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (this.child === child) this.child = null;
          if (code === 0) return resolve();
          const reason = /voice .*not found|unknown voice|invalid voice/i.test(stderr) ? 'voice' : 'error';
          reject(Object.assign(new Error(stderr.trim() || `say exited with ${code}`), { reason, detail: stderr.trim() || `exit ${code}` }));
        });
        child.stdin?.on('error', () => {}); // a say that fails early closes stdin first
        child.stdin?.end(text);
      });
      const wav = wavPcm(await fs.readFile(file));
      if (!wav) throw Object.assign(new Error('not a WAVE file'), { reason: 'error', detail: "say didn't write any audio" });
      return wav;
    } finally {
      fs.rm(file, { force: true }).catch(() => {});
    }
  }

  close() {
    if (this.state === 'done') return;
    this.state = 'done';
    this.queue.length = 0;
    try { this.child?.kill('SIGKILL'); } catch { /* already gone */ }
    this.child = null;
  }

  finish() { if (this.state === 'done') return; this.close(); this.onEnd?.(); }

  fail(reason, detail) {
    if (this.state === 'done') return;
    const heard = this.heard;
    this.close();
    this.onError?.(fail(reason, detail, heard));
  }
}
