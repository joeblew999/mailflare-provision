# 02 — Implementation Roadmap

Status: next

Phased delivery plan for `mailflare-provision`. Each phase ends with a verifiable milestone before starting the next.

---

## Phase 0 — Upstream & Integration Spikes (Read-Only Verification) — Done 2026-12-21

Verified findings recorded in [03-spike-findings.md](03-spike-findings.md):

- [x] Audit `coworkinc/mailflare` `v0.6.4` HTTP API routes (and [`coworkinc/skills`](https://github.com/coworkinc/skills) + [`coworkinc/plugins`](https://github.com/coworkinc/plugins)) for every deep-config area.
- [x] Verify `NEXT_PUBLIC_TURNSTILE_SITE_KEY` build-time behavior and stock `CF_EMAIL_WORKER_NAME` support in `v0.6.4`.
- [x] Verify Mailflare license behavior (`AGPL v3`, per-instance Paymug activation) and confirm `mailflare-provision` stays source-configurable with zero license-bypass logic.
- [x] Inspect `hieunc229/mailflare-macos` (`v1.8`) source for QR payload (`mailflare://signin?...`), Keychain service, JMAP identity sync, and MCP config storage.
- [x] Verify NodeWarden + `fnox 1.53.0` read/write workflow and folder conventions (`Shared`, `Projects/mailflare-provision`).
- [x] Verify Void SDK (`void/auth`, `void/db`, `void/workflows`) vs Void Platform capabilities.

---

## Phase 1 — Repo Scaffold, Schemas & Universal `fnox` SecretStore

- [ ] Initialize monorepo with **Bun + Vite+ (`vp`) + TypeScript** (`vp check`, `vp test`, strict no-type-assertion lint rules).
- [ ] Create `packages/core/schema`:
  - Zod schemas for `org/defaults.yaml`, `org/employees.yaml`, and `instances/<slug>.yaml` (`domains: [...]` with 1 domain default, multi-domain supported; configurable `mailflare.repo` + `ref`; 2 token modes: `auto-mint` | `two-token`)
  - Deterministic spec resolver merging org defaults + filtered employees + instance overrides into `InstanceDesiredState`
  - Unit tests covering validation errors, 1-domain & multi-domain instances, multi-account overrides, employee group resolution, and offboarding (`disabled: true`).
- [ ] Create `examples/` with sanitized specs (`acme-app.example`, `acme-multi.example`) and `fnox.toml.example` (NodeWarden profile template + comments for other `fnox` providers) validated by `vp test`.
- [ ] Create `packages/core/ports` (`SecretStore`, `WorkerUploader`, `ConfigRepo`, `Logger`) plus `InMemorySecretStore` and `InMemoryConfigRepo` for tests.
- [ ] Create `packages/adapters/fnox` implementing `SecretStore` over `fnox` (`FNOX_NON_INTERACTIVE=1`) — works with NodeWarden for us and any `fnox` backend for external users.
- [ ] Add GitHub Actions CI workflow running `vp check` and `vp test` on every push/PR.

---

## Phase 2 — Cloudflare Infra Provisioner & Stock Upstream Deploy

- [ ] Implement `packages/core/cloudflare` (pure `fetch()`, Worker-safe, idempotent):
  - Zone lookup by domain & multi-account client
  - Prefilled 1-click Cloudflare token creation URL generator + token permission verifier (`tokens check` / `tokens guide`) for `two-token` mode
  - Auto-mint per-instance scoped `CF_TOKEN` (single or multi-zone + Email Sending + optional Cloudflare Realtime) for `auto-mint` mode
  - D1 database get-or-create (optional `jurisdiction` / `region`)
  - R2 bucket get-or-create (optional `jurisdiction` / `location`)
  - 4 Queues get-or-create (`inbound`, `inbound-dlq`, `outbound`, `agent`)
  - Turnstile widget get-or-create (shared or per-instance)
  - Persistent VAPID keypair generation (Web Crypto P-256) saved in `SecretStore`
  - Worker Custom Domain (`mail.<primary-domain>`) attachment and Worker secrets sync.
- [ ] Implement `packages/adapters/wrangler-uploader`:
  - Fetches stock upstream `coworkinc/mailflare` (or configured `mailflare.repo` @ `ref`) cached locally, built **once** across instances
  - Generates per-instance `wrangler.generated.jsonc` with all `v0.6.4` bindings (`DB`, `BUCKET`, 4 Queues, `AI`, `EMAIL`, `IMAGES`, 5 rate limits, crons, `CF_EMAIL_WORKER_NAME`, `APP_URL`, OIDC vars)
  - Uploads built Worker to each instance's target Cloudflare account.
- [ ] Wire `apps/cli` commands: `tokens guide`, `plan`, `apply`, `deploy` (`--instance <slug>` or `--all`, bounded concurrency).
- [ ] Prove end-to-end on a disposable test domain: infra created, second `plan` shows zero diff.

---

## Phase 3 — Deep HTTP-Only Mailflare Reconciler & Cloudflare Workers AI

- [ ] Implement `packages/core/mailflare` (pure `fetch()`, zero D1 SQL, strict Zod validation):
  - **`public-v1` client (Bearer API key):** domains, DNS audit/setup, accounts, mailboxes, plugins, backups, storage
  - **`session-admin` client (session cookie + `Origin: <APP_URL>`, pinned to `v0.6.4`):** Day-0 `/setup` + migrations + primary admin, branding/general, modular apps, spam filter, **Cloudflare Workers AI** (`PUT /api/admin/agent`), per-mailbox AI assistant (`PUT /api/agent/settings`), deliverability (DMARC/MTA-STS/TLS-RPT), routing rules, templates, webhooks, optional license activation (`POST /api/licenses/activate`), device keys (`POST`/`DELETE /api/auth/device`).
- [ ] Implement stateless `packages/core/reconcile` (`plan`, `apply`, `verify`):
  - Unified walk so `plan` and `apply` never disagree
  - Managed vs user-owned separation (never clobbers personal folders/rules/templates employees create in the UI unless `prune: true` + `--confirm-destroy`)
  - Explicit guardrails (`--confirm-mx` before replacing MX records, `--confirm-destroy` before removals/restores)
  - End-to-end `verify`: Worker health, Workers AI `cloudflareAvailable`, MX/SPF/DKIM/DMARC `ok`, JMAP `/jmap/session`, latest backup healthy.
- [ ] Add full in-memory conformance test suite in `vp test` (create → converge → edit → user UI item preserved → offboard → zero drift on re-apply).

---

## Phase 4 — Employee Mac App Onboarding (`mailflare-macos`) & iOS Profiles

- [ ] Implement `packages/core/macos` + `apps/cli` `mac` subcommands:
  - `mac install`: downloads & installs/updates pinned `hieunc229/mailflare-macos` release (`Mailflare-v<ver>.zip`) to `/Applications/Mailflare.app`
  - `mac setup --employee <id>`: resolves all instances for that employee, mints named revocable JMAP device keys (`POST /api/auth/device`), and renders a local ephemeral onboarding page / terminal output with `mailflare://signin?server=...&email=...&key=...` QR codes + one-click copy
  - `mac mcp --employee <id>`: provisions scoped MCP keys and writes MCP server configs for `mailflare-macos` / Claude Desktop / Cursor
  - `mac revoke --employee <id> [--device <name>]`: revokes device keys across all instances on device loss or offboarding.
- [ ] Optional: generate Apple Calendar / Contacts `.mobileconfig` profile for Mailflare CalDAV/CardDAV endpoints (helpful on both macOS and iOS while no native iOS app exists).
- [ ] Verify end-to-end on macOS: fresh install → unified inbox across 2+ Mailflare instances → Workers AI & MCP working.

---

## Phase 5 — Zero-Wrangler Artifact Deploy, GitHub App GitOps & Void + `fate` GUI

See [04-github-gitops-gui.md](04-github-gitops-gui.md) for the full design.

- [ ] Add GitHub Actions workflow that builds `coworkinc/mailflare` on each release tag (with a Turnstile site-key placeholder) and publishes a versioned Worker bundle + static assets manifest.
- [ ] Implement `packages/adapters/cf-api-uploader` (pure `fetch()`): substitutes tenant Turnstile site key in static assets, hashes & uploads via Cloudflare Workers Assets + Script Upload REST API — **zero Wrangler required**.
- [ ] Implement `packages/core/github` (pure `fetch()` + Web Crypto RS256): GitHub App JWT signing, 1-hour installation token exchange, `GET /user/installations` ownership check, webhook HMAC verification, repo tree/YAML reader, atomic multi-file Git Trees commits, and PR creation/commenting.
- [ ] Scaffold `apps/saas` with **Void + `fate` + `void/live` + `fbtee`** (`vp create fate` → Void template):
  - `void/auth` (Better Auth, `cookieCache` disabled, rate limiting), `void/db` (Drizzle/D1), `fbtee` i18n (`nkzw-tech/fbtee`), in-app Stripe billing, `void deploy`
  - Encrypted per-tenant `VoidEncryptedSecretStore`
  - GitHub App install/callback flow + 1-click starter config repo initialization (direct commit & PR modes)
  - **`void/workflows`** running `packages/core` `plan` / `apply` / `verify` directly against each user's own Cloudflare account, publishing step events to **`void/live`** (`defineLiveStream`, authorized via `onSubscribe`) and streaming straight into **`fate` Live Views**
  - Core GUI views (localized with `fbtee`): Onboarding Wizard, Fleet Overview, Instance Deep Config, Org Employee Matrix, Plan & Live Run Stream, and Employee Self-Service Mac QR / MCP / iOS Profile onboarding.
