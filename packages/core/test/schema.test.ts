import { describe, expect, it } from "vite-plus/test";
import { ConfigValidationError, InMemoryConfigRepo, loadAndResolveConfig } from "../src/index.ts";

const BASE_DEFAULTS = `
cloudflare:
  accountId: "acc-default"
  tokenMode: auto-mint
ai:
  enabled: true
  provider: cloudflare
  models:
    - "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
`;

const BASE_EMPLOYEES = `
employees:
  - id: alice
    name: Alice Founder
    localPart: alice
    personalEmail: alice@personal.example
    groups: [founders, engineering]
    defaultRole: admin
  - id: bob
    name: Bob Support
    localPart: bob
    personalEmail: bob@personal.example
    groups: [support]
    defaultRole: user
  - id: carol
    name: Carol Offboarded
    localPart: carol
    personalEmail: carol@personal.example
    groups: [support]
    disabled: true
`;

describe("loadAndResolveConfig", () => {
  it("merges org defaults, employee groups, and single/multi-domain instances deterministically", async () => {
    const repo = new InMemoryConfigRepo({
      "org/defaults.yaml": BASE_DEFAULTS,
      "org/employees.yaml": BASE_EMPLOYEES,
      "instances/_draft.yaml": "not: valid: yaml: [",
      "instances/product-a.yaml": `
slug: product-a
canary: true
domains:
  - product-a.example
members:
  groups: [founders, support]
  exclude: [carol]
  overrides:
    bob:
      aliases: [helpdesk]
sharedMailboxes:
  - localPart: support
    displayName: Support
    members:
      - employeeId: bob
        permission: send_as
    ai:
      enabled: true
      autoDraftEnabled: true
      reviewerEmployeeId: bob
      dailyLimit: 30
      instructions: Keep replies short.
`,
      "instances/product-b.yaml": `
slug: product-b
domains:
  - product-b.example
  - product-b.net
cloudflare:
  accountId: "acc-separate"
  jurisdiction: eu
members:
  employees: [alice]
  overrides:
    alice:
      useAllDomains: true
`,
    });

    const resolved = await loadAndResolveConfig(repo);
    expect(resolved.instances).toHaveLength(2);

    const instA = resolved.instances.find((i) => i.slug === "product-a");
    expect(instA).toBeDefined();
    expect(instA?.appUrl).toBe("https://mail.product-a.example");
    expect(instA?.resources).toEqual({
      workerName: "mailflare-product-a",
      customDomain: "mail.product-a.example",
      d1DatabaseName: "mailflare-product-a",
      r2BucketName: "mailflare-product-a-raw",
      queues: {
        inbound: "mailflare-product-a-inbound",
        inboundDlq: "mailflare-product-a-inbound-dlq",
        outbound: "mailflare-product-a-outbound",
        agent: "mailflare-product-a-agent",
      },
    });
    expect(instA?.cloudflare.accountId).toBe("acc-default");
    expect(instA?.members.map((m) => m.employeeId)).toEqual(["alice", "bob"]);
    expect(instA?.members.find((m) => m.employeeId === "bob")?.aliases).toEqual(["helpdesk"]);
    expect(instA?.sharedMailboxes[0]?.ai?.modelId).toBe("@cf/meta/llama-3.3-70b-instruct-fp8-fast");

    const instB = resolved.instances.find((i) => i.slug === "product-b");
    expect(instB?.domains).toEqual(["product-b.example", "product-b.net"]);
    expect(instB?.cloudflare.accountId).toBe("acc-separate");
    expect(instB?.cloudflare.jurisdiction).toBe("eu");
    expect(instB?.members[0]?.useAllDomains).toBe(true);
  });

  it("keeps disabled employees in members so reconciler can disable them across instances", async () => {
    const repo = new InMemoryConfigRepo({
      "org/defaults.yaml": BASE_DEFAULTS,
      "org/employees.yaml": BASE_EMPLOYEES,
      "instances/product-a.yaml": `
slug: product-a
domains: [product-a.example]
members:
  groups: [support]
`,
    });

    const resolved = await loadAndResolveConfig(repo);
    const carol = resolved.instances[0]?.members.find((m) => m.employeeId === "carol");
    expect(carol?.disabled).toBe(true);
  });

  it("rejects overlapping domains across active instances, but permits archived instances", async () => {
    const conflictRepo = new InMemoryConfigRepo({
      "org/defaults.yaml": BASE_DEFAULTS,
      "org/employees.yaml": BASE_EMPLOYEES,
      "instances/one.yaml": `
slug: one
domains: [shared.example]
`,
      "instances/two.yaml": `
slug: two
domains: [shared.example]
`,
    });

    await expect(loadAndResolveConfig(conflictRepo)).rejects.toThrow(ConfigValidationError);

    const archivedRepo = new InMemoryConfigRepo({
      "org/defaults.yaml": BASE_DEFAULTS,
      "org/employees.yaml": BASE_EMPLOYEES,
      "instances/one.yaml": `
slug: one
status: archived
domains: [shared.example]
`,
      "instances/two.yaml": `
slug: two
status: active
domains: [shared.example]
`,
    });

    const resolved = await loadAndResolveConfig(archivedRepo);
    expect(resolved.instances).toHaveLength(2);
  });

  it("enforces Mailflare shared-mailbox reviewer permissions and auto-draft vs auto-reply exclusion", async () => {
    const repo = new InMemoryConfigRepo({
      "org/defaults.yaml": BASE_DEFAULTS,
      "org/employees.yaml": BASE_EMPLOYEES,
      "instances/bad.yaml": `
slug: bad
domains: [bad.example]
members:
  groups: [support]
sharedMailboxes:
  - localPart: support
    displayName: Support
    members:
      - employeeId: bob
        permission: read_only
    autoReply:
      enabled: true
      body: Out of office
    ai:
      enabled: true
      autoDraftEnabled: true
      reviewerEmployeeId: bob
      instructions: Reply politely
`,
    });

    let caught: unknown;
    try {
      await loadAndResolveConfig(repo);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigValidationError);
    if (caught instanceof ConfigValidationError) {
      expect(caught.issues.some((i) => i.message.includes("autoDraftEnabled"))).toBe(true);
    }
  });

  it("rejects a read_only or disabled AI draft reviewer on a shared mailbox", async () => {
    const repo = new InMemoryConfigRepo({
      "org/defaults.yaml": BASE_DEFAULTS,
      "org/employees.yaml": BASE_EMPLOYEES,
      "instances/bad-reviewer.yaml": `
slug: bad-reviewer
domains: [bad-reviewer.example]
members:
  groups: [support]
sharedMailboxes:
  - localPart: support
    displayName: Support
    members:
      - employeeId: bob
        permission: read_only
      - employeeId: carol
        permission: full_access
    ai:
      enabled: true
      autoDraftEnabled: true
      reviewerEmployeeId: bob
  - localPart: sales
    displayName: Sales
    members:
      - employeeId: carol
        permission: full_access
    ai:
      enabled: true
      autoDraftEnabled: true
      reviewerEmployeeId: carol
`,
    });

    let caught: unknown;
    try {
      await loadAndResolveConfig(repo);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigValidationError);
    if (caught instanceof ConfigValidationError) {
      expect(caught.issues).toHaveLength(2);
      expect(caught.issues[0]?.message).toContain("needs send_on_behalf");
      expect(caught.issues[1]?.message).toContain("active (non-disabled)");
    }
  });

  it("rejects filename and slug mismatch", async () => {
    const repo = new InMemoryConfigRepo({
      "org/defaults.yaml": BASE_DEFAULTS,
      "instances/wrong-name.yaml": `
slug: right-name
domains: [right.example]
`,
    });

    await expect(loadAndResolveConfig(repo)).rejects.toThrow(/Filename expects slug 'wrong-name'/);
  });
});
