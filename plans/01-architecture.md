# 01 — Architecture

Status: doing

## Goal

Provide an easy, idempotent, deeply configurable provisioning system for running isolated [Mailflare](https://github.com/coworkinc/mailflare) instances — **one product, one domain, one Mailflare instance** — across all employees, with:

- **Deep Mailflare configuration** (branding, modular apps, Cloudflare Workers AI, per-mailbox AI assistant instructions/reviewers/auto-drafts, backups, spam protection, deliverability/MTA-STS/DMARC, OIDC SSO, accounts, personal & shared mailboxes, aliases, signatures, inbox & domain routing rules, templates, webhooks, MCP keys).
- **Employee Mac app onboarding** for the native [`hieunc229/mailflare-macos`](https://github.com/hieunc229/mailflare-macos) client (unified inbox across all product instances + MCP integration).
- **NodeWarden secret integration** (zero secrets in git; `mailflare-provision` is a public repo).
- **Dual runtime from day one**: works as a **CLI** for internal company ops today, and as a **Void Cloudflare Worker SaaS** for any user tomorrow — powered by the exact same core engine.

---

## Why This Design (and Why Not Alternatives)

### Why not OpenTofu / Terraform as the core engine?
OpenTofu is a native Go binary with provider plugins and local/remote state files. It **cannot run inside a Cloudflare Worker**. Because this repo is intended to power a **Void SaaS Cloudflare Worker** (where any user links their Cloudflare account and provisions Mailflare from the web), the provisioning engine must be **pure TypeScript using Web Standard `fetch()`**.

### Why not the previous `mailflare-control` approach?
- Avoids ~9,000 LOC of custom multi-tenant fleet/router/GDPR machinery when **1 product = 1 domain = 1 instance** removes the need for a front-door router entirely.
- Avoids direct D1 SQL (`live.ts`) that breaks on upstream schema changes.
- Avoids maintaining a custom Mailflare fork + 1 GB git submodule — targets **stock upstream `coworkinc/mailflare` GitHub releases** (`v0.6.4+`) and official [`coworkinc/plugins`](https://github.com/coworkinc/plugins).
- Avoids committing plaintext passwords/keys to git — all secrets live in **NodeWarden** (CLI) or encrypted **Void** storage (SaaS).

---

## Topology: 1 Product = 1 Domain = 1 Instance

Each product gets a completely isolated Mailflare deployment:

| Resource | Naming convention (`<slug>` e.g. `remy-sport`) | Purpose |
|---|---|---|
| Worker | `mailflare-<slug>` | Stock upstream Mailflare (`v0.6.4+`), `CF_EMAIL_WORKER_NAME=mailflare-<slug>` |
| Custom domain | `mail.<domain>` (`APP_URL=https://mail.<domain>`) | Clean product URL, JMAP, CalDAV/CardDAV, MCP, OIDC callback |
| D1 database | `mailflare-<slug>` | Isolated DB, optional jurisdiction (`eu` / `fedramp`) or region hint |
| R2 bucket | `mailflare-<slug>-raw` | Isolated raw mail, attachments, Drive, backups (or B2/S3 override) |
| Queues (4) | `mailflare-<slug>-inbound`, `mailflare-<slug>-inbound-dlq`, `mailflare-<slug>-outbound`, `mailflare-<slug>-agent` | Matches upstream `v0.6.4` queue topology including DLQ |
| Bindings | `AI` (Workers AI), `EMAIL` (`send_email`), `IMAGES`, `ASSETS`, `WORKER_SELF_REFERENCE`, 5 rate limits | Full upstream Mailflare feature set |
| Crons | `0 2 * * *` (backups), `*/5 * * * *` (AI agent queue) | Automated backups and Workers AI draft recovery |
| Turnstile | Per-org or per-product widget | Login & registration protection |
| Runtime `CF_TOKEN` | Per-product scoped Cloudflare API token | Least-privilege: restricted **only** to that single domain's zone (+ Account Email Sending, + optional Cloudflare Realtime for Calls) |

### Multi-Account Support
Every product spec supports an optional `cloudflare.accountId`, defaulting to `org/defaults.yaml`'s `cloudflare.accountId`. This costs almost no complexity today while allowing:
- Single Cloudflare account for all internal products by default
- Separate Cloudflare accounts for specific products/clients
- Per-tenant Cloudflare accounts in Void SaaS mode.

---

## Declarative Configuration Model

Because `mailflare-provision` is **public**, real config files live in a separate private directory/repo passed via `--config <dir>` (and in SaaS mode, live in Void's database). The repo ships only `examples/` and JSON/Zod schemas.

```text
<private-config>/
├── org/
│   ├── defaults.yaml         # Pinned Mailflare & macOS versions, default CF accountId,
│   │                         # Workers AI defaults, backups, spam, OIDC SSO defaults
│   └── employees.yaml        # Single directory of all employees, teams/groups,
│                             # signature templates, disabled flag, Mac app prefs
└── products/
    ├── product-a.yaml        # 1 domain, branding, apps enabled, shared mailboxes,
    └── product-b.yaml        # routing rules, per-mailbox AI prompts, webhooks, MCP
```

### Key Config Capabilities (Deep Configuration)

1. **Org Defaults (`org/defaults.yaml`)**
   - `mailflare.version` (pinned upstream tag, e.g. `v0.6.4`)
   - `macos.version` (pinned `hieunc229/mailflare-macos` tag, e.g. `1.8`)
   - `cloudflare.accountId`, optional `jurisdiction` / `region`
   - `ai`: `{ provider: "cloudflare", enabled: true, models: [...], defaultModel: "..." }` (or optional OpenAI-compatible override)
   - `apps`: toggleable modular apps (`email`, `calendar`, `booking`, `drive`, `contacts`, `calls`)
   - `backups`: `{ enabled: true, schedule: "daily", retentionDays: 30 }`
   - `spam`: spam filter level & policy
   - `security`: Turnstile config, optional OIDC SSO (`issuer`, `clientId`, `label`, `requiredClaims`, `passwordLogin`)
   - `deliverability`: DMARC policy (`p=none` | `quarantine` | `reject`), DMARC reporting, MTA-STS policy

2. **Shared Employee Directory (`org/employees.yaml`)**
   - One entry per employee: `id`, `name`, `localPart` (e.g. `alice`), `personalEmail` (for onboarding/reset/SSO setup), `groups` (e.g. `["founders", "engineering", "support"]`), `defaultRole`, `timeZone`, `signatureTemplate`, `disabled: false`.
   - **Single-point lifecycle:**
     - Add an employee once → `apply --all` provisions their personal mailbox (`alice@<domain>`) and shared mailbox access across every product targeting their groups.
     - Set `disabled: true` once → `apply --all` disables their account and revokes their Mac app device keys across every product.

3. **Per-Product Spec (`products/<slug>.yaml`)**
   - `slug`, `domain`, `appUrl` (defaults to `https://mail.<domain>`), optional `cloudflare.accountId` / `jurisdiction`
   - `branding`: `appName`, logo/icon path, outbound attachment max MB, Drive storage limit GB
   - `apps`: per-product overrides for modular apps (e.g. enable `calls` on some products, disable `booking` on others)
   - `mailProviders`: receiving (`cloudflare` | `resend` | `ses`) and sending (`cloudflare` | `resend` | `ses`)
   - `members`: select employees by `groups` and/or explicit `employees` list, with per-product role/alias/signature overrides
   - `sharedMailboxes`: e.g. `support@`, `sales@`, `hello@`, `billing@` with display names, member access levels (read / send / manage), auto-replies, signatures, aliases, and folders
   - `ai`: per-product Workers AI model override + **per-mailbox AI assistant config**:
     - `enabled`, `modelId`, `autoDraftEnabled`, `reviewer` (employee id), `dailyLimit`, `instructions` (product-specific tone, docs links, escalation rules)
   - `routingRules`: domain-level and mailbox-level rules (store, forward, reject, file into folder)
   - `templates`: reusable reply templates per mailbox
   - `webhooks`: event subscriptions (`message.inbound`, etc.)
   - `mcp`: scoped MCP keys (mail and/or calendar scopes, per-mailbox permissions) for AI clients & `mailflare-macos`
   - `license`: reference to license key in `SecretStore` (required for multi-account & shared mailboxes on Mailflare Team plan)

---

## Package Architecture (Hexagonal / Ports & Adapters)

Built on **Vite+ (`vp`) + Bun + TypeScript** (aligned with Void projects):

```text
mailflare-provision/
├── plans/                        # Architecture & roadmap plans
├── examples/                     # Sanitized *.example org/ and products/ specs
├── packages/
│   ├── core/                     # ZERO Node APIs — pure TS + fetch() + Web Crypto
│   │   ├── schema/               # Zod schemas & spec merger (defaults + employees + product)
│   │   ├── ports/                # SecretStore, WorkerUploader, ArtifactSource, Logger
│   │   ├── cloudflare/           # Idempotent CF REST client: D1, R2, Queues, Turnstile,
│   │   │                         # Custom Domains, Zone lookup, Scoped CF_TOKEN, Secrets
│   │   ├── mailflare/            # HTTP-only Mailflare client (Setup, Session, /api/v1/*,
│   │   │                         # Admin Agent/Workers AI, Backups, Routing, Webhooks, Device)
│   │   ├── reconcile/            # Stateless plan() / apply() / verify() engine
│   │   └── macos/                # Employee onboarding bundle & JMAP device key minting
│   └── adapters/
│       ├── nodewarden/           # SecretStore via fnox / NodeWarden (Bitwarden-compatible)
│       ├── wrangler-uploader/    # Day-1 WorkerUploader using built upstream + wrangler deploy
│       └── cf-api-uploader/      # Pure-fetch WorkerUploader (Assets + Script API) for SaaS
├── apps/
│   ├── cli/                      # Local & CI CLI (plan, apply, verify, deploy, mac setup)
│   └── saas/                     # Phase 5: Void Cloudflare Worker SaaS + Workflows
└── .github/workflows/            # CI (vp check, vp test) + Mailflare release artifact builder
```

### Separation of Ownership (No Fighting Between Layers)
- **Cloudflare Provisioner (`packages/core/cloudflare`)** owns: D1, R2, 4 Queues, Turnstile, Worker deployment + bindings + secrets, Worker Custom Domain (`mail.<domain>`), and the per-product scoped `CF_TOKEN`.
- **Mailflare App Reconciler (`packages/core/mailflare`)** owns: Day-0 `/setup`, migrations, domain onboarding via `/api/v1/domains` (which lets Mailflare configure Email Routing + MX/SPF/DKIM/DMARC via its scoped `CF_TOKEN`), and all deep in-app settings.
- **`verify`** independently audits both layers: Worker health, Workers AI binding availability, MX/SPF/DKIM/DMARC `ok`, JMAP `/jmap/session` reachable, and latest backup status.

---

## Secret Lifecycle & NodeWarden Integration

`packages/core` never reads `.env` or files directly — every secret flows through `SecretStore`:

```ts
export interface SecretStore {
  get(key: SecretRef): Promise<string | null>;
  set(key: SecretRef, value: string, meta?: SecretMeta): Promise<void>;
  delete(key: SecretRef): Promise<void>;
}
```

### Secrets Managed Per Product (stored in NodeWarden folder `Projects/mailflare-provision/<slug>` or `Shared`)
| Secret | Scope | Lifecycle |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` (provisioner token) | Shared / per-account | Supplied by operator (or SaaS OAuth/token input) |
| `CF_TOKEN` (runtime token) | Per-product | Auto-created via CF API Token endpoint, scoped to single zone, saved in NodeWarden |
| `VAPID_PRIVATE_KEY` (+ public key) | Per-product | Generated once via Web Crypto P-256, persisted in NodeWarden so push subscriptions never break |
| `TURNSTILE_SECRET_KEY` | Shared or per-product | Created via CF Turnstile API, persisted in NodeWarden |
| `ADMIN_BOOTSTRAP_PASSWORD` & `ADMIN_API_KEY` | Per-product | Generated on Day-0 `/setup`, stored in NodeWarden, never printed or committed |
| `LICENSE_KEY` | Shared / per-product | Read from NodeWarden for Team license activation |
| `OIDC_CLIENT_SECRET` | Optional shared/product | Read from NodeWarden if OIDC SSO is enabled |
| Employee JMAP Device Keys | Per-employee × per-Mac | Minted on demand via `POST /api/auth/device` during Mac onboarding, stored directly in macOS Keychain |

---

## Cloudflare Workers AI Setup (First-Class)

1. **Infra layer:** Ensures `"ai": { "binding": "AI" }`, `AGENT_QUEUE` producer/consumer, and `*/5 * * * *` cron are always attached to every product Worker.
2. **Instance layer (`PUT /api/admin/agent`):** Configures `provider: "cloudflare"`, the approved list of Cloudflare Workers AI model IDs, and toggles assistant availability.
3. **Mailbox layer (`PUT /api/agent/settings`):** Sets per-mailbox `modelId`, product-specific `instructions`, `reviewerUserId` (human-in-the-loop before sending), `autoDraftEnabled`, and `dailyLimit`.
4. **Verify layer:** Calls `GET /api/admin/agent` and confirms `cloudflareAvailable === true`, configured models match spec, and assistant is enabled.

---

## Employee Mac App Setup (`hieunc229/mailflare-macos`)

`mailflare-macos` (`v1.8`, native Swift macOS 15.3+) supports:
- Multiple Mailflare accounts in a single unified inbox
- Sign-in via password, app password, or QR code (JMAP + macOS Keychain)
- Built-in AI assistant + remote **MCP servers** (connects to each product's `https://mail.<domain>/mcp`).

Our CLI command `mailflare-provision mac setup --employee <id>` will:
1. Install or update `Mailflare.app` from the pinned `hieunc229/mailflare-macos` GitHub release (`Mailflare-v<ver>.zip`) into `/Applications/Mailflare.app` (idempotent version check).
2. Resolve every product that employee belongs to from the declarative specs.
3. Mint a named, revocable JMAP device key (`POST /api/auth/device`, e.g. `deviceName: "<hostname> (Mailflare macOS)"`) for each product instance.
4. Configure the accounts in `Mailflare.app` using the cleanest mechanism supported by `mailflare-macos` (verified in Phase 0 spike: direct Keychain/UserDefaults/URL-scheme import if supported, or a generated local onboarding sheet with QR codes + one-click copy).
5. Optionally register each product's MCP endpoint + scoped MCP key (for `mailflare-macos`, Claude Desktop, or Cursor) and optional Apple Calendar/Contacts CalDAV/CardDAV profiles.

---

## Future Void SaaS Path (Why Phase 5 Needs Zero Rewrite)

When turned into a public SaaS product, `apps/saas` is a standard **Void app** on Cloudflare Workers (built with the Void SDK + Vite+, just like our other Void apps — **no separate Void Platform cluster required**):
- **Auth, DB, UI & Deploy:** Provided by the Void SDK (`void/auth` Better Auth, `void/db` Drizzle/D1, React pages, `vp dev`, `vp check`, `void deploy`). Billing is added in-app (e.g. Stripe / Better Auth billing plugin), since Void itself does not handle subscription billing.
- **Execution:** **`void/workflows`** (`defineWorkflow`, backed by Cloudflare Workflows) runs `packages/core`'s exact `plan()` / `apply()` / `verify()` steps durably with retries and live progress streaming to the UI — avoiding Worker request timeouts.
- **Worker deployment without Wrangler:** Uses `packages/adapters/cf-api-uploader` to upload pre-built versioned Mailflare release bundles (built once per upstream release by GitHub Actions in this repo and stored in R2) directly to each customer's own Cloudflare account (BYO-Cloudflare) or a shared operator account via Cloudflare's Workers Assets + Script Upload REST API.
- **Secrets:** Swaps `NodeWardenSecretStore` for `VoidEncryptedSecretStore` (encrypted per-tenant D1/R2/Secrets Store).

---

## Open Spikes to Verify in Phase 0 (Before Coding)

1. **Upstream `v0.6.4` HTTP API audit:** Confirm every deep-config endpoint in `v0.6.4` (including modular apps toggle, deliverability/MTA-STS, DMARC reports, spam filter, OIDC SSO, and Team license activation) so we know with 100% certainty nothing requires direct SQL.
2. **Mailflare Team licensing across N instances:** Verify how Mailflare's license model behaves across multiple single-domain instances (and whether one license key or per-instance keys are needed).
3. **`NEXT_PUBLIC_TURNSTILE_SITE_KEY` build-time check:** Check in `v0.6.4` whether Turnstile site key is still build-time-only or runtime-configurable (determines whether a single pre-built Worker bundle can be shared across all products or uses runtime injection/shared Turnstile widget).
4. **`hieunc229/mailflare-macos` onboarding format:** Inspect the `mailflare-macos` Swift source on GitHub to see the exact QR code payload format, URL scheme (if any), and Keychain/account storage format so employee Mac onboarding is as close to one-click as possible.
5. **NodeWarden write path:** Confirm whether `fnox` supports both read and write to NodeWarden, or if `packages/adapters/nodewarden` should use `fnox` for reads + Bitwarden CLI (`bw`) / NodeWarden HTTP API for automated secret creation (`CF_TOKEN`, VAPID, admin keys).
