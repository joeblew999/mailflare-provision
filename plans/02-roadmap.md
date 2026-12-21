# 02 — Implementation Roadmap

Status: next

Phased delivery plan for `mailflare-provision`. Each phase ends with a verifiable milestone before starting the next.

---

## Phase 0 — Upstream & Integration Spikes (Read-Only Verification) — Done 2026-12-21

Verified findings recorded in [03-spike-findings.md](03-spike-findings.md):

- [x] Audit `coworkinc/mailflare` `v0.6.4` HTTP API routes, auth gates (`login/route.ts`, `register/route.ts`), and mailbox permission model (`src/lib/mailboxes/access.ts`).
- [x] Verify Turnstile CAPTCHA behavior (blocks automated HTTP `/api/auth/login` & `/api/auth/register` when enabled), stock `CF_EMAIL_WORKER_NAME` support, and `RealtimeHub` Durable Object export in `v0.6.4`.
- [x] Verify Mailflare license behavior (`AGPL v3`, per-instance Paymug activation) and confirm `mailflare-provision` stays source-configurable with zero license-bypass logic.
- [x] Inspect `hieunc229/mailflare-macos` (`v1.8`) source for QR payload (`mailflare://signin?...`), Keychain service, password requirement on `POST /api/auth/device`, JMAP identity sync, and MCP config storage.
- [x] Verify NodeWarden + `fnox 1.53.0` read/write workflow and folder conventions (`Shared`, `Projects/mailflare-provision`).
- [x] Verify Void SDK (`void/auth`, `void/db`, `void/workflows`, `void/live`, `void/sandbox`) vs Void Platform capabilities, plus `nkzw-tech/fate` and `nkzw-tech/fbtee`.

---

## Phase 1 — Repo Scaffold, Schemas & Universal `fnox` SecretStore — Done 2026-12-21

- [x] Initialize monorepo with **Bun + Vite+ (`vp`) + TypeScript** (`vp check`, `vp test`, strict no-type-assertion lint rules, Worker-safety import guard on `packages/core`).
- [x] Create `packages/core/schema`:
  - Zod schemas for `org/defaults.yaml`, `org/employees.yaml`, and `instances/<slug>.yaml` (`domains: [...]` with 1 domain default, multi-domain supported; configurable `mailflare.repo` + `ref`; 2 token modes: `auto-mint` | `two-token`; admin-owned instance & shared-mailbox deep config)
  - Deterministic spec resolver merging org defaults + filtered employees + instance overrides into `InstanceDesiredState`
  - Unit tests covering validation errors, 1-domain & multi-domain instances, multi-account overrides, employee group resolution, and offboarding (`disabled: true`).
- [x] Create `examples/` with sanitized specs (`acme-app.example`, `acme-multi.example`) and `fnox.toml.example` (NodeWarden profile template + comments for other `fnox` providers) validated by `vp test`.
- [x] Create `packages/core/ports` (`SecretStore`, `WorkerUploader`, `ConfigRepo`, `Logger`) plus `InMemorySecretStore` and `InMemoryConfigRepo` for tests.
- [x] Create `packages/adapters/fnox` implementing `SecretStore` over `fnox` (`FNOX_NON_INTERACTIVE=1`, secret values passed on stdin) — works with NodeWarden for our team and any `fnox` backend for external CLI users.
- [x] Create `packages/adapters/local-fs` (`LocalFsConfigRepo`) and starter `apps/cli` (`validate --config <dir> [--instance <slug>] [--json]`).
- [x] Add GitHub Actions CI workflow running `vp check`, `vp test`, and CLI `validate` on every push/PR.

---

## Phase 2 — Cloudflare Infra Provisioner & Stock Upstream Deploy

