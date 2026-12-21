# 03 — Phase 0 Spike Findings

Status: done 2026-12-21

Verified directly against live upstream [`coworkinc/mailflare`](https://github.com/coworkinc/mailflare) (`v0.6.4`, released 2026-12-20), [`coworkinc/skills`](https://github.com/coworkinc/skills), [`hieunc229/mailflare-macos`](https://github.com/hieunc229/mailflare-macos) (`v1.8`, released 2026-11-30), and the local NodeWarden / `fnox` setup.

---

## 1. Upstream `coworkinc/mailflare` (`v0.6.4`)

### Zero fork required
- `src/lib/cloudflare-api-utils.ts` (`getEmailWorkerName`) reads `env.CF_EMAIL_WORKER_NAME?.trim() || "mailflare"`. Stock upstream supports arbitrary Worker names (`mailflare-<slug>`) without patching source code.
- `wrangler.jsonc.example` in `v0.6.4` defines:
  - **4 Queues:** `inbound`, `inbound-dlq` (dead-letter queue with `max_retries: 12`, `max_batch_timeout: 1`), `outbound`, `agent`.
  - **5 Rate Limits:** `LOGIN_RATE_LIMIT` (`1001`), `AGENT_RATE_LIMIT` (`1002`), `DEVICE_LOGIN_RATE_LIMIT` (`1003`), `DAV_RATE_LIMIT` (`1004`), `DAV_WRITE_RATE_LIMIT` (`1005`).
  - **Bindings:** `DB` (D1), `BUCKET` (R2), `AI` (Workers AI), `EMAIL` (`send_email`), `IMAGES`, `ASSETS`, `WORKER_SELF_REFERENCE`.
  - **Crons:** `0 2 * * *` (backups) and `*/5 * * * *` (AI agent auto-draft recovery).

### Complete HTTP API surface (zero D1 SQL needed)
Every deep-configuration surface has an HTTP endpoint in `v0.6.4`:
- **Bootstrap & System:** `/api/setup/status`, `/api/setup/prepare`, `/api/auth/register`, `/api/auth/login`, `/api/admin/migrations`, `/api/admin/system`
- **Branding & General:** `/api/branding` (`GET`/`PUT` multipart `appName` + `icon`), `/api/admin/general`, `/api/attachment-policy`, `/api/admin/spam-filter`
- **Modular Apps & Plugins:** `/api/admin/plugins`, `/api/v1/plugins`, `/api/apps` (toggle Email, Calendar, Booking, Drive, Contacts, Calls; official plugins live in `coworkinc/plugins`)
- **Cloudflare Workers AI & Assistant:**
  - Instance: `GET`/`PUT /api/admin/agent` (`provider: "cloudflare"` requires `env.AI`, no external API key needed; `models` list + `enabled` toggle)
  - Per-mailbox: `GET`/`PUT /api/agent/settings` (`modelId`, `autoDraftEnabled`, `reviewerUserId`, `instructions`, `dailyLimit`)
  - MCP: `/api/agent/mcp-keys`, `/api/agent/mcp-credentials`
- **Domains & Deliverability:** `/api/v1/domains`, `/api/v1/domains/[id]/dns`, `/api/v1/domains/[id]/dns/setup`, `/api/deliverability/[domainId]/dmarc`, `/api/deliverability/[domainId]/mta-sts`, `/api/deliverability/[domainId]/tls-rpt`, `/api/deliverability/settings`
- **Accounts, Mailboxes & Rules:** `/api/v1/accounts`, `/api/v1/mailboxes`, `/api/accounts/[id]/mailbox-access`, `/api/routing-rules`, `/api/routing-rules/domain`, `/api/templates`, `/api/webhooks`, `/api/settings/*`
- **Backups & Storage:** `/api/v1/backups`, `/api/v1/backups/restore`, `/api/backups`, `/api/v1/storage`
- **Calls & SSO:** `/api/calls/settings`, Worker env vars `COWORKINC_OIDC_{ISSUER,CLIENT_ID,CLIENT_SECRET,LABEL,REQUIRED_CLAIMS}` + `COWORKINC_PASSWORD_LOGIN`
- **Licenses:** `POST /api/licenses/activate` (`{ licenseKey, plan: "pro" | "team" }`), `GET /api/licenses`
- **Devices & App Passwords:** `POST`/`DELETE /api/auth/device` (returns revocable JMAP device key + `sessionUrl: <origin>/jmap/session`), `/api/devices/[id]`, `/api/app-passwords`.

### Auth & Permission Findings (Critical Architectural Constraints)
- **`/api/v1/*` routes** use `Authorization: Bearer <admin-api-key>` (no Turnstile check).
- **Admin session routes** (`/api/admin/agent`, `/api/admin/general`, `/api/branding`, `/api/deliverability/*`, `/api/routing-rules/domain`, `/api/licenses/activate`, plus `/api/agent/settings` on shared mailboxes) authenticate via **session cookie** and require `Origin` matching `APP_URL` (`hasValidSessionMutationOrigin`).
- **Turnstile blocks automated login & registration (`login/route.ts` & `register/route.ts`):** When `TURNSTILE_SECRET_KEY` is set, both `POST /api/auth/register` and `POST /api/auth/login` reject requests without a valid Turnstile CAPTCHA token (`400`). Therefore, automated instances leave `TURNSTILE_SECRET_KEY` unset by default and rely on `LOGIN_RATE_LIMIT`, Passkeys, MFA/TOTP, and OIDC SSO.
- **Personal mailbox 403 (`src/lib/mailboxes/access.ts` `resolveMailboxAccess`):** Even the Primary Admin gets `403` on per-mailbox endpoints (`/api/agent/settings`, `/api/routing-rules`, `/api/templates`, `/api/settings/*`) for **personal** mailboxes owned by employees. Primary Admin *does* have full manage access on **shared mailboxes** (`support@`, `sales@`, etc.) and all instance/domain endpoints.
- **Mac device key login (`src/app/api/auth/device/route.ts`):** `POST /api/auth/device` requires the employee's email and password (and fails if `COWORKINC_PASSWORD_LOGIN=off`). Device keys are therefore minted by the **employee** during self-service Mac onboarding — never centrally by an admin holding employee passwords.
- **Durable Object export (`worker.ts`):** Mailflare exports `RealtimeHub` alongside its vinext fetch/email/queue/scheduled handlers, so zero-Wrangler SaaS upload (`cf-api-uploader`) must be spike-verified against Cloudflare's REST API for Durable Object migrations (with `void/sandbox` running `wrangler deploy` as the concrete fallback).
- **Destructive / DNS guardrails:** Match `coworkinc/skills` safety rules — require explicit confirmation flags before replacing conflicting MX records (`--confirm-mx`), removing domains/mailboxes/accounts, or restoring backups (`--confirm-destroy`).

---

## 2. Turnstile (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`)

- Confirmed in `src/components/auth/turnstile.tsx`: `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is a **build-time** constant (`process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY`), and `verifyTurnstileToken` returns `true` whenever `TURNSTILE_SECRET_KEY` is unset.
- **Design decision:** Leave Turnstile **off by default** on provisioned instances so Day-0 `/api/auth/register` and `session-admin` deep configuration work 100% automatically via HTTP (and one unmodified upstream build deploys cleanly to every instance). If an operator explicitly enables Turnstile later, Day-0 setup happens in the browser and ongoing automation runs strictly against Bearer `/api/v1/*`.

---

## 3. Licensing Across Multiple Single-Domain Instances

- Confirmed in `src/app/api/licenses/activate/route.ts` and `0060_add_license_seat_limit.sql`: licenses activate **per instance URL** against Paymug (`plan: "pro" | "team"`), and multi-account management, shared mailboxes, and custom branding require an active Pro/Team license.
- **Design decision:**
  - Product specs support `license: { plan: "pro" | "team", secretKey: "<ref>" }` (resolved from `SecretStore`).
  - Reconciler checks `GET /api/licenses` first; activates via `POST /api/licenses/activate` only when inactive or changed.
  - On unlicensed (community) instances, reconciler still converges infra, Workers AI, domain/DNS, and primary admin cleanly, and surfaces a clear plan warning if multi-user/shared-mailbox/branding fields are declared without a license.

---

## 4. Native Mac App (`hieunc229/mailflare-macos` `v1.8`) & iOS Note

- **Distribution:** GitHub Releases ships `Mailflare-v1.8.zip` directly (macOS 15.3+, built-in auto-updater).
- **Accounts & Keychain:**
  - Secrets stored in macOS Keychain under service `xyz.hieunguyen.Mailflare.account` keyed by internal `MailflareCore` account ID.
  - Display name & signature are synced automatically from the server over JMAP (`Identity/get`) — setting them via our server reconciler propagates to `Mailflare.app` automatically.
  - Sign-in accepts password, app password, or QR code payload:
    ```text
    mailflare://signin?server=<APP_URL>&email=<email>&key=<jmap_device_key>
    ```
    (`src/components/settings/sign-in-qr-utils.ts`).
- **MCP Servers in `mailflare-macos`:**
  - Stored in `UserDefaults` (`mcp.servers` JSON array of `{ id, name, url, auth: "bearer", headerName, allowedTools }`); Bearer secret stored in Keychain under `mcp.<server id>`.
- **Design decision for Phase 4 (`mac` CLI):**
  - `mac install`: downloads & extracts pinned `Mailflare-v<ver>.zip` into `/Applications/Mailflare.app` (idempotent version check).
  - `mac setup --employee <id>`: mints revocable JMAP device keys (`POST /api/auth/device`) for every product the employee belongs to, and generates a local ephemeral onboarding page / terminal view with `mailflare://signin?...` QR codes + one-click copyable credentials (never writing into `MailflareCore`'s private SQLite store directly, avoiding corruption).
  - `mac mcp --employee <id>`: provisions scoped MCP keys and writes MCP server entries for Claude Desktop / Cursor / `mailflare-macos`.
- **No iOS app yet:** On iOS, employees use the Mailflare PWA (`https://mail.<domain>`) with Web Push (powered by our persistent per-product VAPID keys) plus optional `.mobileconfig` CalDAV/CardDAV profiles for Apple Calendar & Contacts.

---

## 5. NodeWarden & `fnox` SecretStore Path

- Verified locally: `fnox 1.53.0` and `bw` (`@bitwarden/cli`) are installed via `mise`.
- NodeWarden conventions (from `joeblew999/nodewarden`):
  - `fnox` connects via `type = "bitwarden"`, `profile = "NodeWarden"` (using `~/Library/Application Support/Bitwarden CLI NodeWarden`, session cached in `~/.config/fnox/config.toml`).
  - Supports **non-interactive reads and writes** (`FNOX_NON_INTERACTIVE=1 fnox get / set / remove / exec`).
  - Folder structure:
    - `Shared` — org-wide secrets (`CLOUDFLARE_API_TOKEN`, `TURNSTILE_SECRET_KEY`, optional `OIDC_CLIENT_SECRET`, optional org license key).
    - `Projects/mailflare-provision` — per-product secrets named `<slug>__<KEY>` (e.g. `acme__CF_TOKEN`, `acme__VAPID_PRIVATE_KEY`, `acme__ADMIN_PASSWORD`, `acme__ADMIN_API_KEY`).
- **Design decision:** `packages/adapters/nodewarden` wraps `fnox` (`FNOX_NON_INTERACTIVE=1`) for `SecretStore.get/set/delete` and ships `fnox.toml.example` matching NodeWarden's `vault:audit` format.
