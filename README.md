# mailflare-provision

Idempotent, deeply configurable provisioning for [Mailflare](https://github.com/coworkinc/mailflare) on Cloudflare — built so **both our team and anyone else** can deploy, deeply configure, and maintain Mailflare instances cleanly, plus onboard employees onto the native [Mailflare macOS app](https://github.com/hieunc229/mailflare-macos).

Built in pure TypeScript on Web Standards (`fetch`-only core) on **Bun + Vite+ (`vp`)** so the exact same engine runs:
- **Locally / in CI (`apps/cli`)** — with secrets via **`fnox`** (NodeWarden / Bitwarden, 1Password, macOS Keychain, `age`, AWS/GCP Secrets)
- **As a public SaaS (`apps/saas`)** — a standard **Void + [`fate`](https://github.com/nkzw-tech/fate) + `void/live` + [`fbtee`](https://github.com/nkzw-tech/fbtee)** Cloudflare Worker app (`void/auth`, `void/db`, `void/workflows`) connected to each user's private GitHub config repo via a **GitHub App**, provisioning Mailflare directly into each user's own Cloudflare account.

## Key principles

- **1 domain per product instance by default, multi-domain supported** — full isolation (own Worker, D1, R2, 4 Queues, Turnstile, custom domain `mail.<domain>`, per-zone scoped `CF_TOKEN`, branding, and Workers AI config), while also allowing multiple domains on one instance when desired.
- **Shared team directory, per-instance specs** — hire or offboard an employee once and converge every instance idempotently.
- **Deep configuration via HTTP only** — zero direct D1 SQL, zero fork required, configurable upstream release (`coworkinc/mailflare` `v0.6.4+`).
- **Cloudflare Workers AI first-class** — instance-level Workers AI models plus per-mailbox instructions, reviewers, auto-draft limits, and MCP access.
- **Employee macOS onboarding** — installs/updates `Mailflare.app` (`hieunc229/mailflare-macos`) and sets up revocable JMAP device keys across every instance into one unified inbox.
- **Public repo, zero secrets in git** — real specs live outside this repo; all tokens, keys, and passwords flow through `SecretStore`.

## Plans

All architecture decisions, spike findings, and implementation phases live in [`plans/`](plans/README.md):

- [plans/README.md](plans/README.md) — status and plan index
- [plans/01-architecture.md](plans/01-architecture.md) — full architecture, config model, ports, token modes, ownership boundaries, and Void SaaS path
- [plans/04-github-gitops-gui.md](plans/04-github-gitops-gui.md) — GitHub App least-privilege repo permissions, atomic GitOps workflow, and Void + `fate` web GUI
- [plans/02-roadmap.md](plans/02-roadmap.md) — phased build roadmap (Phase 0 complete → Phase 5 Void + `fate` SaaS)
- [plans/03-spike-findings.md](plans/03-spike-findings.md) — verified findings from `coworkinc/mailflare` `v0.6.4`, `hieunc229/mailflare-macos` `v1.8`, and NodeWarden/`fnox`