- [ ] Implement `packages/core/cloudflare` (pure `fetch()`, Worker-safe, idempotent):
  - Zone lookup by domain & multi-account client
  - Prefilled 1-click Cloudflare token creation URL generator + token permission verifier (`tokens check` / `tokens guide`) for `two-token` mode
  - Auto-mint per-instance scoped `CF_TOKEN` (single or multi-zone + Email Sending + optional Cloudflare Realtime) for `auto-mint` mode
  - D1 database get-or-create (optional `jurisdiction` / `region`)
  - R2 bucket get-or-create (optional `jurisdiction` / `location`)
  - 4 Queues get-or-create (`inbound`, `inbound-dlq`, `outbound`, `agent`)
  - Persistent VAPID keypair generation (Web Crypto P-256) saved in `SecretStore`
  - Worker Custom Domain (`mail.<primary-domain>`) attachment and Worker secrets sync (no `TURNSTILE_SECRET_KEY` by default so automated HTTP provisioning works cleanly).
- [ ] Implement `packages/adapters/wrangler-uploader`:
  - Fetches stock upstream `coworkinc/mailflare` (or configured `mailflare.repo` @ `ref`) cached locally, built **once** across all instances
  - Generates per-instance `wrangler.generated.jsonc` with all `v0.6.4` bindings (`DB`, `BUCKET`, 4 Queues, `AI`, `EMAIL`, `IMAGES`, 5 rate limits, crons, `CF_EMAIL_WORKER_NAME`, `APP_URL`, OIDC vars)
  - Uploads built Worker to each instance's target Cloudflare account.
