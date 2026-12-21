# Plans

One file per plan. Status at the top: `doing`, `next`, `later`, `superseded`, or `done <date>`.

## Active & Next

- [01-architecture.md](01-architecture.md) — `ready` — Core architecture: locked-in boundaries, actors & 2-repo Customer #1 model, isolated instances (1 domain default, N supported), pure-TS Worker-safe engine, 2-mode Cloudflare provisioning, HTTP-only deep Mailflare reconciler, universal `fnox` / NodeWarden secrets, macOS onboarding, and Void SaaS path.
- [04-github-gitops-gui.md](04-github-gitops-gui.md) — `ready` — GitHub App least-privilege repo permissions, atomic GitOps workflow, SaaS envelope-encrypted secrets, 3-tier RBAC, and Void + `fate` + `void/live` + `fbtee` + `react-aria-components` GUI design.
- [05-operations-and-product.md](05-operations-and-product.md) — `ready` — Day-2 operations, reliability & SaaS product spec: strict apply ordering, canary fleet upgrades, concurrency locks, webhook loop guard, rate limits, safe decommission/destroy, backup honesty, pre-flight `doctor`, and recurring SaaS monitoring/tiers.
- [02-roadmap.md](02-roadmap.md) — `doing` — Phased execution checklist (Phases 0–1 complete; Phase 2 Cloudflare provisioner next).

## Done

- [03-spike-findings.md](03-spike-findings.md) — `done 2026-12-21` — Verified findings from `coworkinc/mailflare` `v0.6.4`, `coworkinc/skills`, `hieunc229/mailflare-macos` `v1.8`, and local NodeWarden/`fnox`.
