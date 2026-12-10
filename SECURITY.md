# Security model

ABI acts on a real computer, so safety is enforced **deterministically, outside the language model**.

## Enforcement points
1. **Workspace confinement** (`confinePath`): every path is resolved against the workspace; the deepest existing ancestor is `realpath`-resolved so symlinks cannot escape. `..`, absolute paths and symlink escapes are denied.
2. **Credential files** are blocked even inside the workspace: `.env*`, `.ssh/`, `.aws/`, `.gnupg/`, `id_*`, `*.pem|key|p12|pfx`, `credentials*`, `.npmrc`, `.netrc`, `.git/config`.
3. **Shell classification** (`classifyShell`): hard-denied at every level — privilege escalation, root/home recursive delete, disk writes, power control, fork bombs, `curl|sh`, system-wide chmod/crontab/systemctl, env/credential dumps. Approval required (L≤3) — network tools, publishing (`git push`, `npm publish`), deletion, package installs, paths outside the workspace.
4. **Graduated autonomy**: L1 advisory (no side effects) · L2 supervised (every side effect needs approval) · **L3 default** bounded autonomy in the workspace (deletion, network, external actions need approval) · L4 delegated (allowlisted network allowed; deletion/publication still need approval). Approval never overrides a hard deny.
5. **Child-process isolation**: commands run with `cwd = workspace`, `HOME = workspace` and a minimal environment (no API keys, tokens or the parent environment), a timeout and output cap.
6. **Network**: `fetch_url` blocks localhost/private ranges; other hosts need approval unless allowlisted at L4.
7. **Untrusted data**: file/web/command output is wrapped as untrusted for the model; memories are injected as data. A prompt-injection test confirms a model that *obeys* an injected instruction is still blocked.
8. **Secrets in memory**: content matching key/token patterns is refused by the memory layer.
9. **Server**: binds `127.0.0.1` (refuses other hosts unless `ABI_ALLOW_REMOTE=true`); rejects non-local `Host` headers (DNS rebinding) and non-local `Origin` (cross-site requests). Credentials are read server-side by the SDK only; they are never sent to the UI or written to logs/events.
10. **Emergency stop**: aborts in-flight model/tool work and denies all tools until resumed; persisted across restarts.
11. **Attachments**: uploads are typed by their bytes (PNG/JPEG/GIF/WebP, PDF, UTF-8 text), size-limited (image 5 MB, PDF 32 MB, text 1 MB, 10 per message), saved under `workspace/uploads/` with a sanitized name and sha256 (re-checked before each model call), and passed to Claude as data. They are served back with `nosniff` and a sandbox CSP; non-images download instead of rendering.
12. **Skills**: imported SKILL.md text is size-limited, schema-checked and recorded with provenance. It only adds instructions to the system prompt; it cannot register tools or change the permission policy. Skills can be turned off in the UI.
13. **Model-drawn figures**: SVG/Mermaid in replies is sanitized with DOMPurify and displayed through an `<img>` data URL, so it cannot run script or load remote content; replies never render raw HTML.

## Known limitations (be aware)
- Shell command classification is pattern-based; it is a strong guard, not an OS sandbox. For untrusted workloads run ABI in a container/VM or set `ABI_ALLOW_SHELL=false`. A process started by an allowed command can still do what the user's OS account can do. OS-level sandboxing is on the roadmap.
- No authentication on the local API beyond Host/Origin checks — any local process of the same user can call it.
- `.env` is git-ignored; never commit credentials.
