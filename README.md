# mailflare-provision

Idempotent, deeply configurable provisioning for [Mailflare](https://github.com/coworkinc/mailflare) on Cloudflare — built so **both our team and anyone else** can deploy, deeply configure, and maintain Mailflare instances cleanly, plus help employees onboard onto the native [Mailflare macOS app](https://github.com/hieunc229/mailflare-macos).

Built in pure TypeScript on Web Standards (`fetch`-only core) on **Bun + Vite+ (`vp`)** so the exact same engine runs:

- **CLI-operated workspaces (`apps/cli`)** — config in your private GitHub repo, secrets exclusively in **`fnox`** (NodeWarden / Bitwarden for our team; 1Password, macOS Keychain, `age`, Bitwarden, or cloud vaults for others)
- **SaaS-operated workspaces (`apps/saas`)** — a standard **Void + [`fate`](https://github.com/nkzw-tech/fate) + `void/live` + [`fbtee`](https://github.com/nkzw-tech/fbtee)** Cloudflare Worker app (`void/auth`, `void/db`, `void/workflows`) connected to each user's private GitHub config repo via a **GitHub App**, provisioning Mailflare directly into each user's own Cloudflare account.

## Key principles

- **1 domain per product instance by default, multi-domain supported** — full isolation (own Worker, D1, R2, 4 Queues, custom domain `mail.<domain>`, per-zone scoped `CF_TOKEN`, branding, and Workers AI config), while also allowing multiple domains on one instance when desired.
- **Shared team directory, per-instance specs** — hire or offboard an employee once and converge every instance idempotently.
- **Deep configuration via HTTP only** — zero direct D1 SQL, zero fork required, configurable upstream release (`coworkinc/mailflare` `v0.6.4+`). Manages instance-level settings, domains, accounts, and shared mailboxes; never stores employee passwords or fights personal UI settings.
- **Cloudflare Workers AI first-class** — instance-level Workers AI models plus shared-mailbox instructions, reviewers, auto-draft limits, and MCP access.
- **Employee self-service macOS onboarding** — installs/updates `Mailflare.app` (`hieunc229/mailflare-macos`) and walks each employee through authenticating once per instance into their macOS Keychain for a unified inbox.
- **Public repo, zero secrets in git** — real specs live in each user's own private GitHub repo; all secrets flow through `SecretStore`.

## Quick start (Phase 1)

```bash
bun install
bun run check                                       # oxfmt + oxlint + tsrs typecheck
bun run test                                        # unit tests (packages/core, adapters, cli)
bun run cli validate --config examples              # validate example specs
bun run cli validate --config examples --json       # machine-readable JSON output
```

## Plans

All architecture decisions, spike findings, and implementation phases live in [`plans/`](plans/README.md):

- [plans/README.md](plans/README.md) — status and plan index
- [plans/01-architecture.md](plans/01-architecture.md) — locked-in architecture, config model, ports, token modes, secret boundaries, and Void SaaS path
- [plans/04-github-gitops-gui.md](plans/04-github-gitops-gui.md) — GitHub App least-privilege repo permissions, atomic GitOps workflow, SaaS secret storage, and Void + `fate` + `void/live` + `fbtee` + `react-aria-components` GUI
- [plans/05-operations-and-product.md](plans/05-operations-and-product.md) — Day-2 operations, canary upgrades, concurrency locks, safe destroy, backup/DR, pre-flight `doctor`, and SaaS product tiers
- [plans/02-roadmap.md](plans/02-roadmap.md) — phased build roadmap (Phase 0 complete → Phase 5 Void + `fate` SaaS)
- [plans/03-spike-findings.md](plans/03-spike-findings.md) — verified code findings from `coworkinc/mailflare` `v0.6.4`, `hieunc229/mailflare-macos` `v1.8`, and NodeWarden/`fnox`
