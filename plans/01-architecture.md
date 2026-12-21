# 01 — Architecture

Status: ready

## Goal

Provide an easy, idempotent, deeply configurable provisioning system for [Mailflare](https://github.com/coworkinc/mailflare) on Cloudflare that works cleanly for **both our own multi-product company setup and any external team or SaaS user**:

- **Flexible instance topology:** **1 product = 1 domain = 1 isolated Mailflare instance** as our primary pattern, while supporting **multiple domains per instance** (`domains: [...]`) for users who want to share one Worker/database/license across several small domains.
- **Deep Mailflare configuration** (branding, modular apps & plugins, **Cloudflare Workers AI**, per-mailbox AI assistant instructions/reviewers/auto-drafts, backups, spam protection, deliverability/MTA-STS/DMARC, OIDC SSO, accounts, personal & shared mailboxes, aliases, signatures, inbox & domain routing rules, templates, webhooks, MCP keys).
- **Employee Mac app onboarding** for the native [`hieunc229/mailflare-macos`](https://github.com/hieunc229/mailflare-macos) client (unified inbox across all instances + MCP integration; PWA + Web Push + optional CalDAV/CardDAV on iOS until a native iOS app exists).
- **Universal secret management:** `fnox` in CLI mode (integrating with **NodeWarden** for us, and 1Password / Keychain / `age` / Bitwarden / cloud vaults for others) and encrypted storage in SaaS mode — **zero secrets or private configs in this public repo**.
- **Dual runtime from day one:** runs identically as a **CLI** (`apps/cli`) and inside a **Void** Cloudflare Worker SaaS (`apps/saas` via `void/workflows`) that provisions directly into **end users' own Cloudflare accounts**.

---

## Why This Design (and Why Not Alternatives)

### Why pure TypeScript (`fetch`-only core) instead of OpenTofu / Terraform?
OpenTofu is a native Go binary with provider plugins and state files — it **cannot run inside a Cloudflare Worker**. A pure TypeScript core using Web Standard `fetch()` and Web Crypto runs identically in Bun/Node CLI and inside Cloudflare Workflows in `apps/saas`.

### Why Void SDK (`void/workflows`) instead of Void Platform?
- **Void Platform** deploys all apps into *the platform operator's* single Cloudflare account using Workers for Platforms + an external PostgreSQL database. It **cannot** deploy into end users' own Cloudflare accounts, and its managed email feature does not replace Mailflare's per-zone `CF_TOKEN` DNS/Email Routing/Sending/Calls setup or Mailflare's in-app configuration.
- **Void SDK** (`void/auth`, `void/db`, `void/workflows`, React pages, `void deploy`) is ideal for building `apps/saas` itself — a single Cloudflare Worker control plane whose Workflows run `packages/core` directly against each customer's own Cloudflare account (with billing added in-app via Stripe / Better Auth billing, since Void itself does not bill users).

### Why not direct D1 SQL or a forked Mailflare submodule?
- Direct D1 SQL breaks on upstream schema changes and skips Mailflare's validation and side-effects (such as creating/removing Cloudflare Email Routing rules).
- Carrying a forked 1 GB submodule turns every upstream release (`coworkinc/mailflare` moves rapidly — `v0.6.4` added 4 queues, modular apps/plugins, OIDC SSO, MTA-STS, Calls) into a merge project.
- Instead, we drive Mailflare **strictly over HTTP**, keep the Mailflare source configurable (`repo` + `ref`, defaulting to stock `coworkinc/mailflare` `v0.6.4`), and never include license-bypass logic.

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
| Bindings | `AI` (Workers AI), `EMAIL` (`send_email`), `IMAGES`, `ASSETS`, `WORKER_SELF_REFERENCE`, 5 rate limits | Full upstream Mailflare feature set |
| Crons | `0 2 * * *` (backups), `*/5 * * * *` (AI agent queue) | Automated backups and Workers AI draft recovery |
| Turnstile | Shared org widget (CLI) or per-tenant placeholder-substituted widget (SaaS) | Login & registration protection |
| Runtime `CF_TOKEN` | Least-privilege token scoped **only** to this instance's zone(s) | DNS, Zone Read/Settings, Email Routing Rules, Account Email Sending, optional Cloudflare Realtime (Calls) |

### Multi-Account Support
Every instance spec supports an optional `cloudflare.accountId`, defaulting to `org/defaults.yaml`'s `cloudflare.accountId`. This supports:
- One Cloudflare account for all internal products by default
- Separate Cloudflare accounts per product or client
- Per-customer Cloudflare accounts (BYO-Cloudflare) in `apps/saas`.

---

## Cloudflare Token Modes (Safe for Both Internal Ops & External Users)

Provisioning Mailflare needs a **deploy/provision token** (Workers, D1, R2, Queues, Routes, Turnstile) and a **runtime `CF_TOKEN`** (Zone DNS/Settings/Email Routing + Email Sending + optional Calls).

External users should never be forced to grant `Account API Tokens: Edit` to a third-party SaaS. We therefore support **two modes**:

1. **Auto-mint mode (ideal for internal CLI ops):** If the provisioner token includes `Account API Tokens: Edit`, `packages/core/cloudflare` automatically mints a least-privilege per-instance `CF_TOKEN` scoped strictly to that instance's zone(s) and saves it in `SecretStore`.
2. **Guided 2-token mode (ideal for external CLI & SaaS users):** Generates Cloudflare's **prefilled 1-click token creation URLs** (matching `coworkinc/mailflare`'s `deploy-cloudflare.md`) for both the scoped deploy token and runtime `CF_TOKEN`, validates their permissions via Cloudflare's token verify API, and stores them in `SecretStore` without ever requesting token-creation rights.

---

## Declarative Configuration Model

Because `mailflare-provision` is **public**, real config files live in each user's **own private GitHub repository** — cloned locally (`--config <dir>`) in CLI mode, and connected via a least-privilege **GitHub App** in SaaS mode (see [04-github-gitops-gui.md](04-github-gitops-gui.md)). This repo ships only sanitized `examples/` and Zod schemas.

```text
<private-config>/
├── org/
│   ├── defaults.yaml         # Pinned Mailflare repo/ref & macOS version, default CF accountId,
│   │                         # Workers AI defaults, apps, backups, spam, OIDC SSO defaults
│   └── employees.yaml        # Single directory of all employees, teams/groups,
│                             # signature templates, disabled flag, Mac app prefs
└── instances/
    ├── product-a.yaml        # 1 domain (recommended per product), branding, shared mailboxes,
    └── product-b.yaml        # routing rules, per-mailbox AI prompts, webhooks, MCP
```

### Deep Configuration Coverage

1. **Org Defaults (`org/defaults.yaml`)**
   - `mailflare`: `{ repo: "coworkinc/mailflare", ref: "v0.6.4", plugins?: { ... } }`
   - `macos`: `{ repo: "hieunc229/mailflare-macos", version: "1.8" }`
   - `cloudflare`: `{ accountId, tokenMode: "auto-mint" | "two-token", jurisdiction?, region? }`
   - `ai`: `{ provider: "cloudflare", enabled: true, models: [...], defaultModel: "..." }` (or optional OpenAI-compatible override)
   - `apps`: toggleable modular apps (`email`, `calendar`, `booking`, `drive`, `contacts`, `calls`)
   - `backups`: `{ enabled: true, schedule: "daily", retentionDays: 30 }`
   - `spam`: spam filter policy
   - `security`: Turnstile config, optional OIDC SSO (`issuer`, `clientId`, `label`, `requiredClaims`, `passwordLogin`)
   - `deliverability`: DMARC policy (`none` | `quarantine` | `reject`), DMARC reporting, MTA-STS policy

2. **Shared Employee Directory (`org/employees.yaml`)**
   - One entry per person: `id`, `name`, `localPart`, `personalEmail`, `groups`, `defaultRole`, `timeZone`, `signatureTemplate`, `disabled: false`.
   - **Single-point lifecycle:**
     - Add an employee once → `apply --all` provisions their personal mailbox and shared mailbox access across every instance targeting their groups.
     - Set `disabled: true` once → `apply --all` disables their account and revokes their Mac device keys across every instance.

3. **Per-Instance Spec (`instances/<slug>.yaml`)**
   - `slug`, `domains: [ ... ]` (primary domain first; `appUrl` defaults to `https://mail.<domains[0]>`), optional `cloudflare.accountId` / `jurisdiction`
   - `branding`: `appName`, icon path, outbound attachment max MB, Drive storage limit GB
   - `apps`: per-instance modular app overrides
   - `mailProviders`: per-domain receiving (`cloudflare` | `resend` | `ses`) and sending (`cloudflare` | `resend` | `ses`)
   - `members`: select employees by `groups` and/or explicit `employees` list, with per-instance role/alias/signature overrides
   - `sharedMailboxes`: e.g. `support@`, `sales@`, `hello@`, `billing@` with display names, member access levels (read / send / manage), auto-replies, signatures, aliases, and folders
   - `ai`: per-instance Workers AI model override + **per-mailbox AI assistant config** (`enabled`, `modelId`, `autoDraftEnabled`, `reviewer`, `dailyLimit`, `instructions`)
   - `routingRules`: domain-level and mailbox-level rules (store, forward, reject, file into folder)
   - `templates`: reusable reply templates per mailbox
   - `webhooks`: event subscriptions
   - `mcp`: scoped MCP keys (mail and/or calendar scopes, per-mailbox permissions)
   - `license`: optional `{ plan: "pro" | "team", secretKey }` (resolved from `SecretStore`; skipped cleanly if unset or already active)

---

## Ownership & Reconciliation Rules (Never Fight Users in the UI)

### 1. Infra vs App DNS Ownership
- **Cloudflare Provisioner (`packages/core/cloudflare`)** owns: D1, R2, 4 Queues, Turnstile, Worker deployment + bindings + secrets, Worker Custom Domain (`mail.<domain>`), and `CF_TOKEN`.
- **Mailflare Reconciler (`packages/core/mailflare`)** owns: Day-0 `/setup`, migrations, domain onboarding via `/api/v1/domains` (so Mailflare configures Email Routing + MX/SPF/DKIM/DMARC via its scoped `CF_TOKEN`), and all in-app configuration.
- **`verify`** independently audits both layers (Worker health, Workers AI binding active, MX/SPF/DKIM/DMARC `ok`, JMAP `/jmap/session` live, latest backup healthy).

### 2. Managed vs User-Owned App Data
- **Strict convergence** (org-owned): Cloudflare infra, Worker env/secrets, Workers AI config, spam filter, backups, deliverability/MTA-STS, modular apps, OIDC SSO, employee `disabled` status, shared mailbox membership, and declared webhooks/MCP keys.
- **Additive / named-managed** (user-touchable): personal folders, personal inbox rules, and personal templates — `apply` creates/updates declared items without deleting items employees created in the Mailflare UI unless explicitly marked `prune: true` and confirmed with `--confirm-destroy`.
- **Destructive guardrails:** replacing conflicting MX records requires `--confirm-mx`; deleting domains, mailboxes, accounts, or restoring backups requires `--confirm-destroy`.

### 3. Upstream API Boundary Split (`public-v1` vs `session-admin`)
Inside `packages/core/mailflare`:
- **`public-v1` client** (Bearer Admin API key): `/api/v1/domains`, `/api/v1/accounts`, `/api/v1/mailboxes`, `/api/v1/plugins`, `/api/v1/backups`, `/api/v1/storage`. Stable public API.
- **`session-admin` client** (short-lived session cookie + `Origin: <APP_URL>`): `/api/setup/*`, `/api/admin/agent`, `/api/agent/settings`, `/api/branding`, `/api/admin/general`, `/api/admin/spam-filter`, `/api/deliverability/*`, `/api/routing-rules`, `/api/webhooks`, `/api/licenses/activate`, `/api/auth/device`. Version-pinned to tested upstream releases (`v0.6.4`) with strict Zod validation so upstream drift fails loudly before mutating anything.

---

## Package Architecture (Hexagonal / Ports & Adapters)

Built on **Bun + Vite+ (`vp`) + TypeScript**:

```text
mailflare-provision/
├── plans/                        # Architecture, roadmap, and spike findings
├── examples/                     # Sanitized *.example org/ and instances/ specs + fnox.toml.example
├── packages/
│   ├── core/                     # ZERO Node APIs — pure TS + fetch() + Web Crypto
│   │   ├── schema/               # Zod schemas & spec merger (defaults + employees + instance)
│   │   ├── ports/                # SecretStore, WorkerUploader, ConfigRepo, Logger
│   │   ├── cloudflare/           # Idempotent CF REST client + prefilled token URL builder
│   │   ├── mailflare/            # HTTP-only Mailflare client (public-v1 + session-admin)
│   │   ├── github/               # GitHub App RS256 JWT + atomic Git Trees API client
│   │   ├── reconcile/            # Stateless plan() / apply() / verify() engine
│   │   └── macos/                # Employee onboarding bundle & JMAP device key minting
│   └── adapters/
│       ├── fnox/                 # Universal CLI SecretStore via fnox (NodeWarden for us;
│       │                         # 1Password / Keychain / age / Bitwarden / cloud for others)
│       ├── wrangler-uploader/    # Day-1 WorkerUploader using built upstream + wrangler deploy
│       └── cf-api-uploader/      # Pure-fetch WorkerUploader (Assets + Script API) for SaaS
├── apps/
│   ├── cli/                      # Local & CI CLI (plan, apply, verify, deploy, tokens, mac)
│   └── saas/                     # Phase 5: Void + fate Cloudflare Worker GUI + void/workflows
└── .github/workflows/            # CI (vp check, vp test) + Mailflare release artifact builder
```

---

## Secret Lifecycle (`SecretStore` + `fnox` / NodeWarden)

`packages/core` accesses all secrets strictly through `SecretStore`:

```ts
export interface SecretStore {
  get(key: SecretRef): Promise<string | null>;
  set(key: SecretRef, value: string, meta?: SecretMeta): Promise<void>;
  delete(key: SecretRef): Promise<void>;
}
```

- **For us:** `fnox.toml` points `[providers.shared]` at NodeWarden folder `Shared` and `[providers.project]` at NodeWarden folder `Projects/mailflare-provision` (`type = "bitwarden", profile = "NodeWarden"`), matching `nodewarden`'s `vault:audit` conventions.
- **For others (CLI):** `fnox.toml` can use any `fnox` provider (`age`, `keychain`, `1password`, `bitwarden`, `aws-sm`, `env`) with zero code changes.
- **For SaaS (`apps/saas`):** `VoidEncryptedSecretStore` encrypts per-tenant secrets in Void's D1/Secrets Store.

### Secrets Managed Per Instance
| Secret | Scope | Lifecycle |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` (provisioner token) | Shared / per-account | Supplied by operator or guided 1-click link |
| `CF_TOKEN` (runtime token) | Per-instance | Auto-minted per zone(s) OR supplied in 2-token mode; stored in `SecretStore` |
| `VAPID_PRIVATE_KEY` (+ public key) | Per-instance | Generated once via Web Crypto P-256; persisted so Web Push subscriptions never break |
| `TURNSTILE_SECRET_KEY` | Shared or per-instance | Created via CF Turnstile API or supplied; stored in `SecretStore` |
| `ADMIN_BOOTSTRAP_PASSWORD` & `ADMIN_API_KEY` | Per-instance | Generated on Day-0 `/setup`; stored in `SecretStore`, never printed or committed |
| `LICENSE_KEY` | Optional shared / per-instance | Read from `SecretStore` when `license` is configured |
| `OIDC_CLIENT_SECRET` | Optional shared / per-instance | Read from `SecretStore` when OIDC SSO is enabled |
| Employee JMAP Device Keys | Per-employee × per-Mac | Minted via `POST /api/auth/device` during Mac onboarding; stored in macOS Keychain |

---

## Cloudflare Workers AI Setup (First-Class)

1. **Infra layer:** Attaches `"ai": { "binding": "AI" }`, `AGENT_QUEUE`, and `*/5 * * * *` cron to every instance Worker.
2. **Instance layer (`PUT /api/admin/agent`):** Sets `provider: "cloudflare"`, configured Workers AI model IDs, and assistant enabled flag.
3. **Mailbox layer (`PUT /api/agent/settings`):** Sets per-mailbox `modelId`, product-specific `instructions`, `reviewerUserId` (human-in-the-loop before sending), `autoDraftEnabled`, and `dailyLimit`.
4. **Verify layer:** Confirms `GET /api/admin/agent` returns `cloudflareAvailable === true`, matching models, and assistant enabled.

---

## Employee Mac App Onboarding (`hieunc229/mailflare-macos`)

`mailflare-macos` (`v1.8`, native Swift macOS 15.3+) provides a unified inbox across multiple Mailflare servers via JMAP + macOS Keychain, syncs display names/signatures from Mailflare automatically (`Identity/get`), and supports remote MCP servers.

CLI workflow (`mailflare-provision mac ...`):
1. `mac install`: downloads & installs/updates pinned `Mailflare-v<ver>.zip` from `hieunc229/mailflare-macos` Releases into `/Applications/Mailflare.app`.
2. `mac setup --employee <id>`: resolves every instance that employee belongs to, mints named revocable JMAP device keys (`POST /api/auth/device`), and renders a local ephemeral onboarding page / terminal view with `mailflare://signin?server=...&email=...&key=...` QR codes + one-click copyable credentials.
3. `mac mcp --employee <id>`: provisions scoped MCP keys and outputs/updates MCP server config for `mailflare-macos` / Claude Desktop / Cursor.
4. `mac revoke --employee <id> [--device <name>]`: revokes device keys across every instance on device loss or offboarding.
5. **iOS (no native app yet):** employees use the Mailflare PWA (`https://mail.<domain>`) with Web Push (persistent VAPID keys) + optional CalDAV/CardDAV `.mobileconfig` profile for Apple Calendar & Contacts.

---

## Future Void + `fate` SaaS & GitHub GitOps Path

Full specification in [04-github-gitops-gui.md](04-github-gitops-gui.md). Summary:
- **GitHub App GitOps:** Users connect **only their single private config repo** via a GitHub App (short-lived 1-hour RS256 installation tokens, atomic multi-file commits or PR mode, push/PR webhooks). GitHub remains the single source of truth for both CLI and GUI.
- **Void + [`fate`](https://github.com/nkzw-tech/fate) + `void/live` + [`fbtee`](https://github.com/nkzw-tech/fbtee) GUI (`apps/saas`):** Built on the official Void + `fate` starter (`void/auth`, `void/db`, `void/workflows`, `void/live` Durable-Object SSE streams feeding `react-fate` Live Views in real time, i18n directly with `fbtee`, and in-app Stripe billing — no Void Platform cluster required).
- **Zero-Wrangler deploy:** `packages/adapters/cf-api-uploader` deploys pre-built versioned Mailflare release bundles (substituting each tenant's Turnstile site key placeholder at upload time) directly into each user's own Cloudflare account via Cloudflare's Workers Assets + Script Upload REST API.
- **Secrets:** `VoidEncryptedSecretStore` replaces `FnoxSecretStore`.
