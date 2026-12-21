# 04 — GitHub App, GitOps & Void + `fate` GUI

Status: ready

Defines how the web GUI (`apps/saas`) connects to each user's private GitHub config repository, stays 100% interoperable with the CLI (`apps/cli`), and runs on **Void + [`fate`](https://github.com/nkzw-tech/fate)**.

---

## 1. GitHub as the Single Source of Truth (CLI ↔ GUI Parity)

Every organization/user keeps their declarative Mailflare config in **their own private GitHub repository** (e.g. `acme/mailflare-config`):

```text
<user-private-config-repo>/
├── org/
│   ├── defaults.yaml
│   └── employees.yaml
└── instances/
    ├── product-a.yaml
    └── product-b.yaml
```

**Hard rule:** The Void SaaS database (`void/db` D1) **never** becomes a competing copy of the YAML config.
- **GitHub holds:** declarative desired state (`org/*.yaml`, `instances/*.yaml`), full commit history, PR reviews, and rollback.
- **Void D1 holds:** workspaces, user memberships, linked GitHub App installation metadata (`installationId`, `repoFullName`, `defaultBranch`), encrypted per-tenant secrets (`CF_TOKEN`, VAPID, admin keys), and `void/workflows` run/audit logs.
- **Result:** Editing via CLI (`git commit && git push`) or editing via the web GUI writes clean commits to the exact same GitHub repo. No state divergence and zero SaaS lock-in.

---

## 2. GitHub App Permission Model (Least Privilege)

We use a **GitHub App** — never a classic OAuth App with `repo` scope (which demands access to every private repo a user owns) and never Personal Access Tokens.

### Permissions requested
| Permission | Access | Why |
|---|---|---|
| Repository `Contents` | Read & Write | Read `org/*.yaml` & `instances/*.yaml`; write atomic commits / create branches |
| Repository `Pull Requests` | Read & Write | Optional PR review mode & posting `plan` diffs as PR comments |
| Repository `Metadata` | Read | Required by GitHub Apps |
| Webhooks | `push`, `pull_request` | Auto-run `plan` on PRs; optional auto-`apply` on merge to `main` |

### Two-step connect flow
1. **User sign-in (`void/auth` Better Auth):** User signs into `apps/saas` with GitHub (`read:user user:email` only — zero repo access) or email/passkey.
2. **Repo connection:** User clicks **Connect Config Repo** → redirected to:
   ```text
   https://github.com/apps/<app-slug>/installations/new?state=<signed-csrf-state>
   ```
   GitHub's native picker lets the user grant access to **only their single private config repository**.
