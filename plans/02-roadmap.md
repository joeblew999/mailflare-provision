# 02 — Implementation Roadmap

Status: next

Phased delivery plan for `mailflare-provision`. Each phase ends with a verifiable milestone before starting the next.

---

## Phase 0 — Upstream & Integration Spikes (Read-Only Verification) — Done 2026-12-21

Verify the 5 unknowns from [01-architecture.md](01-architecture.md#open-spikes-to-verify-in-phase-0) before writing provisioning code (findings recorded in [03-spike-findings.md](03-spike-findings.md)):

- [x] Audit `coworkinc/mailflare` `v0.6.4` HTTP API routes (and [`coworkinc/skills`](https://github.com/coworkinc/skills) + [`coworkinc/plugins`](https://github.com/coworkinc/plugins)) for every deep-config area (setup, migrations, general/branding, modular apps & plugins, Cloudflare Workers AI, spam filter, backups, deliverability/MTA-STS/DMARC, domains, accounts, mailboxes, shared access, aliases, routing rules, signatures, templates, webhooks, MCP keys, license activation, OIDC SSO, device login).
- [x] Verify whether `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is build-time or runtime in `v0.6.4` and check `CF_EMAIL_WORKER_NAME` behavior on non-default Worker names.
- [x] Verify Mailflare Team license behavior for multi-instance single-domain deployments.
- [x] Inspect `hieunc229/mailflare-macos` (`v1.8`) source to document its exact QR code payload, URL scheme, Keychain keys, and account/MCP configuration format.
- [x] Verify NodeWarden read + write integration path (`fnox` + Bitwarden CLI / NodeWarden API) and document the exact `fnox.toml` + folder structure.
- [x] Record findings in `plans/03-spike-findings.md` and lock down any schema adjustments.

---

## Phase 1 — Repo Scaffold, Schemas & SecretStore

- [ ] Initialize monorepo with **Bun + Vite+ (`vp`) + TypeScript** (`vp check`, `vp test`, strict no-type-assertion lint rules).
- [ ] Create `packages/core/schema`:
  - Zod schemas for `org/defaults.yaml`, `org/employees.yaml`, and `products/<slug>.yaml`
  - Deterministic spec resolver that merges org defaults + filtered employees + product overrides into a resolved `ProductDesiredState`
  - Unit tests covering validation errors, multi-account overrides, employee group resolution, and offboarding (`disabled: true`).
- [ ] Create `examples/` with realistic sanitized specs (`acme-app.example`, `acme-docs.example`) that validate in `vp test`.
- [ ] Create `packages/core/ports` (`SecretStore`, `WorkerUploader`, `Logger`) and an `InMemorySecretStore` for tests.
- [ ] Create `packages/adapters/nodewarden` implementing `SecretStore` against NodeWarden (`fnox` / vault adapter) + `fnox.toml.example`.
- [ ] Add GitHub Actions CI workflow running `vp check` and `vp test` on every push/PR.

---

## Phase 2 — Cloudflare Infra Provisioner & Stock Upstream Deploy

- [ ] Implement `packages/core/cloudflare` (pure `fetch()`, Worker-safe, idempotent):
  - Zone lookup by domain & multi-account client
  - D1 database get-or-create (with optional `jurisdiction` / `region`)
  - R2 bucket get-or-create (with optional `jurisdiction` / `location`)
  - 4 Queues get-or-create (`inbound`, `inbound-dlq`, `outbound`, `agent`)
  - Turnstile widget get-or-create (per-org or per-product)
  - Per-product least-privilege `CF_TOKEN` API token creation (scoped to single zone + Email Sending + optional Cloudflare Realtime for Calls), persisted in `SecretStore`
  - Persistent VAPID keypair generation (Web Crypto P-256) saved in `SecretStore`
  - Worker Custom Domain (`mail.<domain>`) attachment and Worker secrets sync.
- [ ] Implement `packages/adapters/wrangler-uploader`:
  - Downloads stock upstream `coworkinc/mailflare` at pinned tag (cached locally, built **once** for all products)
  - Generates per-product `wrangler.generated.jsonc` with all bindings (`DB`, `BUCKET`, 4 Queues, `AI`, `EMAIL`, `IMAGES`, 5 rate limits, crons, `CF_EMAIL_WORKER_NAME`, `APP_URL`, OIDC vars)
  - Uploads built Worker to each product's target Cloudflare account.
- [ ] Wire `apps/cli` commands: `plan`, `apply`, `deploy` (supports `--product <slug>` and `--all` with bounded concurrency).
- [ ] Prove end-to-end on a disposable test domain: infra created, second `plan` shows zero diff.

---

## Phase 3 — Deep HTTP-Only Mailflare Reconciler & Cloudflare Workers AI

- [ ] Implement `packages/core/mailflare` (pure `fetch()`, zero D1 SQL, Zod-validated responses):
  - Day-0 bootstrap: `/api/setup/status`, `/api/setup/prepare` (migrations), primary admin creation, admin login & Admin API key minting (stored in `SecretStore`)
  - Instance settings: branding/general, modular apps, spam filter, backups schedule/retention, license activation, optional Resend/AWS credentials
  - **Cloudflare Workers AI**: `PUT /api/admin/agent` (`provider: "cloudflare"`, configured models, enabled flag)
  - Domain onboarding (`/api/v1/domains`), MX/SPF/DKIM/DMARC setup (`/api/v1/domains/[id]/dns/setup`), deliverability (MTA-STS, DMARC reports)
  - Employees & accounts (`/api/v1/accounts`), disable/offboard flow, personal & shared mailboxes (`/api/v1/mailboxes`), shared mailbox access grants, aliases
  - Deep per-mailbox config: signatures, auto-replies, folders, inbox & domain routing rules, templates, **per-mailbox Workers AI settings** (`PUT /api/agent/settings`: model, instructions, reviewer, auto-draft limit), webhooks, MCP keys.
- [ ] Implement stateless `packages/core/reconcile` (`plan`, `apply`, `verify`):
  - Unified resource walk so `plan` and `apply` never disagree
  - Destructive changes (removals/disables/MX replacement) previewed by default and gated behind explicit flags (`--confirm-destroy`, `--confirm-mx`)
  - End-to-end `verify`: Worker health, Workers AI `cloudflareAvailable`, MX/SPF/DKIM/DMARC `ok`, JMAP `/jmap/session`, latest backup healthy.
- [ ] Add full in-memory conformance test suite in `vp test` (create → converge → edit → disable/remove → verify zero drift on re-apply).

---

## Phase 4 — Employee Mac App Onboarding (`mailflare-macos`)

- [ ] Implement `packages/core/macos` + `apps/cli` `mac` subcommands:
  - `mac install`: downloads & installs/updates pinned `hieunc229/mailflare-macos` release (`Mailflare-v<ver>.zip`) to `/Applications/Mailflare.app`
  - `mac setup --employee <id>`: resolves all products for that employee, mints revocable JMAP device keys (`POST /api/auth/device`), and configures `Mailflare.app` (using the cleanest import/QR/Keychain path identified in Phase 0)
  - `mac mcp --employee <id>`: generates/updates scoped MCP server configs for `mailflare-macos` / Claude Desktop / Cursor across the employee's permitted product mailboxes
  - `mac revoke --employee <id> [--device <name>]`: revokes device keys across all products on device loss or offboarding.
- [ ] Optional: generate Apple Calendar / Contacts `.mobileconfig` profile for Mailflare CalDAV/CardDAV endpoints.
- [ ] Verify end-to-end on macOS: fresh install → unified inbox across 2+ product Mailflare instances → AI assistant & MCP working.

---

## Phase 5 — Zero-Wrangler Artifact Deploy & Void SaaS Worker

- [ ] Add GitHub Actions workflow that builds stock upstream `coworkinc/mailflare` on each release tag and publishes a versioned Worker bundle + static assets manifest (for R2 / GitHub Release).
- [ ] Implement `packages/adapters/cf-api-uploader` (pure `fetch()`): uploads pre-built Mailflare assets + Worker script + bindings + Durable Object migrations directly via Cloudflare REST API — **zero Wrangler required**.
- [ ] Scaffold `apps/saas` as a **Void** Cloudflare Worker app (`void init`):
  - Multi-tenant auth, billing/plans, and UI via Void
  - Encrypted tenant `SecretStore` adapter
  - **Cloudflare Workflows** executing `packages/core` `plan` / `apply` / `verify` durably with live status updates
  - Self-serve web onboarding page generating Mac app QR codes & MCP configs for each employee.
