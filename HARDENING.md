# Hardening (vantech206/jarvis)

Changes on top of EricTechPro/jarvis at `af7465f`, from a security review. Each item is its own commit with tests
in `showcase/tauri/sidecar/test/hardening-*.test.mjs` (picked up by `npm test`).

## Round 1 (steps 2–4)

| # | Problem | Change | Where |
|---|---------|--------|-------|
| 2a | `read_file`, `list_files` and `search_files` read any non-secret file without asking, even with actions off | They read the second brain, `~/Jarvis` and an agent's own folder freely (following symlinks); anything else asks | `tools.mjs` (`checkedRead`) |
| 2b | A page or screen that steers the model could read a file, then put it in a URL (`web_fetch` or opening a link) | Once a local file is read or a command runs in a request, `web_fetch` and opening a web link ask first | `tools.mjs` (`outboundOk`) |
| 3a | New files could be created anywhere in the home folder without asking | `checkWrite` takes `roots`; new files outside the notes and Jarvis folders (and `/tmp`) ask. The same applies to a command's `>` and `mkdir` | `safety.mjs`, `tools.mjs` |
| 3b | The never-write list missed places that run code later | Added git config and hooks, Python `.pth`/`sitecustomize`/ipython startup, vim/nvim/emacs/tmux/curl/wget/yarn rc files, `.envrc`, VS Code tasks/settings, `~/bin`, `~/.local/bin`, and macOS Scripts/Workflows/Services | `safety.mjs` (`NO_WRITE`) |
| 4a | `env` and `printenv` counted as read-only and printed API keys | They (and `export -p`, `declare -x`, `set`) ask; commands run without KEY/TOKEN/SECRET/PASSWORD/AUTH variables (except `SSH_AUTH_SOCK`) | `safety.mjs`, `tools.mjs` (`scrubEnv`) |
| 4b | Submit, Approve, Accept, Post, Merge, Share and Sign buttons didn't ask | Added to the risky words (not Sign in or Sign up) | `safety.mjs`, `hands/main.swift`, `hands-win/src/logic.rs` |
| 4c | "ok wait, no", "go back" and "sure? no" counted as yes | A yes must start with a yes word and contain nothing against it | `safety.mjs` (`isYes`) |
| 4d | "Skip Allow prompts" auto-approved deletes, pushes and uploads | Risky clicks and commands that delete, push, upload or send always ask | `safety.mjs` (`alwaysAsks`), `tools.mjs` (`confirm`) |

## Round 2 (steps 5–7)

| # | Change | Where |
|---|--------|-------|
| 5 | **Command sandbox (macOS).** Commands run under `sandbox-exec`. Ones that ran without a yes get no network, and can only write in the notes folder, `~/Jarvis`, an agent's folder and temp. Ones you allowed can write anywhere in home *except* protected spots (keys, shell/editor startup files, LaunchAgents, Keychains, `~/bin`, `Jarvis/Data`, `Jarvis/Skills`, read-only folders), and get network only when the command plainly needs it; the Allow prompt then says "It gets network access". A read-only command that needs the network now asks. `JARVIS_SANDBOX=off` turns it off for troubleshooting. | `sandbox.mjs`, `safety.mjs` (`needsNetwork`), `tools.mjs` |
| 6a | **Local-only mode** (Settings → General). Only local models can be picked; Claude Code and Codex routes are refused; Gemini Live falls back to Classic; only Mac voices speak. As a backstop, the app and agent processes refuse connections to known cloud AI hosts. | `privacy.mjs`, `sidekick.mjs`, `voicemode.mjs`, `agentrun.mjs`, `panel.js` |
| 6b | **Never-capture apps** (`noCapture` in `Jarvis/Data/settings.json`, empty by default, shown on the General page). Listed apps are never screenshotted, read or acted in, and a whole-screen shot is refused while one has a window open. Optional toggle **Also block my own captures** (General page, `noCaptureAreas`): Ask About an Area (⌃⌥A) and highlight circles are refused when the area shows a listed app (⌃⌥A, whose area isn't known in advance, while a listed app has a window showing). | `privacy.mjs`, `tools.mjs` |
| 7 | **Install and build.** Releases publish `<asset>.sha256`; `get.sh` and `get.ps1` refuse a download that doesn't match (or has no checksum, unless `JARVIS_SKIP_CHECKSUM=1`). `get.sh` no longer clears the quarantine flag. CI, release builds and the README use `npm ci --ignore-scripts`. | `get.sh`, `get.ps1`, `.github/workflows/*.yml`, `README.md` |

Tests: `test/sandbox.test.mjs` (on a Mac it also tries writes and network inside the real sandbox) and
`test/privacy.test.mjs`. On Linux, 107 of 108 sidecar test files pass; `codexrun` fails the same way on the original
code (an environment issue).

| 6c | **Mac voices replace VoiceStudio.** Spoken replies can use the voices already installed on the Mac (macOS's `say`): no app, no key, nothing leaves the computer. The Speaking page lists the installed voices (Premium and Enhanced marked); Check again re-reads them after downloading more in System Settings → Accessibility → Spoken Content. Older settings that picked VoiceStudio switch to Mac voices. Not offered on Windows or Linux. | `macvoice.mjs`, `speaker.mjs`, `sidekick.mjs`, `about.mjs`, `panel.js`, `onboarding.js` |

### Settings to know
- `Jarvis/Data/settings.json`: `"localOnly": true` (or the General page toggle), `"noCapture": ["Microsoft Outlook", "1Password"]`, `"noCaptureAreas": true` (or its toggle).
- Environment: `JARVIS_SANDBOX=off` (troubleshooting only), `JARVIS_SKIP_CHECKSUM=1` (installer, not recommended).

### Known limits
- The sandbox is macOS only; Windows and Linux rely on the command checks alone.
- Screenshots and window text don't count as a "local read", so a fetch after only looking at the screen doesn't ask.
- Overwriting a file still follows Skip Allow, and an approved network command is auto-approved when Skip Allow is on.
- The local-only connection guard matches host names, so it can't see through an HTTP proxy; picking only local models
  is the main protection.
- Checksums come from the same GitHub release as the files: they catch corrupted or swapped downloads, not a
  compromised release. Signed, notarized builds and signed in-app updates need keys only the maintainer can hold.
- Eric's releases (the installers' default source) don't publish checksums yet, so `get.sh` refuses them unless
  `JARVIS_SKIP_CHECKSUM=1`. Building from source is unaffected.
