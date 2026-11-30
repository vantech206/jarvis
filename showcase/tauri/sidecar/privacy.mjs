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

/** Whether an app (by name or bundle id) is on the list. A listed name also matches an app whose name has it as
 *  whole words ("Outlook" is "Microsoft Outlook", "Chrome" is "Google Chrome"), so the exact name isn't needed. */
export const onNoCapture = (app, list) => {
  const a = norm(app);
  if (!a) return false;
  return noCaptureList(list).some((x) => {
    const n = norm(x);
    if (!n) return false;
    if (n === a) return true;
    // Whole words only: "Mail" isn't "Mailspring", and a bundle id must match whole.
    return !/[.]/.test(n) && ` ${a.replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${n.replace(/[^\p{L}\p{N}]+/gu, ' ')} `);
  });
};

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

// ---------- your own captures (optional: config.noCaptureAreas) ----------

const box = (b) => (Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) ? { x: b[0], y: b[1], w: b[2], h: b[3] } : null);
const overlap = (a, b) => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), r = Math.min(a.x + a.w, b.x + b.w), btm = Math.min(a.y + a.h, b.y + b.h);
  return r > x && btm > y ? { x, y, w: r - x, h: btm - y } : null;
};
const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

/**
 * When "also block my own captures" is on: why an area you captured yourself (⌃⌥A, or a circle with the highlight
 * keys) is refused, or null. rect: [x, y, w, h] in screen points (top-left origin), or null when the area isn't
 * known (⌃⌥A's crosshair doesn't say), and then any listed app with a window showing counts. windows: front to
 * back, each { app, bundleId?, bounds: [x, y, w, h] }; null when they can't be listed (refused while the list isn't
 * empty). A listed window counts where it's visible: a part of the area covered entirely by one window in front
 * of it doesn't.
 */
export function areaRefusal(rect, list, windows) {
  const L = noCaptureList(list);
  if (!L.length) return null;
  const listed = (w) => onNoCapture(w?.app, L) || onNoCapture(w?.bundleId, L);
  const no = (app) => `${app} is on the never-capture list and part of it is in that area, so I didn't look. Move it out of the way (or turn off "Also block my own captures") and try again.`;
  if (!Array.isArray(windows)) return "Some apps are on the never-capture list and I can't check what's on screen, so I didn't look at that area.";
  const r = box(rect);
  if (!r) { const w = windows.find(listed); return w ? `${w.app} is on the never-capture list and has a window showing, so I didn't look at that area. Hide or minimize it first (or turn off "Also block my own captures").` : null; }
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i];
    if (!listed(w)) continue;
    const hit = overlap(r, box(w.bounds) ?? { x: 0, y: 0, w: 0, h: 0 });
    if (!hit) continue;
    const covered = windows.slice(0, i).some((f) => { const fb = box(f.bounds); return fb && inside(hit, fb); });
    if (!covered) return no(w.app);
  }
  return null;
}
