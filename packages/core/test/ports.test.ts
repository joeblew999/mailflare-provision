import { describe, expect, it } from "vite-plus/test";
import {
  ConfigConflictError,
  InMemoryConfigRepo,
  InMemorySecretStore,
  MemoryLogger,
  secretKeyName,
} from "../src/ports/index.ts";

describe("core ports", () => {
  it("formats secret keys for shared and instance scopes", async () => {
    const store = new InMemorySecretStore();
    const sharedRef = { scope: { kind: "shared" } as const, name: "CLOUDFLARE_API_TOKEN" };
    const instRef = {
      scope: { kind: "instance", slug: "acme-app" } as const,
      name: "CF_TOKEN",
    };

    expect(secretKeyName(sharedRef)).toBe("CLOUDFLARE_API_TOKEN");
    expect(secretKeyName(instRef)).toBe("acme-app__CF_TOKEN");

    await store.set(sharedRef, "tok-1");
    await store.set(instRef, "tok-2");

    expect(await store.get(sharedRef)).toBe("tok-1");
    expect(await store.has(instRef)).toBe(true);
    await store.delete(instRef);
    expect(await store.get(instRef)).toBeNull();
  });

  it("enforces optimistic concurrency on InMemoryConfigRepo", async () => {
    const repo = new InMemoryConfigRepo({ "org/defaults.yaml": "initial" });
    const head1 = await repo.getHeadSha();
    expect(head1).toBe("mem-1");

    const commit = await repo.writeFiles([{ path: "instances/a.yaml", content: "slug: a" }], {
      message: "add a",
      expectedParentSha: head1 ?? undefined,
    });
    expect(commit.sha).toBe("mem-2");

    await expect(
      repo.writeFiles([{ path: "instances/b.yaml", content: "slug: b" }], {
        message: "stale write",
        expectedParentSha: "mem-1",
      }),
    ).rejects.toThrow(ConfigConflictError);
  });

  it("captures structured events in MemoryLogger", () => {
    const logger = new MemoryLogger();
    logger.info("hello", { count: 1 });
    logger.event({ level: "warn", message: "drift", instanceSlug: "acme-app", step: "plan" });
    expect(logger.entries).toHaveLength(2);
    expect(logger.entries[1]?.instanceSlug).toBe("acme-app");
  });
});
