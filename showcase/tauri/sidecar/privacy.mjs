// Hardening (round 2): local-only mode (config.localOnly): nothing goes to a cloud AI service. Cloud models can't be
// picked, Gemini Live and cloud voices are off, and, as a backstop, this process refuses to open a connection to a
// known AI service.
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
