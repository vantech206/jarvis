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

### Known limits after round 1
- Screenshots and window text don't count as a "local read", so a fetch after only looking at the screen doesn't ask.
- Shell commands still run unsandboxed (round 2, step 5).
- Overwriting a file still follows Skip Allow.

## Round 2 (planned)
5. Run commands in a sandbox (`sandbox-exec` on macOS) with network off and writes limited to the allowed folders.
6. Local-model-only mode, and apps that are never screenshotted.
7. Installers: no quarantine stripping, checksum checks, `npm ci --ignore-scripts`; signed updates.
8. More tests and docs.
