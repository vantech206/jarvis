// Mac voices (they replaced VoiceStudio): the voice list, the WAVE reader, and a reply spoken sentence by sentence.
// On a Mac the last part also speaks for real (into a file, nothing plays). Run: npm test
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAC_RATE, MacVoice, SAY, macStatus, parseVoices, plain, wavPcm } from '../macvoice.mjs';
import { createSpeaker } from '../speaker.mjs';

const tick = () => new Promise((r) => setTimeout(r, 20));

// ---------- the voice list (`say -v ?`) ----------
const LIST = `Albert              en_US    # Hello! My name is Albert.
Amélie              fr_CA    # Bonjour! Je m'appelle Amélie.
Ava (Premium)       en_US    # Hello! My name is Ava.
Ava (Enhanced)      en_US    # Hello! My name is Ava.
Daniel              en_GB    # Hello! My name is Daniel.
Grandpa (English (US)) en_US    # Hello! My name is Grandpa.
Samantha            en_US    # Hello! My name is Samantha.
Samantha            en_US    # duplicate line
not a voice line
`;
const v = parseVoices(LIST, 'en');
assert.deepEqual(v.map((x) => x.id), ['Daniel', 'Ava (Premium)', 'Ava (Enhanced)', 'Albert', 'Grandpa (English (US))', 'Samantha', 'Amélie'],
  'English first (by locale), best quality first, names with brackets kept whole, no repeats');
assert.deepEqual(v.find((x) => x.id === 'Ava (Premium)'), { id: 'Ava (Premium)', name: 'Ava (Premium) · en-US', lang: 'en_US', quality: 'premium' });
assert.equal(v.find((x) => x.id === 'Ava (Enhanced)').quality, 'enhanced');
assert.equal(parseVoices(LIST, 'fr')[0].id, 'Amélie', 'the Mac\'s own language first');
assert.deepEqual(parseVoices(''), []);

// ---------- status ----------
assert.deepEqual((await macStatus({ platform: 'linux' })).reason, 'unsupported');
assert.equal((await macStatus({ platform: 'darwin', exists: () => false })).reason, 'offline');
const st = await macStatus({ platform: 'darwin', exists: () => true, run: async (cmd, args) => { assert.equal(cmd, SAY); assert.deepEqual(args, ['-v', '?']); return { stdout: LIST }; }, lang: 'en' });
assert.equal(st.ok, true); assert.equal(st.engineName, 'macOS'); assert.equal(st.voices.length, 7);
assert.equal((await macStatus({ platform: 'darwin', exists: () => true, run: async () => ({ err: new Error('x'), stdout: '' }) })).ok, true, 'no list: still speaks in the system voice');

// ---------- the WAVE reader ----------
const wav = (samples, rate = MAC_RATE, extra = false) => {
  const data = Buffer.alloc(samples.length * 2); samples.forEach((x, i) => data.writeInt16LE(x, i * 2));
  const fmt = Buffer.alloc(24); fmt.write('fmt ', 0); fmt.writeUInt32LE(16, 4); fmt.writeUInt16LE(1, 8); fmt.writeUInt16LE(1, 10); fmt.writeUInt32LE(rate, 12); fmt.writeUInt32LE(rate * 2, 16); fmt.writeUInt16LE(2, 20); fmt.writeUInt16LE(16, 22);
  const junk = extra ? Buffer.concat([Buffer.from('FLLR'), Buffer.from([3, 0, 0, 0, 1, 2, 3, 0])]) : Buffer.alloc(0);
  const head = Buffer.alloc(12); head.write('RIFF', 0); head.write('WAVE', 8);
  const dh = Buffer.alloc(8); dh.write('data', 0); dh.writeUInt32LE(data.length, 4);
  const all = Buffer.concat([head, fmt, junk, dh, data]); all.writeUInt32LE(all.length - 8, 4); return all;
};
{ const w = wavPcm(wav([1, -2, 3])); assert.deepEqual([0, 1, 2].map((i) => w.pcm.readInt16LE(i * 2)), [1, -2, 3]); assert.equal(w.pcm.length, 6); assert.equal(w.rate, MAC_RATE); }
assert.equal(wavPcm(wav([5], 22050, true)).rate, 22050, 'the rate comes from the fmt chunk, past other chunks (an odd-sized one too)');
assert.equal(wavPcm(Buffer.from('not a wave file at all')), null);
assert.equal(plain('[warm] Hi  there [laughing]'), 'Hi there');

