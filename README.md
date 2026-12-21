# mailflare-provision

Idempotent, deep provisioning for isolated [Mailflare](https://github.com/hieunc229/mailflare) instances — **one product, one domain, one Cloudflare Worker instance** — plus employee onboarding for the native [Mailflare macOS app](https://github.com/hieunc229/mailflare-macos).

Built in pure TypeScript on Web Standards (`fetch`-only core) so the exact same provisioning engine runs:
- **Locally / in CI** as a CLI with secrets stored in **NodeWarden** (`fnox` / Bitwarden-compatible vault)
- **As a SaaS product** inside a **Void** Cloudflare Worker (with Cloudflare Workflows), letting any user provision and manage Mailflare instances on their own Cloudflare account.

## Key principles

- **1 product = 1 domain = 1 isolated Mailflare instance** (own Worker, D1, R2, Queues, Turnstile, custom domain `mail.<domain>`, per-zone scoped `CF_TOKEN`, branding, and Workers AI config).
- **Shared team directory, per-product specs** — hire or offboard an employee once and converge every product instance idempotently.
- **Deep configuration via HTTP only** — zero direct D1 SQL, zero Mailflare fork, stock pinned upstream `hieunc229/mailflare` releases (`v0.6.4+`).
- **Cloudflare Workers AI first-class** — instance-level Workers AI models plus per-mailbox instructions, reviewers, auto-draft limits, and MCP access.
- **Employee macOS onboarding** — installs/updates `Mailflare.app` (`hieunc229/mailflare-macos`) and sets up revocable JMAP device keys across every product into one unified inbox.
- **Public repo, zero secrets in git** — real org/product specs live outside this repo; all tokens, keys, and passwords live in NodeWarden (CLI) or encrypted tenant storage (Void SaaS).

## Plans

All architecture decisions and implementation phases live in [`plans/`](plans/README.md):

- [plans/README.md](plans/README.md) — status and plan index
- [plans/01-architecture.md](plans/01-architecture.md) — system design, config model, ports, Cloudflare/Mailflare/macOS boundaries
- [plans/02-roadmap.md](plans/02-roadmap.md) — phased build plan from spike to CLI to Void SaaS Worker
