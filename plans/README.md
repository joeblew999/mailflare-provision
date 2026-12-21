# Plans

One file per plan. Status at the top: `doing`, `next`, `later`, `superseded`, or `done <date>`.

## Active & Next

- [01-architecture.md](01-architecture.md) — `ready` — Core architecture: isolated instances (1 domain default, N supported), pure-TS Worker-safe engine, 2-mode Cloudflare provisioning, HTTP-only deep Mailflare reconciler, universal `fnox` / NodeWarden secrets, macOS onboarding, and Void SaaS (`void/workflows`) path.
- [04-github-gitops-gui.md](04-github-gitops-gui.md) — `ready` — GitHub App least-privilege repo permissions, atomic GitOps workflow (CLI ↔ GUI parity), and Void + `fate` (`nkzw-tech/fate`) web GUI design.
- [02-roadmap.md](02-roadmap.md) — `next` — Phased execution checklist (Phase 0 complete; Phase 1 scaffold ready to start).

## Done

- [03-spike-findings.md](03-spike-findings.md) — `done 2026-12-21` — Verified findings from `coworkinc/mailflare` `v0.6.4`, `coworkinc/skills`, `hieunc229/mailflare-macos` `v1.8`, and local NodeWarden/`fnox`.
