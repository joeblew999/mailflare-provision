# 05 — Operations, Reliability & Product Specification

Status: ready

Closes Day-2 operational, reliability, security, and SaaS product requirements so `mailflare-provision` holds up in production for both internal fleets and external users.

---

## 1. Strict Reconcile Ordering (Employee Onboarding & Outbound Sending)

Creating an employee (`POST /api/v1/accounts`) with a discarded temporary password and triggering a password-reset email fails silently if outbound sending is not active yet.

- **Required apply order per instance:**
  1. Pre-flight `doctor` check (Cloudflare token valid, `SecretStore` unlocked, Mailflare reachable if existing)
  2. Cloudflare infra (`D1`, `R2`, 4 Queues, Worker deploy, Custom Domain, scoped `CF_TOKEN`, Worker secrets)
  3. Day-0 `/setup/prepare` + migrations + Primary Admin + persistent `ADMIN_API_KEY`
  4. Instance settings (branding, modular apps, Cloudflare Workers AI, spam, backups, optional license)
  5. Domains onboard + DNS/Email Routing/Sending setup (`mx`, `spf`, `dkim`, `dmarc`) + verify outbound sending active
  6. Shared mailboxes + shared-mailbox Workers AI settings + domain routing rules + webhooks + MCP keys
  7. Employee accounts + shared mailbox access grants
  8. Trigger password-reset / OIDC setup email to `personalEmail` **only if outbound sending passed step 5**; otherwise keep the account pending and report an explicit `onboard invite` action once sending is active.

---

## 2. Safe Fleet Upgrades (`v0.6.4` → `v0.6.5`+)

Uploading a new Mailflare Worker build does **not** run D1 migrations (`POST /api/admin/migrations` does). Fleet upgrades follow a strict 5-step pipeline:

1. **Pre-upgrade backup:** Trigger `POST /api/backups` on each target instance; abort that instance if backup fails.
2. **Canary first:** Upgrade one canary instance (`canary: true` in spec, or `--instance <slug>`) before rolling out `--all`.
3. **Versioned Worker deploy:** Upload the new Worker version while recording the previous Cloudflare Worker Version ID for instant rollback.
4. **Apply pending D1 migrations:** Check `GET /api/admin/migrations` and apply via `POST /api/admin/migrations` (idempotent).
5. **Post-upgrade `verify` + circuit breaker:** Run full `verify()` (health, Workers AI, DNS, JMAP). If the canary or any instance fails, **halt** the remaining fleet rollout and print the rollback command.

---

## 3. Concurrency Locks & Webhook Loop Prevention

- **Per-instance serialization:**
  - In `apps/saas`: enforce a single active Workflow lock per `(workspaceId, instanceSlug)` in Void D1 (queue or reject overlapping `apply`/`upgrade` runs).
  - In `apps/cli` CI: document GitHub Actions `concurrency` group per branch/repo.
- **GitHub webhook loop guard:** Every commit written by `apps/saas` is tagged and its commit SHA is recorded in `workflow_runs`; incoming `push` webhooks for already-recorded `apps/saas` commits are ignored so GUI commits never trigger duplicate runs.

---

## 4. Rate Limits, Partial-Failure Recovery & Immutable Secrets

- **Mailflare rate limits (`LOGIN_RATE_LIMIT = 20/min`, `DEVICE_LOGIN_RATE_LIMIT = 10/min`):**
  - Authenticate Primary Admin **once per run**, reuse that single in-memory session cookie across all `session-admin` calls, and use the persistent `ADMIN_API_KEY` for all `/api/v1/*` calls.
  - Honor `Retry-After` headers with exponential backoff on `429` / `5xx`.
- **Cloudflare API limits (1,200 req / 5 min) & partial-failure adoption:**
  - Deterministic resource names (`mailflare-<slug>`, `mailflare-<slug>-raw`, `mailflare-<slug>-inbound`, etc.) ensure any interrupted `apply` cleanly **adopts** already-created resources on re-run without duplicates.
  - Bounded default concurrency (`--concurrency 4`).
- **Immutable push keys:** `VAPID_PRIVATE_KEY` is generated once and never overwritten on re-apply unless explicitly requested via `--rotate-vapid` (overwriting breaks every existing browser Web Push subscription).

---

## 5. Decommissioning & Safe `destroy`

Two explicit end-of-life states:

1. **Soft retire (`status: archived` in `instances/<slug>.yaml`):** Disables inbound routing and non-admin logins, takes a final backup, and leaves D1 + R2 intact for compliance/retention.
2. **Hard destroy (`destroy --instance <slug> --confirm-destroy <slug>`):** Requires exact slug confirmation; cleans up Mailflare domain & Cloudflare Email Routing rules, removes Custom Domain and Worker, and **preserves D1 and R2 by default** unless `--purge-data` is also explicitly passed.

---

## 6. Backup & Disaster Recovery Honesty

- Mailflare's built-in daily backup (`0 2 * * *`) exports **D1 tables only** as unencrypted JSON into the **same** R2 bucket — it does not back up raw emails, attachments, or Drive files.
- `mailflare-provision` ensures:
  - D1 Time Travel (automatic 30-day recovery) + Mailflare daily JSON backups enabled (`retentionDays: 30` default).
  - `verify` fails if the latest backup is missing, failed, or older than 48 hours.
  - Optional external object storage (`B2` / `S3`) supported declaratively in `instances/<slug>.yaml` for off-Cloudflare durability.

---

## 7. Pre-Flight `doctor` & Credential Health

Every `plan` / `apply` / `verify` (and standalone `mailflare-provision doctor`) verifies before mutating anything:
- `SecretStore` unlocked and readable (`fnox` / NodeWarden or workspace DEK).
- Cloudflare deploy token & runtime `CF_TOKEN` valid via `/user/tokens/verify` with required permissions.
- Existing instance `ADMIN_API_KEY` accepted by `GET /api/v1/domains`.
- Actionable remediation printed if any token was manually rotated or revoked.

---

## 8. Official Bundled Plugins vs Custom Third-Party Plugins

- **Standard builds (CLI & SaaS):** Official `coworkinc/mailflare` release bundles all official plugins (`coworkinc/plugins`); per-instance config toggles them at runtime via `/api/v1/plugins`.
- **Custom third-party plugins:** Supported via CLI custom-build mode (`mailflare.plugins` in `org/defaults.yaml`). Arbitrary untrusted third-party plugin builds are **not** executed inside multi-tenant `apps/saas`.

---

## 9. SaaS Product Value & Tiers (`apps/saas`)

To deliver ongoing value beyond a one-time installer:

- **Scheduled daily `verify` cron:** Runs read-only health & drift checks across active workspaces (MX/SPF/DKIM/DMARC, Workers AI availability, JMAP reachability, backup freshness) and alerts Workspace Owners on failure.
- **One-click safe fleet upgrades:** Guided backup → canary → migrate → verify rollouts when new `coworkinc/mailflare` releases ship.
- **Instant team lifecycle:** Single-click employee onboarding/offboarding across every product instance + self-service Mac QR & MCP onboarding.
- **Proposed SaaS tiers (via in-app Stripe billing):**
  - **Free / Hobby:** 1 instance, manual `plan`/`apply`, direct commit mode, community support.
  - **Team / Pro:** Unlimited instances, 3-tier RBAC (`owner`/`maintainer`/`employee`), PR review mode, auto-apply on GitHub push, daily scheduled `verify` alerts, canary upgrades, self-service employee Mac onboarding.
