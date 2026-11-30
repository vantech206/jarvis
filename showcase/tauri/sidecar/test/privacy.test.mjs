// Hardening round 2, step 6: local-only mode and the never-capture list. Run: npm test
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { CLOUD_AI_HOSTS, areaRefusal, captureRefusal, installLocalOnlyGuard, isCloudAiHost, noCaptureList, onNoCapture } from '../privacy.mjs';
import { voiceModeOf } from '../voicemode.mjs';

// ---------- which hosts are cloud AI ----------
for (const h of ['api.anthropic.com', 'generativelanguage.googleapis.com', 'api.openai.com', 'chatgpt.com', 'openrouter.ai', 'api.fish.audio', 'API.X.AI', 'api.anthropic.com.'])
  assert.ok(isCloudAiHost(h), h);
for (const h of ['localhost', '127.0.0.1', 'github.com', 'www.googleapis.com', 'example.com', 'notanthropic.com', 'x.ai.example.com', ''])
  assert.ok(!isCloudAiHost(h), h);
assert.ok(CLOUD_AI_HOSTS.length > 20);

// ---------- the connection guard ----------
let on = true;
installLocalOnlyGuard(() => on);
const tryGet = (mod, url) => new Promise((res) => {
  const req = mod.get(url, { timeout: 4000 }, (r) => { r.resume(); res('connected'); });
  req.on('error', (e) => res(e.code ?? e.message));
  req.on('timeout', () => { req.destroy(); res('timeout'); });
});
assert.equal(await tryGet(https, 'https://api.anthropic.com/v1/messages'), 'JARVIS_LOCAL_ONLY', 'https to a cloud AI host is refused');
assert.equal(await tryGet(https, 'https://generativelanguage.googleapis.com/'), 'JARVIS_LOCAL_ONLY');
await assert.rejects(fetch('https://api.openai.com/v1/models'), (e) => /Local-only mode/.test(String(e?.cause?.message ?? e?.message)), 'fetch is refused too');
// A local model server still works.
const server = http.createServer((req, res) => res.end('ok')).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
assert.equal(await tryGet(http, `http://127.0.0.1:${server.address().port}/`), 'connected', 'local servers are fine');
// Off: the guard steps aside (the request then fails or succeeds on its own, but not because of the guard).
on = false;
assert.notEqual(await tryGet(https, 'https://api.anthropic.com/'), 'JARVIS_LOCAL_ONLY', 'with local-only off, nothing is blocked');
server.close();

// ---------- Live voice is off in local-only mode ----------
assert.equal(voiceModeOf({ voiceMode: 'live' }), 'live');
assert.equal(voiceModeOf({ voiceMode: 'live', localOnly: true }), 'classic');

// ---------- never-capture apps ----------
assert.deepEqual(noCaptureList([' 1Password ', '', 'Outlook', 'outlook', 'Outlook', null]), ['1Password', 'Outlook', 'outlook']);
assert.ok(onNoCapture('Microsoft Outlook.app', ['microsoft outlook']) && onNoCapture('com.1password.1password', ['com.1password.1password']) && !onNoCapture('Notes', ['Outlook']));
// Part of a name works: whole words only, and a bundle id must match whole.
assert.ok(onNoCapture('Microsoft Outlook', ['Outlook']) && onNoCapture('Google Chrome', ['chrome']) && onNoCapture('Microsoft Teams (work or school)', ['Microsoft Teams']));
assert.ok(!onNoCapture('Mailspring', ['Mail']) && !onNoCapture('Outlookish', ['Outlook']) && !onNoCapture('com.microsoft.Outlook2', ['com.microsoft.Outlook']));
assert.match(captureRefusal('screen', ['Outlook'], [{ id: 9, app: 'Microsoft Outlook' }]), /Microsoft Outlook/);
assert.match(areaRefusal([10, 10, 50, 50], ['Outlook'], [{ app: 'Microsoft Outlook', bounds: [0, 0, 500, 500] }]), /Microsoft Outlook/, 'own captures use the same matching');
const wins = [{ id: 1, app: 'Safari', frontApp: true }, { id: 2, app: 'Outlook' }, { id: 3, app: 'Notes' }];
assert.equal(captureRefusal('screen', [], wins), null, 'an empty list never refuses');
assert.match(captureRefusal('screen', ['Outlook'], wins), /Outlook .*whole screen/, 'the whole screen is refused while a listed app has a window');
assert.equal(captureRefusal('front', ['Outlook'], wins), null, 'the front window is fine when it is another app');
assert.match(captureRefusal('front', ['Safari'], wins), /Safari/);
assert.match(captureRefusal('browser', ['Safari'], wins), /Safari/);
assert.match(captureRefusal('window:2', ['Outlook'], wins), /Outlook/);
assert.equal(captureRefusal('window:3', ['Outlook'], wins), null);
assert.match(captureRefusal('Outlook', ['outlook'], null), /never-capture/, 'naming a listed app is refused');
assert.equal(captureRefusal('Notes', ['Outlook'], null), null);
assert.match(captureRefusal('screen', ['Outlook'], null), /can't check/, "unknown windows: a whole-screen shot is refused");

// ---------- your own captures, when "Also block my own captures" is on ----------
{
  const W = [
    { app: 'Notes', bounds: [0, 0, 400, 400] },          // front
    { app: 'Outlook', bounds: [100, 100, 600, 500] },    // behind Notes, sticks out to the right and below
    { app: 'Safari', bounds: [0, 0, 1400, 900] },
  ];
  assert.equal(areaRefusal([50, 50, 100, 100], [], W), null, 'an empty list never refuses');
  assert.equal(areaRefusal([1000, 700, 100, 100], ['Outlook'], W), null, 'an area away from the listed app is fine');
  assert.match(areaRefusal([500, 300, 100, 100], ['Outlook'], W), /Outlook .*in that area/, 'an area over the visible part of a listed app is refused');
  assert.equal(areaRefusal([150, 150, 100, 100], ['Outlook'], W), null, 'a part covered by a window in front of it is not visible, so fine');
  assert.match(areaRefusal([350, 350, 100, 100], ['Outlook'], W), /Outlook/, 'half covered, half showing: refused');
  assert.match(areaRefusal(null, ['Outlook'], W), /window showing/, "an area that isn't known (⌃⌥A): refused while a listed app shows");
  assert.equal(areaRefusal(null, ['Mail'], W), null);
  assert.match(areaRefusal([0, 0, 10, 10], ['Outlook'], null), /can't check/);
}

// ---------- the tools refuse listed apps before capturing anything ----------
{
  const { createTools } = await import('../tools.mjs');
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-tools-'));
  const { tools } = createTools({ allowActions: () => true, ui: () => {}, openUrl: () => {}, onCommitments: () => {}, showList: () => {}, fmtWhen: String,
    commitmentsText: () => '', userName: 'Ken', workdir, ask: async () => null, noCapture: () => ['Outlook'] });
  const shot = tools.find((t) => t.name === 'take_screenshot');
  await assert.rejects(shot.execute({ target: 'Outlook' }, {}), /Blocked for privacy/);
  fs.rmSync(workdir, { recursive: true, force: true });
}

console.log('privacy: ok');
