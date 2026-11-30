// Hardening (round 2): two privacy controls.
//
// 1. Local-only mode (config.localOnly): nothing goes to a cloud AI service. Cloud models can't be picked, Gemini Live
//    and cloud voices are off, and, as a backstop, this process refuses to open a connection to a known AI service.
// 2. Never-capture apps (config.noCapture, empty by default): apps Jarvis never screenshots or reads. A screenshot of
//    the whole screen is refused while one of them has a window open.
import net from 'node:net';

// Hosts of cloud AI services (a host and every subdomain). Web pages on these sites are refused too in local-only mode.
export const CLOUD_AI_HOSTS = [
  'anthropic.com', 'claude.ai', 'claude.com', 'openai.com', 'chatgpt.com', 'oaiusercontent.com',
  'generativelanguage.googleapis.com', 'aiplatform.googleapis.com', 'aistudio.google.com',
  'x.ai', 'deepseek.com', 'moonshot.ai', 'moonshot.cn', 'kimi.com', 'kimi.ai', 'minimax.io', 'minimaxi.com', 'z.ai', 'bigmodel.cn',
  'xiaomimimo.com', 'opencode.ai', 'openrouter.ai', 'sakana.ai', 'huggingface.co', 'hf.co', 'mistral.ai', 'groq.com', 'together.xyz',
  'together.ai', 'cohere.com', 'cohere.ai', 'perplexity.ai', 'fireworks.ai', 'fish.audio', 'elevenlabs.io',
];

/** Whether a host name belongs to a cloud AI service. */
export function isCloudAiHost(host) {
  const h = String(host ?? '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return !!h && CLOUD_AI_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
}

export const LOCAL_ONLY_REASON = 'Local-only mode is on, so nothing is sent to cloud AI services.';

// The host a net.Socket#connect call is for: connect(options[, cb]), connect(port[, host][, cb]) or connect(path).
function hostOf(args) {
  const a = args[0];
  if (Array.isArray(a)) return hostOf(a); // Node passes [options, cb] as one argument on some paths
  if (a && typeof a === 'object') return a.servername || a.host || null;
  if (typeof a === 'number' || /^\d+$/.test(String(a))) return typeof args[1] === 'string' ? args[1] : 'localhost';
  return null; // a Unix socket path
}

let guardOn = null;
/** Installs (once) a check on every outgoing TCP connection this process makes: while isOn() is true, connections to
 *  cloud AI hosts fail with LOCAL_ONLY_REASON. Covers fetch, undici, https and WebSockets, which all connect through
 *  net.Socket. Child processes (the Claude Code and Codex CLIs) are refused where they're started instead. */
export function installLocalOnlyGuard(isOn) {
  guardOn = isOn;
  if (net.Socket.prototype.__jarvisLocalOnly) return;
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const host = guardOn?.() ? hostOf(args) : null;
    if (host && isCloudAiHost(host)) {
      const err = Object.assign(new Error(`${LOCAL_ONLY_REASON} (blocked ${host})`), { code: 'JARVIS_LOCAL_ONLY' });
      process.nextTick(() => this.destroy(err));
      return this;
    }
    return connect.apply(this, args);
  };
  Object.defineProperty(net.Socket.prototype, '__jarvisLocalOnly', { value: true });
}

// ---------- never-capture apps ----------

const BROWSER = /^(safari|google chrome|chrome|arc|firefox|microsoft edge|edge|brave browser|brave|opera|vivaldi)$/i;
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\.app$/, '');

/** The saved list, cleaned: names (or bundle ids), trimmed, no blanks or repeats, at most 50. */
export const noCaptureList = (list) => [...new Set((Array.isArray(list) ? list : []).map((x) => String(x ?? '').trim()).filter(Boolean))].slice(0, 50);

/** Whether an app (by name or bundle id) is on the list. */
export const onNoCapture = (app, list) => { const a = norm(app); return !!a && noCaptureList(list).some((x) => norm(x) === a); };

/**
 * Why a capture or window read of `target` is refused, or null. target: 'screen', 'front', 'browser', 'window:<id>' or
 * an app name. windows: the open windows front to back ({ id, app, bundleId?, frontApp? }), or null when they can't be
 * listed (then only a capture that names an app can be judged, so the others are refused while the list isn't empty).
 */
export function captureRefusal(target, list, windows) {
  const L = noCaptureList(list);
  if (!L.length) return null;
  const t = String(target || 'screen').trim();
  const hit = (w) => w && (onNoCapture(w.app, L) || onNoCapture(w.bundleId, L));
  const no = (app) => `${app} is on the never-capture list, so I don't look at it. Ask the user to describe it, or to take it off the list in Settings.`;
  if (!/^(screen|front|browser|window:.+)$/i.test(t)) return onNoCapture(t, L) ? no(t) : null;
  if (!Array.isArray(windows)) return "Some apps are on the never-capture list and I can't check which windows are open, so I won't take that screenshot.";
  if (/^screen$/i.test(t)) { const w = windows.find(hit); return w ? `${no(w.app)} It has a window open, so I won't capture the whole screen; I can look at one app instead.` : null; }
  if (/^front$/i.test(t)) { const w = windows.find((x) => x.frontApp) ?? windows[0]; return hit(w) ? no(w.app) : null; }
  if (/^browser$/i.test(t)) { const w = windows.find((x) => BROWSER.test(x.app ?? '')); return hit(w) ? no(w.app) : null; }
  const id = t.slice(7); const w = windows.find((x) => String(x.id) === id); return hit(w) ? no(w.app) : null;
}