// ---------- a reply, sentence by sentence, with a fake `say` ----------
function fakeSay({ fail = null, slow = 0 } = {}) {
  const calls = [];
  const spawnImpl = (cmd, args) => {
    const child = new EventEmitter();
    const out = args[args.indexOf('-o') + 1];
    let text = '';
    child.stderr = new EventEmitter();
    child.kill = () => { child.killed = true; setImmediate(() => child.emit('close', null)); };
    child.stdin = { on() {}, end(t) {
      text = t; calls.push({ cmd, args, text });
      setTimeout(() => {
        if (child.killed) return;
        if (fail) { child.stderr.emit('data', fail); child.emit('close', 1); return; }
        fs.writeFileSync(out, wav([text.length, 7]));
        child.emit('close', 0);
      }, slow);
    } };
    return child;
  };
  return { calls, spawnImpl };
}
{
  const f = fakeSay(), got = [];
  let ended = false;
  const voice = new MacVoice({ voice: 'Ava (Premium)', platform: 'darwin', spawnImpl: f.spawnImpl, onAudio: (pcm, rate) => got.push([pcm.length, rate]), onEnd: () => { ended = true; }, onError: (e) => assert.fail(e.message) });
  voice.say('[warm] First one.'); voice.say('Second.'); voice.say('   '); voice.end();
  for (let i = 0; i < 20 && !ended; i++) await tick();
  assert.equal(ended, true);
  assert.deepEqual(f.calls.map((c) => c.text), ['First one.', 'Second.'], 'in order, cues removed, blanks skipped');
  assert.deepEqual(f.calls[0].args.slice(0, 2), ['-v', 'Ava (Premium)'], 'the picked voice');
  assert.ok(f.calls[0].args.includes('-f') && f.calls[0].args.at(-1) === '-', 'the text goes in on stdin, never as an argument');
  assert.deepEqual(got, [[4, MAC_RATE], [4, MAC_RATE]]);
}
{
  const f = fakeSay();
  const voice = new MacVoice({ platform: 'darwin', spawnImpl: f.spawnImpl, onAudio() {}, onEnd() {}, onError: (e) => assert.fail(e.message) });
  voice.say('Hi.'); await tick(); voice.end(); await tick();
  assert.ok(!f.calls[0].args.includes('-v'), 'no voice picked: the system voice');
}
{
  const f = fakeSay({ fail: "Voice `Nobody' not found.\n" });
  let err = null;
  const voice = new MacVoice({ voice: 'Nobody', platform: 'darwin', spawnImpl: f.spawnImpl, onAudio() {}, onEnd: () => assert.fail('no end after an error'), onError: (e) => { err = e; } });
  voice.say('Hi.'); voice.end();
  for (let i = 0; i < 20 && !err; i++) await tick();
  assert.equal(err.reason, 'voice'); assert.match(err.message, /isn't installed anymore/); assert.equal(err.heard, false);
}
{
  const f = fakeSay({ slow: 200 });
  let any = false;
  const voice = new MacVoice({ platform: 'darwin', spawnImpl: f.spawnImpl, onAudio: () => { any = true; }, onEnd: () => { any = true; }, onError: () => { any = true; } });
  voice.say('Long sentence.'); voice.say('Another.'); await tick(); voice.abort(); await new Promise((r) => setTimeout(r, 300));
  assert.equal(any, false, 'abort: nothing more is heard, ended or reported');
  assert.equal(f.calls.length, 1, 'abort: the rest is never rendered');
}
{
  let err = null;
  new MacVoice({ platform: 'linux', onAudio() {}, onEnd() {}, onError: (e) => { err = e; } }).say('Hi.');
  for (let i = 0; i < 10 && !err; i++) await tick();
  assert.equal(err.reason, 'unsupported');
}

// ---------- the speaker never "keeps warm" a Mac voice ----------
{
  let made = 0;
  class Counted extends MacVoice { constructor(o) { super({ ...o, platform: 'darwin', spawnImpl: fakeSay().spawnImpl }); made++; } }
  const sp = createSpeaker({ emit: () => {}, beatPhrases: [], bundled: () => null, LocalVoiceImpl: Counted, localStatus: async () => ({ ok: true, voices: [] }), studioQuietMs: 0 });
  sp.setProvider('mac'); await tick();
  sp.prewarm(); sp.prewarm();
  assert.equal(made, 0, 'no throwaway requests for Mac voices');
  sp.setProvider('voicestudio'); assert.equal(sp.provider, 'mac', "an old 'voicestudio' setting means Mac voices");
}

// ---------- for real, on a Mac ----------
if ((await macStatus()).ok) {
  const s = await macStatus();
  assert.ok(s.voices.length > 0, 'a Mac lists its voices');
  let bytes = 0, rate = 0, ended = false, err = null;
  const voice = new MacVoice({ onAudio: (pcm, r) => { bytes += pcm.length; rate = r; }, onEnd: () => { ended = true; }, onError: (e) => { err = e; } });
  voice.say('Testing, one two three.'); voice.end();
  for (let i = 0; i < 300 && !ended && !err; i++) await tick();
  assert.equal(err, null, err?.message);
  assert.ok(ended && bytes > MAC_RATE / 2 && rate === MAC_RATE, `real speech came back (${bytes} bytes at ${rate} Hz)`);
  assert.equal(fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith(`jarvis-say-${process.pid}-`)).length, 0, 'its temp files are removed');
  console.log(`macvoice (macOS, for real): ok, ${s.voices.length} voices`);
} else {
  console.log('macvoice: checks with a fake say only (Mac voices are macOS only)');
}
void path;
console.log('macvoice: ok');
