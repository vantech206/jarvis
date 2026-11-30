// Hardening round 2, step 6: local-only mode. Run: npm test
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { CLOUD_AI_HOSTS, installLocalOnlyGuard, isCloudAiHost } from '../privacy.mjs';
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

console.log('privacy: ok');
