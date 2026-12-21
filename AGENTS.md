# Working here

Read the code and [`plans/`](plans/README.md) before changing anything.

## Hard rules

1. **This repository is public.** Never commit real domains, real employee names/emails, passwords, tokens, keys, or customer specs. Only generic `*.example` templates belong here.
2. **Plans live in `plans/`.** One file per plan, status at the top (`doing`, `next`, `later`, `done <date>`), steps as checkboxes, and a line in [`plans/README.md`](plans/README.md). Never leave project context in scratchpads or private notes.
3. **`packages/core` is Worker-safe.** Pure TypeScript and Web Standards (`fetch`, Web Crypto) only — no Node filesystem, no child processes, no `process.env`. Everything it runs must work identically in the CLI and inside a Void Cloudflare Worker.
4. **Never touch Mailflare's internal D1 SQL.** Configure Mailflare strictly through its own HTTP APIs. Do not maintain a fork of `coworkinc/mailflare`; target pinned upstream releases.
5. **All secrets go through `SecretStore`.** CLI mode uses `fnox` (NodeWarden / Bitwarden for our team; any `fnox` vault for others). SaaS mode uses encrypted Void storage. Never write plaintext credentials to disk in a tracked path.
6. **Void / Vite+ toolchain.** Use `bun` and `vp` (`vp check`, `vp test`, `vp build`). No type assertions (`as T` / `<T>x`, only `as const`); validate external inputs and API responses with `zod` at the boundary.
7. **Idempotency is non-negotiable.** Every provisioning step must support `plan` (read-only diff), `apply` (converge, safe to re-run half-finished), and `verify` (end-to-end live check). Destructive actions require explicit confirmation.
