import { describe, expect, it } from "vite-plus/test";
import { FnoxSecretStore, FnoxSecretStoreError } from "../src/index.ts";
import type { FnoxCommandInput, FnoxCommandResult } from "../src/index.ts";

describe("FnoxSecretStore", () => {
  it("passes secret values on stdin (never argv) and routes shared vs project providers", async () => {
    const calls: Array<FnoxCommandInput> = [];
    const values = new Map<string, string>();

    const store = new FnoxSecretStore({
      configPath: "/tmp/fnox.toml",
      runner: (input): Promise<FnoxCommandResult> => {
        calls.push(input);
        const cmdIndex = input.args.findIndex((a) => a === "get" || a === "set" || a === "remove");
        const cmd = cmdIndex >= 0 ? input.args[cmdIndex] : "";
        const key = cmdIndex >= 0 ? (input.args[cmdIndex + 1] ?? "") : "";

        if (cmd === "set") {
          values.set(key, input.stdin ?? "");
          return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
        }
        if (cmd === "get") {
          const found = values.get(key);
          if (found === undefined) {
            return Promise.resolve({ exitCode: 1, stdout: "", stderr: `Secret ${key} not found` });
          }
          return Promise.resolve({ exitCode: 0, stdout: `${found}\n`, stderr: "" });
        }
        if (cmd === "remove") {
          values.delete(key);
          return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
        }
        return Promise.resolve({ exitCode: 1, stdout: "", stderr: "unexpected command" });
      },
    });

    const sharedRef = { scope: { kind: "shared" } as const, name: "CLOUDFLARE_API_TOKEN" };
    const instRef = { scope: { kind: "instance", slug: "acme-app" } as const, name: "CF_TOKEN" };

    expect(await store.get(sharedRef)).toBeNull();

    await store.set(sharedRef, "super-secret-value", { description: "Deploy token" });
    await store.set(instRef, "zone-scoped-token");

    const setSharedCall = calls.find(
      (c) => c.args.includes("set") && c.args.includes("CLOUDFLARE_API_TOKEN"),
    );
    expect(setSharedCall?.args).toContain("--non-interactive");
    expect(setSharedCall?.args).toContain("--provider");
    expect(setSharedCall?.args).toContain("shared");
    expect(setSharedCall?.args.join(" ")).not.toContain("super-secret-value");
    expect(setSharedCall?.stdin).toBe("super-secret-value");

    const setInstCall = calls.find(
      (c) => c.args.includes("set") && c.args.includes("acme-app__CF_TOKEN"),
    );
    expect(setInstCall?.args).toContain("project");
    expect(setInstCall?.stdin).toBe("zone-scoped-token");

    expect(await store.get(sharedRef)).toBe("super-secret-value");
    expect(await store.has(instRef)).toBe(true);

    await store.delete(instRef);
    expect(await store.get(instRef)).toBeNull();
  });

  it("throws FnoxSecretStoreError when vault is locked or unreachable", async () => {
    const store = new FnoxSecretStore({
      runner: () =>
        Promise.resolve({
          exitCode: 1,
          stdout: "",
          stderr: "Bitwarden vault is locked",
        }),
    });

    await expect(
      store.get({ scope: { kind: "shared" }, name: "CLOUDFLARE_API_TOKEN" }),
    ).rejects.toThrow(FnoxSecretStoreError);
  });
});