- [ ] Wire `apps/cli` commands (all supporting `--json` output for teammates, CI, and AI agents): `doctor`, `tokens guide`, `plan`, `apply`, `deploy`, `upgrade` (backup → canary → migrate → verify), `rollback`, `destroy` (`--confirm-destroy <slug>`, keeps D1/R2 unless `--purge-data`), `onboard invite`, supporting `--instance <slug>` or `--all` with bounded concurrency.
- [ ] Prove end-to-end against our separate private user config repo (Customer #1) on a disposable test domain: infra created, second `plan` shows zero diff.

---

## Phase 3 — Deep HTTP-Only Mailflare Reconciler & Cloudflare Workers AI

- [ ] Implement `packages/core/mailflare` (pure `fetch()`, zero D1 SQL, strict Zod validation):
  - **`public-v1` client (Bearer Admin API key):** domains, DNS audit/setup, accounts, mailboxes, plugins, backups, storage
  - **`session-admin` client (Primary Admin session cookie + `Origin: <APP_URL>`, pinned to `v0.6.4`):** Day-0 `/setup` + migrations + primary admin, branding/general, modular apps, spam filter, **Cloudflare Workers AI** (`PUT /api/admin/agent`), **shared-mailbox AI assistant** (`PUT /api/agent/settings`), shared-mailbox signatures/rules/templates, domain routing rules, deliverability (DMARC/MTA-STS/TLS-RPT), webhooks, optional license activation (`POST /api/licenses/activate`), and triggering password-reset onboarding emails to `personalEmail` on new accounts (zero stored employee passwords).
- [ ] Implement stateless `packages/core/reconcile` (`plan`, `apply`, `verify`):
  - Unified walk with strict ordering (Domain + DNS/Sending verified before employee reset emails; single cached admin session per run respecting `LOGIN_RATE_LIMIT`)
  - Respects admin-owned vs personal-mailbox boundary (never touches personal folders/rules/signatures/AI prompts)
  - Supports `status: archived` soft retire, explicit guardrails (`--confirm-mx`, `--confirm-destroy`), and safe `upgrade` (pre-upgrade backup → canary → Worker version deploy → `POST /api/admin/migrations` → `verify` circuit breaker)
  - End-to-end `verify`: Worker health, Workers AI `cloudflareAvailable`, MX/SPF/DKIM/DMARC `ok`, JMAP `/jmap/session`, latest backup <48h old.
- [ ] Add full in-memory conformance test suite in `vp test` (create → converge → edit → offboard → zero drift on re-apply).

---

## Phase 4 — Employee Self-Service Mac App Onboarding (`mailflare-macos`) & iOS Profiles

- [ ] Implement `packages/core/macos` + `apps/cli` `mac` subcommands:
  - `mac install`: downloads & installs/updates pinned `hieunc229/mailflare-macos` release (`Mailflare-v<ver>.zip`) to `/Applications/Mailflare.app`
  - `mac setup --employee <id>`: resolves all instances for that employee, prompts the **employee** to authenticate with their own password once per instance (`POST /api/auth/device`), and renders a local ephemeral onboarding page / terminal view with `mailflare://signin?server=...&email=...&key=...` QR codes + one-click copy (keys go straight into **macOS Keychain**; passwords never stored)
  - `mac mcp --employee <id>`: guides/writes MCP server configs for `mailflare-macos` / Claude Desktop / Cursor
  - `mac revoke --employee <id> [--device <name>]`: revokes a named device key across instances.
- [ ] Optional: generate Apple Calendar / Contacts `.mobileconfig` profile for Mailflare CalDAV/CardDAV endpoints (helpful on both macOS and iOS while no native iOS app exists).
- [ ] Verify end-to-end on macOS: fresh install → unified inbox across 2+ Mailflare instances → Workers AI & MCP working.

---

## Phase 5 — Worker Upload Spike, GitHub App GitOps & Void + `fate` SaaS GUI

See [04-github-gitops-gui.md](04-github-gitops-gui.md) for the full design.

- [ ] **Phase 5.0 (Go/No-Go Spike):** Build `coworkinc/mailflare` `v0.6.4` once in GitHub Actions and verify deploying its vinext assets + `RealtimeHub` Durable Object migrations via pure `fetch()` (`packages/adapters/cf-api-uploader`). If Cloudflare's REST API blocks any vinext/DO step, lock in the **`void/sandbox`** (`wrangler deploy` in container) adapter instead before building `apps/saas`.
- [ ] Implement `packages/core/github` (pure `fetch()` + Web Crypto RS256): GitHub App JWT signing, 1-hour installation token exchange, `GET /user/installations` ownership check, webhook HMAC verification, `GitHubAppConfigRepo` implementing `ConfigRepo`, atomic multi-file Git Trees commits, and PR creation/commenting.
- [ ] Scaffold `apps/saas` with **Void + `fate` + `void/live` + `fbtee` + `react-aria-components`** (`vp create fate` → Void template):
  - `void/auth` (Better Auth, `cookieCache` disabled, rate limiting) + 3-role workspace RBAC (`owner` / `maintainer` / `employee`), `void/db` (Drizzle/D1), `fbtee` i18n (`nkzw-tech/fbtee`) + `react-aria-components` `I18nProvider` (RTL-ready), bespoke `src/ui/` kit on Tailwind v4 + `@nkzw/stack` + `lucide-react`, in-app Stripe billing, `void deploy`
  - **`VoidEncryptedSecretStore`** in Void D1 (`tenant_secrets` table, per-workspace AES-256-GCM DEK + AAD wrapped by rotatable `SECRETS_MASTER_KEY_V*`, crypto-shredding on workspace delete, optional one-time non-stored Cloudflare Deploy Token)
  - Per-instance active-run locking + GitHub webhook commit-SHA loop guard + daily scheduled `verify` drift/backup cron with owner alerts
  - GitHub App install/callback flow + 1-click starter config repo initialization (direct commit & PR modes)
  - **`void/workflows`** running `packages/core` `plan` / `apply` / `upgrade` / `verify` directly against each user's own Cloudflare account, publishing step events to **`void/live`** (`defineLiveStream`, authorized via `onSubscribe`) and streaming straight into **`fate` Live Views**
  - Core GUI views (keyboard-first with `⌘K` palette, localized with `fbtee`): Onboarding Wizard, Fleet Overview, Instance Deep Config, Org Employee Matrix (`Table`), Plan & Live Run Stream (`Tree` diff + approval `AlertDialog`), and Employee Self-Service Mac QR / MCP / iOS Profile onboarding.
