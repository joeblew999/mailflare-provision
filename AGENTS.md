# Working here

Read the code and [`plans/`](plans/README.md) before changing anything. Keep this file and [`plans/`](plans/README.md) up to date whenever a decision, command, or boundary changes.

## Hard rules

1. **This repository is public.** Never commit real domains, real employee names/emails, passwords, tokens, keys, or customer specs. Only generic `*.example` templates belong here. Real org/instance specs live in a separate private user config repo (our Customer #1 dogfooding repo).
2. **Plans live in `plans/`.** One file per plan, status at the top (`ready`, `doing`, `next`, `later`, `superseded`, or `done <date>`), steps as checkboxes, and a line in [`plans/README.md`](plans/README.md). Never leave project context in scratchpads or private notes.
3. **Everything has a CLI command.** Every operation in this system — infra, Mailflare deep config, upgrades, rollbacks, `doctor`, token guides, employee onboarding invites, Mac setup/revoke, and SaaS/GitHub ops — must be runnable from `apps/cli` (with `--json` support for scripts and AI agents) so any human, teammate, or agent can operate the full system without clicking through a UI.
4. **`packages/core` is Worker-safe.** Pure TypeScript and Web Standards (`fetch`, Web Crypto) only — no Node filesystem, no child processes, no `process.env`. Everything in `packages/core` must run identically in `apps/cli` and inside `apps/saas` (`void/workflows`).
5. **Never touch Mailflare's internal D1 SQL.** Configure Mailflare strictly through its HTTP APIs (`public-v1` Bearer API key + version-pinned `session-admin` Primary Admin session). Do not maintain a fork of `coworkinc/mailflare`; target configurable pinned upstream releases (`v0.6.4+`), with zero license-bypass logic.
6. **Respect Mailflare's verified boundaries:**
   - Leave `TURNSTILE_SECRET_KEY` unset by default on provisioned instances (Turnstile blocks automated `/api/auth/register` & `/api/auth/login`).
   - Reconcile **instance-level settings, domains, accounts, domain routing rules, and shared mailboxes** (`support@`, `sales@`, etc., including shared-mailbox Workers AI prompts/reviewers). Personal mailbox settings belong to the employee.
   - Never store employee passwords or Mac JMAP device keys anywhere in `mailflare-provision`.
7. **One authoritative `SecretStore` per workspace (no split-brain):**
   - CLI workspaces use **`fnox`** (NodeWarden / Bitwarden for our team; any `fnox` backend for others).
   - SaaS workspaces use **envelope-encrypted Void D1** (`VoidEncryptedSecretStore`, per-workspace AES-256-GCM DEK + AAD wrapped by rotatable `SECRETS_MASTER_KEY_V*`).
   - Never write plaintext credentials to disk in a tracked path.
8. **Toolchain & GUI stack:**
   - **Core & CLI:** Bun + Vite+ (`vp check`, `vp test`, `vp build`). No type assertions (`as T` / `<T>x`, only `as const`); validate external inputs and API responses with `zod` at the boundary.
   - **GUI (`apps/saas`):** Official `vp create fate` Void template — **Void SDK** (`void/auth`, `void/db`, `void/workflows`, `void/live`) + **`fate`** (`void-fate` / `react-fate` Live Views) + **`fbtee`** (`nkzw-tech/fbtee`) + **`react-aria-components`** + **Tailwind CSS v4** + `@nkzw/stack` + `lucide-react`. Enforce 3-tier workspace RBAC (`owner` / `maintainer` / `employee`) on every view and `void/live` topic.
9. **Idempotency & safety are non-negotiable.** Every provisioning step supports `doctor`, `plan` (read-only diff), `apply` (converge, safe to re-run half-finished), and `verify` (end-to-end live check). Destructive actions require explicit confirmation (`--confirm-mx`, `--confirm-destroy <slug>`, `--purge-data`).