3. **Callback & anti-hijacking check:** GitHub redirects to `/api/github/callback?installation_id=...&setup_action=install&state=...`. Before linking `installation_id` to the workspace, the Void Worker verifies:
   - `state` signature and nonce match the active user session.
   - `GET /user/installations` (using the user's GitHub identity) confirms the signed-in user actually has access to that `installation_id`.
4. **Short-lived tokens in Workers:** No long-lived GitHub repo tokens are stored in D1. On each repo operation, `packages/core/github` signs a 10-minute RS256 JWT with the GitHub App's private key using Web Crypto (`crypto.subtle.sign`) and exchanges it for a **1-hour installation access token** scoped to that single repo (`POST /app/installations/{id}/access_tokens`). Uninstalling the GitHub App on GitHub revokes access immediately.

### New user with no config repo yet
- Offer a 1-click **"Create private repo from template"** button (pointing to a clean `mailflare-config-template` repo), then install the GitHub App on it; **or**
- Install the GitHub App on an empty private repo and click **"Initialize starter config"** in the GUI, which writes the initial `org/defaults.yaml`, `org/employees.yaml`, and first `instances/<slug>.yaml` in one commit.

---

## 3. GitOps Read / Plan / Commit / Apply Flow

1. **Read & Validate:** GUI fetches the repo tree (`GET /repos/{owner}/{repo}/git/trees/{branch}?recursive=1`) and YAML blobs, validates with `packages/core/schema` (the exact same Zod schemas as the CLI), and surfaces any schema errors inline with file + line paths.
2. **Edit & Preview (`plan`):** User edits instances, employees, shared mailboxes, Cloudflare Workers AI prompts, or routing rules in the GUI and clicks **Preview Plan**. A `void/workflows` instance runs `packages/core` `plan()` comparing the proposed YAML against live Cloudflare + Mailflare state and streams the `+ / ~ / -` diff to the UI.
3. **Commit Modes (configurable per workspace):**
   - **Direct commit mode** (fast, default for solo/small teams): Writes an **atomic multi-file commit** via the GitHub Git Data API (create blobs → create tree → create commit → update ref) with strict parent `sha` checking so it never overwrites a concurrent CLI commit. Then triggers the `apply` + `verify` Workflow.
   - **Pull Request mode** (safer for larger teams): Creates branch `mailflare-provision/<change-id>`, commits atomically, and opens a PR containing the YAML diff + Mailflare `plan` summary. Merging the PR triggers the `push` webhook, which runs `apply` + `verify` automatically.
4. **CLI push webhook:** When a developer or AI agent pushes directly to the config repo via git, the GitHub webhook notifies `apps/saas`:
   - On `pull_request`: runs `plan()` and posts/updates the diff comment on the PR.
   - On `push` to `main`: refreshes workspace status (and optionally runs `apply()` if auto-apply is enabled for that workspace, still refusing destructive changes unless explicitly approved).

---

## 4. Secret Storage in `apps/saas` (No Split-Brain, Three Strict Owners)

A workspace has **one** authoritative secret owner — either **CLI-operated** (`fnox` / NodeWarden) or **SaaS-operated** (`VoidEncryptedSecretStore` in Void D1). If a user runs the CLI against a SaaS-operated workspace, the CLI triggers `apps/saas`'s API rather than duplicating secrets into a second vault.

### Three separate secret boundaries
1. **SaaS platform secrets** (`SECRETS_MASTER_KEY_V*`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `BETTER_AUTH_SECRET`, `FATE_RECEIPT_KEY`, `STRIPE_SECRET_KEY`): stored via `void secret put` on our Void SaaS Worker (backed by NodeWarden in our ops workflow).
2. **Customer workspace secrets** (`CF_TOKEN`, `VAPID_PRIVATE_KEY`, `ADMIN_API_KEY`, `ADMIN_BOOTSTRAP_PASSWORD`, optional saved `CLOUDFLARE_API_TOKEN`, optional `LICENSE_KEY` / `OIDC_CLIENT_SECRET`):
   - Stored in a server-only `tenant_secrets` table in **Void D1** using **envelope encryption** (pure Web Crypto):
     - Each workspace gets a random 256-bit **DEK** (AES-256-GCM).
     - Each secret is encrypted with the workspace DEK, a unique 96-bit IV, and **AAD = `workspaceId:instanceSlug:secretName`** (preventing cross-tenant or cross-field ciphertext substitution).
     - Each workspace DEK is wrapped with our Worker's rotatable **KEK** (`SECRETS_MASTER_KEY_V*`, stored with `keyVersion`, upgradeable to AWS/GCP KMS later with zero schema change).
     - Deleting a workspace destroys its wrapped DEK (**crypto-shredding**).
     - Customer's Cloudflare Deploy Token supports an optional **one-time (non-stored)** mode for users who prefer pasting it per deploy.
     - Never returned in any `fate` view or client response; decrypted only inside server-side `void/workflows` steps.
3. **Employee / mailbox-user secrets** (employee passwords, passkeys, MFA, Mac JMAP device keys, personal MCP keys): **never stored in `apps/saas`**. Employees set their own password via Mailflare's reset/SSO email, authenticate directly with their own credentials during self-service Mac onboarding (`POST /api/auth/device`), and store device/MCP keys in their **macOS Keychain**.

---

## 5. GUI Stack: Void + `fate` + `void/live` + `fbtee` + `React Aria Components`

`apps/saas` is scaffolded with **Void + [`fate`](https://fate.technology)** (`vp create fate` with the Void backend template, React 19.3+ + `react-fate` + `void-fate`), **`void/live`** for realtime updates, **[`fbtee`](https://github.com/nkzw-tech/fbtee)** directly for i18n (pre-wired in `create-fate`), and **`react-aria-components`** + **Tailwind CSS v4** for a purpose-built control-plane UI kit:

### Why this stack fits `mailflare-provision`
- **First-class Void backend:** `vp create fate` (Void template) pre-wires `void`, `@void/react`, `void-fate`, `react-fate`, `fbtee` v7 (`@nkzw/vite-plugin-fbtee`), Tailwind CSS v4, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, and `@nkzw/stack`.
- **View composition & data masking:** Each UI panel (Instance Health, Workers AI Settings, Employee Matrix, Shared Mailboxes, Mac Onboarding) co-locates its `view<T>()` requirements; `fate` composes them into one request per screen with zero waterfalls and strict TypeScript types.
- **Realtime GUI updates via `void/live` + `fate` Live Views:** `void/workflows` provisioning steps (`plan`, `apply`, `verify`) call `live.publish(...)` on a `defineLiveStream` Durable Object stream (`void/live`); `fate`'s **Live Views** subscribe over one multiplexed SSE connection and merge each step update directly into the normalized cache as provisioning runs — zero polling, automatic reconnection with `lastEventId`.
- **Optimistic updates & durable mutations:** Edits to employee assignments, shared mailboxes, or AI prompts update immediately in the UI and roll back cleanly if GitHub conflict detection (`sha` mismatch) or validation rejects the commit.
- **UI Component System — `react-aria-components` + Tailwind v4 + bespoke `src/ui/` kit:**
  - Chosen over generic template kits specifically for a **dense, keyboard-first DevOps / GitOps control plane** (Linear / Cloudflare Dashboard aesthetic):
  - Provides production-grade headless primitives that simpler libraries omit: accessible keyboard-navigable **`Table`** (Org Employee × Instance Matrix), **`Tree` / `DisclosureGroup`** (live `+ / ~ / -` Plan & YAML Diff inspector), **`TagGroup` & `ComboBox`** (domains, aliases, employee groups, Workers AI model pickers), **`AlertDialog`** (destructive approval gates), and a global **`⌘K` Command Palette**.
  - **Native i18n & RTL pairing with `fbtee`:** `react-aria-components`'s `I18nProvider` syncs directly with `fbtee`'s active locale — giving automatic RTL layout mirroring, localized ARIA labels, and international keyboard semantics across all languages Mailflare supports.
  - **Clean Tailwind v4 styling:** Styled via `data-*` interaction states (`data-[focus-visible]`, `data-[selected]`, `data-[invalid]`) with `@nkzw/stack`, `cva`, and `lucide-react` — full source ownership, tiny edge SSR footprint, and zero third-party untranslatable strings.
- **Internationalization (`fbtee`):** All UI copy translated directly with [`nkzw-tech/fbtee`](https://github.com/nkzw-tech/fbtee) (plus `Intl` / `Temporal` for dates, times, and numbers), built into the template's `fbtee:collect` / `fbtee:translate` scripts.

### Security & RBAC checklist for Void + `fate` + `void/live`
- **3-tier workspace RBAC:** Enforce `owner` (full control + billing + Cloudflare/GitHub linking + destructive approvals), `maintainer` (config edits, `plan`, non-destructive `apply`, PRs), and `employee` (strictly limited to **Self-Service Mac & iOS Onboarding** for their own assigned instances — zero access to org configs, tokens, or `apply`).
- Separate production `BETTER_AUTH_SECRET` and `FATE_RECEIPT_KEY` (stored as Worker secrets via `void secret put`, never committed).
- Disable Better Auth `session.cookieCache` so revoked sessions take effect immediately on the next request.
- Enforce **row-level read access** on every `fate` view and **topic-level `onSubscribe` authorization** on `void/live` (`allowAnonymousControl: false`, scoped strictly to the signed-in user's workspace membership & role; close streams when membership or role changes).
- Enable Better Auth rate limiting on sign-in endpoints and verify GitHub webhook `X-Hub-Signature-256` HMAC signatures using Web Crypto before processing any webhook.

---

## 6. Core GUI Screens

1. **Onboarding Wizard:** Connect GitHub App → pick/initialize config repo → connect Cloudflare (2-token guided 1-click links or auto-mint token) → deploy first Mailflare instance.
2. **Fleet / Instances Overview:** Every Mailflare instance (`mail.<domain>`), Mailflare version pin, Workers AI status, DNS/MX/SPF/DKIM/DMARC health badge, last backup age, and one-click `Plan` / `Apply` / `Verify`.
3. **Instance Deep Config:** Branding, modular apps toggle, Cloudflare Workers AI models, shared mailboxes (`support@`, `sales@`) with per-shared-mailbox AI instructions/reviewers/auto-draft limits, domain routing rules, deliverability (DMARC/MTA-STS), webhooks, MCP keys, and OIDC SSO.
4. **Org Employee Matrix:** Single table of employees × instances (toggle membership, role, shared mailbox access, offboard/disable everywhere in one action).
5. **Plan & Run Stream (`void/live` + `fate` Live Views):** Live-streaming `void/workflows` log + colorized `+ / ~ / -` diff viewer with explicit approval gates for destructive changes (`--confirm-mx`, `--confirm-destroy`).
6. **Employee Self-Service Mac & iOS Onboarding:** Authenticated employee view showing their `Mailflare.app` download link (`hieunc229/mailflare-macos`), per-instance sign-in form (employee enters their own Mailflare password to mint a revocable JMAP device key + `mailflare://signin?...` QR code straight into their macOS Keychain — password never stored), MCP setup snippets, and iOS PWA + CalDAV/CardDAV `.mobileconfig` download.
