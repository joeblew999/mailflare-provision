# 01 — Architecture

Status: ready

## Goal

Provide an easy, idempotent, deeply configurable provisioning system for [Mailflare](https://github.com/coworkinc/mailflare) on Cloudflare that works cleanly for **both our own multi-product company setup and any external team or SaaS user**:

- **Flexible instance topology:** **1 product = 1 domain = 1 isolated Mailflare instance** as our primary pattern, while supporting **multiple domains per instance** (`domains: [...]`) for users who want to share one Worker/database/license across several small domains.
- **Deep Mailflare configuration** within Mailflare's true admin HTTP boundary: branding, modular apps & plugins, **Cloudflare Workers AI**, shared-mailbox AI assistant instructions/reviewers/auto-drafts, backups, spam protection, deliverability/MTA-STS/DMARC, OIDC SSO, accounts, personal & shared mailboxes, aliases, shared signatures, domain routing rules, webhooks, and admin/shared MCP keys.
- **Employee self-service Mac app onboarding** for the native [`hieunc229/mailflare-macos`](https://github.com/hieunc229/mailflare-macos) client (unified inbox across all instances + MCP integration; PWA + Web Push + optional CalDAV/CardDAV on iOS until a native iOS app exists).
- **Zero-split-brain secrets:** one authoritative `SecretStore` per workspace (`fnox`/NodeWarden for CLI workspaces; envelope-encrypted Void D1 for SaaS workspaces) and **zero employee passwords stored anywhere**.
- **Dual runtime from day one:** runs identically in **CLI** (`apps/cli`) and inside a **Void** Cloudflare Worker SaaS (`apps/saas` via `void/workflows`) that provisions directly into **end users' own Cloudflare accounts**.

---

## Locked-In Design Decisions (Resolved Contradictions)

Every boundary below was verified directly against `coworkinc/mailflare` `v0.6.4` source code ([03-spike-findings.md](03-spike-findings.md)):

1. **No Turnstile by default on provisioned instances.** In `v0.6.4`, setting `TURNSTILE_SECRET_KEY` causes both `/api/auth/register` and `/api/auth/login` to reject automated HTTP calls without a CAPTCHA token. Provisioned instances rely on Mailflare's built-in `LOGIN_RATE_LIMIT`, Passkeys, MFA/TOTP, and OIDC SSO so Day-0 bootstrap and deep HTTP reconciliation work 100% automatically. *(Opting into Turnstile requires manual browser `/setup` and restricts ongoing automation to Bearer `/api/v1/*` routes only.)*
2. **Hard Admin vs Personal Mailbox boundary (zero SQL, zero employee passwords).** In `v0.6.4` (`src/lib/mailboxes/access.ts`), even the Primary Admin gets `403` on per-mailbox endpoints (`/api/agent/settings`, `/api/routing-rules`, `/api/templates`, `/api/settings/*`) for **personal** mailboxes owned by employees. Therefore:
   - `mailflare-provision` strictly manages **instance-level settings, domains, accounts, domain routing rules, and shared mailboxes** (`support@`, `sales@`, `hello@`, including their Workers AI prompts, reviewers, auto-draft limits, and shared signatures).
   - **Personal mailbox settings** (personal signatures, personal inbox rules, personal AI prompts) belong to the employee (or are applied when the employee authenticates as themselves during self-service onboarding).
3. **Zero stored employee passwords; employee-driven Mac onboarding.** `POST /api/auth/device` requires the employee's email + password (and fails if `COWORKINC_PASSWORD_LOGIN=off`). Therefore:
   - When `mailflare-provision` creates a new employee account (`POST /api/v1/accounts`), it generates a random one-time password, immediately triggers Mailflare's password-reset email to `personalEmail`, and discards the temporary password. (When OIDC SSO is enabled, keep `COWORKINC_PASSWORD_LOGIN` enabled so `mailflare-macos` remains compatible.)
   - **The employee** runs `mailflare-provision mac setup` on their own Mac (or opens the self-service onboarding screen) and authenticates with their own password once per instance; JMAP device keys go straight into their **macOS Keychain**.
4. **One secret owner per workspace (two clear modes, no split-brain):**
   - **CLI-operated workspace** (internal ops & CLI users): config in GitHub (cloned locally); secrets **only in `fnox`** (NodeWarden for our team; any `fnox` vault for others).
   - **SaaS-operated workspace** (`apps/saas`): config in the user's private GitHub repo (via GitHub App); customer infra/admin secrets **only in `apps/saas`'s envelope-encrypted Void D1**. Running the CLI against a SaaS workspace calls `apps/saas`'s API to trigger a Workflow rather than duplicating secrets into a second vault.
5. **Pure TypeScript (`fetch`-only) core + Void SDK (no OpenTofu, no Void Platform):**
   - OpenTofu cannot run inside a Cloudflare Worker.
   - Void Platform deploys everything into *one operator's* Cloudflare account via Workers for Platforms + external Postgres; it cannot deploy into end users' own Cloudflare accounts.
   - `apps/saas` uses the **Void SDK** (`void/auth`, `void/db`, `void/workflows`, `void/live`) + **`fate`** + **`fbtee`** + in-app Stripe billing, running `packages/core` directly against each user's own Cloudflare account.
6. **Zero-Wrangler Worker upload verified via explicit Phase 5.0 spike (with `void/sandbox` fallback):**
   - `coworkinc/mailflare` exports Durable Object `RealtimeHub` plus vinext multi-asset output. Phase 5 starts with a go/no-go spike for `cf-api-uploader` (pure `fetch()` Workers Assets + Script + Durable Object migrations). If Cloudflare's REST API has any vinext/DO snag, the concrete fallback is running `wrangler deploy` inside a **Void Sandbox (`void/sandbox`)** container on Cloudflare.

---

## Actors & Responsibilities

### Human Actors
| Actor | Workspace Role (`apps/saas`) | Owns & Touches |
|---|---|---|
| **Platform Operator** *(Us)* | Operator | Public `mailflare-provision` repo, GitHub App registration, hosted Void SaaS Worker, platform secrets (`SECRETS_MASTER_KEY_V*`, `GITHUB_APP_PRIVATE_KEY`, `STRIPE_SECRET_KEY`), pinned upstream Mailflare releases. Never holds employee passwords or Mac device keys. |
| **Workspace Owner** *(Customer Admin — or us in CLI mode)* | `owner` | Their own Cloudflare account(s), their private GitHub config repo, billing (in SaaS), destructive approvals (`--confirm-mx`, `--confirm-destroy`), and their workspace secrets (`fnox`/NodeWarden in CLI, or workspace DEK in SaaS). |
| **Ops Maintainer / AI Agent** | `maintainer` | Edits `org/*.yaml` & `instances/*.yaml` via Git/PRs or GUI, runs `plan` / `verify`, and triggers non-destructive `apply` (or opens PRs in PR mode). Cannot change billing or delete the workspace. |
| **Employee / Mailbox User** | `employee` *(self-service only)* | Sets their own password/passkey/MFA via reset/SSO email, runs self-service Mac (`Mailflare.app`) & iOS onboarding (JMAP device keys in their macOS Keychain), manages personal mailbox settings in Mailflare. Cannot edit GitHub config or run `apply`. |
| **External Correspondent** | None | Sends/receives email to deployed Mailflare instances, uses public Booking links & Calls invites. |

### Two-Repo Dogfooding Model (Customer #1)
1. **`mailflare-provision` (public — this repo):** Engine, CLI, Void + `fate` SaaS GUI, Zod schemas, `plans/`, and sanitized `examples/`. Zero real domains, employees, or secrets.
2. **Private user config repo (e.g. `mailflare-config`, private):** Our own team acts as Customer #1 — storing real `org/defaults.yaml`, `org/employees.yaml`, `instances/<product>.yaml`, and `fnox.toml` (NodeWarden) in a separate private repo. Proves both CLI (`--config ../mailflare-config`) in Phases 1–4 and GitHub App GitOps in Phase 5 end-to-end.
3. *(Phase 5 optional)* **`mailflare-config-template` (public GitHub Template):** Enables 1-click private config repo creation for external SaaS users.

---

## Topology: Isolated Instances (1 Domain Default, N Supported)

Each declared instance (`instances/<slug>.yaml`) gets an isolated Cloudflare stack:

| Resource | Naming convention (`<slug>` e.g. `acme-app`) | Purpose |
|---|---|---|
| Worker | `mailflare-<slug>` | Stock upstream Mailflare (`v0.6.4+`), `CF_EMAIL_WORKER_NAME=mailflare-<slug>` |
| Custom domain | `mail.<primary-domain>` (`APP_URL=https://mail.<primary-domain>`) | Clean instance URL, JMAP, CalDAV/CardDAV, MCP, OIDC callback |
| D1 database | `mailflare-<slug>` | Isolated DB, optional jurisdiction (`eu` / `fedramp`) or region hint |
| R2 bucket | `mailflare-<slug>-raw` | Isolated raw mail, attachments, Drive, backups (or B2/S3 override) |
| Queues (4) | `mailflare-<slug>-inbound`, `mailflare-<slug>-inbound-dlq`, `mailflare-<slug>-outbound`, `mailflare-<slug>-agent` | Matches upstream `v0.6.4` queue topology including DLQ |
| Durable Object | `RealtimeHub` (exported by Mailflare `worker.ts`) | Realtime inbox updates |
| Bindings | `AI` (Workers AI), `EMAIL` (`send_email`), `IMAGES`, `ASSETS`, `WORKER_SELF_REFERENCE`, 5 rate limits | Full upstream Mailflare feature set |
| Crons | `0 2 * * *` (backups), `*/5 * * * *` (AI agent queue) | Automated backups and Workers AI draft recovery |
| Runtime `CF_TOKEN` | Least-privilege token scoped **only** to this instance's zone(s) | DNS, Zone Read/Settings, Email Routing Rules, Account Email Sending, optional Cloudflare Realtime (Calls) |

### Multi-Account Support
Every instance spec supports an optional `cloudflare.accountId`, defaulting to `org/defaults.yaml`'s `cloudflare.accountId`. This supports one Cloudflare account for all internal products by default, separate accounts per product/client, and per-customer Cloudflare accounts (BYO-Cloudflare) in `apps/saas`.

---

## Cloudflare Token Modes (Safe for Both Internal Ops & External Users)

Provisioning Mailflare needs a **deploy/provision token** (Workers, D1, R2, Queues, Routes) and a **runtime `CF_TOKEN`** (Zone DNS/Settings/Email Routing + Email Sending + optional Calls).

1. **Auto-mint mode (ideal for internal CLI ops):** If the provisioner token includes `Account API Tokens: Edit`, `packages/core/cloudflare` automatically mints a least-privilege per-instance `CF_TOKEN` scoped strictly to that instance's zone(s) and saves it in `SecretStore`.
2. **Guided 2-token mode (ideal for external CLI & SaaS users):** Generates Cloudflare's **prefilled 1-click token creation URLs** (matching `coworkinc/mailflare`'s `deploy-cloudflare.md`) for both the scoped deploy token and runtime `CF_TOKEN`, validates permissions via Cloudflare's token verify API, and stores them in `SecretStore` without ever requesting token-creation rights.

---

## Declarative Configuration Model

Because `mailflare-provision` is **public**, real config files live in each user's **own private GitHub repository** — cloned locally (`--config <dir>`) in CLI mode, and connected via a least-privilege **GitHub App** in SaaS mode ([04-github-gitops-gui.md](04-github-gitops-gui.md)). This repo ships only sanitized `examples/` and Zod schemas.

```text
<private-config-repo>/
├── org/
│   ├── defaults.yaml         # Pinned Mailflare repo/ref & macOS version, default CF accountId,
│   │                         # Workers AI defaults, apps, backups, spam, OIDC SSO defaults
│   └── employees.yaml        # Single directory of all employees, teams/groups,
│                             # personalEmail (for onboarding/reset), disabled flag
└── instances/
    ├── product-a.yaml        # 1 domain (recommended per product), branding, shared mailboxes,
    └── product-b.yaml        # domain routing rules, shared-mailbox AI prompts, webhooks, MCP
```

### Deep Configuration Coverage

1. **Org Defaults (`org/defaults.yaml`)**
   - `mailflare`: `{ repo: "coworkinc/mailflare", ref: "v0.6.4", plugins?: { ... } }` (configurable source; zero license-bypass logic)
   - `macos`: `{ repo: "hieunc229/mailflare-macos", version: "1.8" }`
   - `cloudflare`: `{ accountId, tokenMode: "auto-mint" | "two-token", jurisdiction?, region? }`
   - `ai`: `{ provider: "cloudflare", enabled: true, models: [...], defaultModel: "..." }` (or optional OpenAI-compatible override)
   - `apps`: toggleable modular apps (`email`, `calendar`, `booking`, `drive`, `contacts`, `calls`)
   - `backups`: `{ enabled: true, schedule: "daily", retentionDays: 30 }`
   - `spam`: spam filter policy
   - `security`: optional OIDC SSO (`issuer`, `clientId`, `label`, `requiredClaims`; `passwordLogin` kept enabled when `mailflare-macos` is used)
   - `deliverability`: DMARC policy (`none` | `quarantine` | `reject`), DMARC reporting, MTA-STS policy

2. **Shared Employee Directory (`org/employees.yaml`)**
   - One entry per person: `id`, `name`, `localPart`, `personalEmail`, `groups`, `defaultRole`, `timeZone`, `disabled: false`.
   - **Single-point lifecycle:**
     - Add an employee once → `apply --all` creates their account + personal mailbox + shared mailbox access across every instance targeting their groups, and sends their onboarding reset/SSO link to `personalEmail`.
     - Set `disabled: true` once → `apply --all` disables their account across every instance (immediately invalidating sessions & device keys).

3. **Per-Instance Spec (`instances/<slug>.yaml`)**
   - `slug`, `domains: [ ... ]` (primary domain first; `appUrl` defaults to `https://mail.<domains[0]>`), optional `cloudflare.accountId` / `jurisdiction`
   - `branding`: `appName`, icon path, outbound attachment max MB, Drive storage limit GB
   - `apps`: per-instance modular app overrides
   - `mailProviders`: per-domain receiving (`cloudflare` | `resend` | `ses`) and sending (`cloudflare` | `resend` | `ses`)
   - `members`: select employees by `groups` and/or explicit `employees` list, with per-instance role/alias overrides
   - `sharedMailboxes`: e.g. `support@`, `sales@`, `hello@`, `billing@` with display names, member access levels (`read_only` | `send_on_behalf` | `send_as` | `full_access`), auto-replies, signatures, aliases, folders, templates, inbox rules, and **Cloudflare Workers AI assistant config** (`enabled`, `modelId`, `autoDraftEnabled`, `reviewer`, `dailyLimit`, `instructions`)
   - `domainRoutingRules`: domain-level routing rules (store, forward, reject)
   - `webhooks`: admin event subscriptions
   - `mcp`: admin / shared-mailbox scoped MCP keys
   - `license`: optional `{ plan: "pro" | "team", secretKey }` (resolved from `SecretStore`; skipped cleanly if unset or already active)

---

## Ownership & Reconciliation Rules

### 1. Infra vs App DNS Ownership
- **Cloudflare Provisioner (`packages/core/cloudflare`)** owns: D1, R2, 4 Queues, Worker deployment + bindings + secrets, Worker Custom Domain (`mail.<primary-domain>`), and `CF_TOKEN`.
- **Mailflare Reconciler (`packages/core/mailflare`)** owns: Day-0 `/setup`, migrations, domain onboarding via `/api/v1/domains` (so Mailflare configures Email Routing + MX/SPF/DKIM/DMARC via its scoped `CF_TOKEN`), and all admin-owned in-app configuration.
- **`verify`** independently audits both layers (Worker health, Workers AI binding active, MX/SPF/DKIM/DMARC `ok`, JMAP `/jmap/session` live, latest backup healthy).

### 2. Managed vs User-Owned Data & Destructive Guardrails
- **Strictly converged (org-owned):** Cloudflare infra, Worker env/secrets, Workers AI config, spam filter, backups, deliverability/MTA-STS, modular apps, OIDC SSO, employee `disabled` status, shared mailboxes + shared AI/rules/access, domain routing rules, declared webhooks/MCP keys.
- **User-owned (never touched by admin reconcile):** personal mailbox folders, personal inbox rules, personal signatures, personal templates, personal AI prompts, emails, calendars, drive files.
- **Destructive guardrails:** replacing conflicting MX records requires `--confirm-mx`; removing domains, mailboxes, accounts, or restoring backups requires `--confirm-destroy`.

### 3. Upstream API Boundary Split (`public-v1` vs `session-admin`)
Inside `packages/core/mailflare`:
- **`public-v1` client** (Bearer Admin API key): `/api/v1/domains`, `/api/v1/accounts`, `/api/v1/mailboxes`, `/api/v1/plugins`, `/api/v1/backups`, `/api/v1/storage`. Stable public API.
- **`session-admin` client** (short-lived Primary Admin session cookie + `Origin: <APP_URL>`, pinned to `v0.6.4`): `/api/setup/*`, `/api/auth/register`, `/api/auth/login`, `/api/admin/agent`, `/api/agent/settings` (shared mailboxes), `/api/branding`, `/api/admin/general`, `/api/admin/spam-filter`, `/api/deliverability/*`, `/api/routing-rules`, `/api/webhooks`, `/api/licenses/activate`. Every response is Zod-validated so upstream drift fails loudly before mutating anything.

---

## Package Architecture (Hexagonal / Ports & Adapters)

Built on **Bun + Vite+ (`vp`) + TypeScript**:

```text
mailflare-provision/
├── plans/                        # Architecture, roadmap, spike findings, GitOps/GUI design
├── examples/                     # Sanitized *.example org/ and instances/ specs + fnox.toml.example
├── packages/
│   ├── core/                     # ZERO Node APIs — pure TS + fetch() + Web Crypto
│   │   ├── schema/               # Zod schemas & spec merger (defaults + employees + instance)
│   │   ├── ports/                # SecretStore, WorkerUploader, ConfigRepo, Logger
│   │   ├── cloudflare/           # Idempotent CF REST client + prefilled token URL builder
│   │   ├── mailflare/            # HTTP-only Mailflare client (public-v1 + session-admin)
│   │   ├── github/               # GitHub App RS256 JWT + atomic Git Trees API client
│   │   ├── reconcile/            # Stateless plan() / apply() / verify() engine
│   │   └── macos/                # Employee self-service Mac onboarding & JMAP device login helper
│   └── adapters/
│       ├── fnox/                 # Universal CLI SecretStore via fnox (NodeWarden for us;
│       │                         # 1Password / Keychain / age / Bitwarden / cloud for others)
│       ├── wrangler-uploader/    # Day-1 WorkerUploader using built upstream + wrangler deploy
│       └── cf-api-uploader/      # Phase 5: pure-fetch uploader (or void/sandbox fallback)
├── apps/
│   ├── cli/                      # Local & CI CLI (plan, apply, verify, deploy, tokens, mac)
│   └── saas/                     # Phase 5: Void + fate + void/live + fbtee GUI + void/workflows
└── .github/workflows/            # CI (vp check, vp test) + Mailflare release artifact builder
```

---

## Secret Ownership Map (3 Strict Boundaries)

1. **Employee / Mailbox-User Secrets** (passwords, passkeys, MFA, Mac JMAP device keys, personal MCP/API keys): **Never stored in `mailflare-provision`.** Live only in the employee's own password manager / **macOS Keychain** (`xyz.hieunguyen.Mailflare.account`, `mcp.<id>`), with hashes inside their Mailflare instance's D1. Cloudflare Workers AI requires no API key (uses the Worker `AI` binding).
2. **Customer / Org Provisioning Secrets** (`CLOUDFLARE_API_TOKEN`, `CF_TOKEN`, `VAPID_PRIVATE_KEY`, `ADMIN_BOOTSTRAP_PASSWORD`, `ADMIN_API_KEY`, optional `LICENSE_KEY` / `OIDC_CLIENT_SECRET`):
   - At runtime: `CF_TOKEN`, `VAPID_PRIVATE_KEY`, `OIDC_CLIENT_SECRET` live as write-only **Cloudflare Worker Secrets** on the customer's Mailflare Worker.
   - For ongoing `plan`/`apply`/`verify`: stored in **one** authoritative `SecretStore` per workspace — **`fnox`** (NodeWarden for our team) in CLI-operated workspaces, or **envelope-encrypted Void D1** (`VoidEncryptedSecretStore`, per-workspace AES-256-GCM DEK + AAD wrapped by rotatable `SECRETS_MASTER_KEY_V*`) in SaaS-operated workspaces.
3. **Our SaaS Platform Secrets** (`SECRETS_MASTER_KEY_V*`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `BETTER_AUTH_SECRET`, `FATE_RECEIPT_KEY`, `STRIPE_SECRET_KEY`): stored via `void secret put` on our Void SaaS Worker (sourced from NodeWarden in our ops workflow).

---

## Cloudflare Workers AI Setup (First-Class)

1. **Infra layer:** Attaches `"ai": { "binding": "AI" }`, `AGENT_QUEUE`, and `*/5 * * * *` cron to every instance Worker.
2. **Instance layer (`PUT /api/admin/agent`):** Sets `provider: "cloudflare"`, configured Workers AI model IDs, and assistant enabled flag.
3. **Shared-mailbox layer (`PUT /api/agent/settings`):** Sets `modelId`, product-specific `instructions`, `reviewerUserId` (human-in-the-loop before sending), `autoDraftEnabled`, and `dailyLimit` on every declared shared mailbox (`support@`, `sales@`, etc.).
4. **Verify layer:** Confirms `GET /api/admin/agent` returns `cloudflareAvailable === true`, matching models, and assistant enabled.

---

## Employee Mac App Onboarding (`hieunc229/mailflare-macos`)

`mailflare-macos` (`v1.8`, native Swift macOS 15.3+) provides a unified inbox across multiple Mailflare servers via JMAP + macOS Keychain, syncs display names/signatures automatically (`Identity/get`), and supports remote MCP servers.

Employee self-service CLI workflow (`mailflare-provision mac ...`):
1. `mac install`: downloads & installs/updates pinned `Mailflare-v<ver>.zip` from `hieunc229/mailflare-macos` Releases into `/Applications/Mailflare.app`.
2. `mac setup --employee <id>`: reads the instances that employee belongs to, prompts the **employee** to authenticate with their own password once per instance (`POST /api/auth/device`), and displays local `mailflare://signin?server=...&email=...&key=...` QR codes + one-click copy so keys land directly in their **macOS Keychain**. (Employee passwords are never persisted.)
3. `mac mcp --employee <id>`: guides/writes MCP server config for `mailflare-macos` / Claude Desktop / Cursor.
4. **Offboarding / lost device:** disabling the employee in `org/employees.yaml` + `apply --all` immediately disables their account across every instance; employees can also revoke individual devices in `Settings → Devices` or via `mac revoke`.
5. **iOS (no native app yet):** Mailflare PWA (`https://mail.<domain>`) with Web Push (persistent VAPID keys) + optional CalDAV/CardDAV `.mobileconfig` profile for Apple Calendar & Contacts.

---

## Void + `fate` + `void/live` + `fbtee` SaaS & GitHub GitOps Path

Full specification in [04-github-gitops-gui.md](04-github-gitops-gui.md). Summary:
- **GitHub App GitOps:** Users connect **only their single private config repo** via a GitHub App (short-lived 1-hour RS256 installation tokens, atomic multi-file commits or PR mode, push/PR webhooks). GitHub remains the single source of truth for both CLI and GUI.
- **Void + `fate` + `void/live` + `fbtee` GUI (`apps/saas`):** Official Void + `fate` starter (`void/auth`, `void/db`, `void/workflows`, `void/live` Durable-Object SSE streams feeding `react-fate` Live Views in real time, i18n directly with `nkzw-tech/fbtee`, and in-app Stripe billing — no Void Platform cluster required).
- **Worker upload (Phase 5.0 spike):** `packages/adapters/cf-api-uploader` deploys pre-built versioned Mailflare release bundles directly into each user's own Cloudflare account via Cloudflare's REST API, with **`void/sandbox`** running `wrangler deploy` as the concrete fallback if vinext/Durable Object uploads hit REST API limits.
