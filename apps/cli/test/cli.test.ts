import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { runCli } from "../src/main.ts";

const EXAMPLES_DIR = resolve(import.meta.dirname, "../../../examples");

describe("mailflare-provision CLI (Phase 1)", () => {
  it("validates the repository examples/ specs with --json output", async () => {
    const result = await runCli(["validate", "--config", EXAMPLES_DIR, "--json"]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");

    const payload: unknown = JSON.parse(result.stdout);
    expect(payload).toMatchObject({
      ok: true,
      employeeCount: 3,
      mailflare: {
        repo: "coworkinc/mailflare",
        ref: "v0.6.4",
      },
      macos: {
        repo: "hieunc229/mailflare-macos",
        version: "1.8",
      },
    });
  });

  it("filters by --instance and fails cleanly on unknown slugs", async () => {
    const okResult = await runCli([
      "validate",
      "--config",
      EXAMPLES_DIR,
      "--instance",
      "acme-app",
      "--json",
    ]);
    expect(okResult.exitCode).toBe(0);
    expect(okResult.stdout).toContain("acme-app.example");
    expect(okResult.stdout).not.toContain("acme-multi");

    const missingResult = await runCli([
      "validate",
      "--config",
      EXAMPLES_DIR,
      "--instance",
      "does-not-exist",
      "--json",
    ]);
    expect(missingResult.exitCode).toBe(1);
    expect(missingResult.stdout).toContain("does-not-exist");
  });
});
