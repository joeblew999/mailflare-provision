import { parse as parseYaml } from "yaml";
import type { z } from "zod";
import type { ConfigRepo } from "../ports/config-repo.ts";
import { instanceSpecSchema, orgDefaultsSchema, orgEmployeesSchema } from "./types.ts";
import type {
  CloudflareResourceNames,
  Employee,
  InstanceDesiredState,
  InstanceSpec,
  OrgDefaults,
  ResolvedFleetConfig,
  ResolvedMember,
  ResolvedSharedMailbox,
} from "./types.ts";

export interface ConfigIssue {
  file: string;
  path: string;
  message: string;
}

export class ConfigValidationError extends Error {
  readonly issues: ReadonlyArray<ConfigIssue>;

  constructor(issues: ReadonlyArray<ConfigIssue>) {
    const summary = issues
      .map((issue) => `${issue.file}${issue.path ? ` (${issue.path})` : ""}: ${issue.message}`)
      .join("\n");
    super(`Configuration validation failed:\n${summary}`);
    this.name = "ConfigValidationError";
    this.issues = issues;
  }
}

function parseYamlDocument<T>(
  file: string,
  raw: string,
  schema: z.ZodType<T>,
  issues: Array<ConfigIssue>,
): T | null {
  let parsed: unknown;
  try {
    parsed = parseYaml(raw);
  } catch (error) {
    issues.push({
      file,
      path: "",
      message: error instanceof Error ? `Invalid YAML: ${error.message}` : "Invalid YAML",
    });
    return null;
  }

  const result = schema.safeParse(parsed ?? {});
  if (!result.success) {
    for (const issue of result.error.issues) {
      issues.push({
        file,
        path: issue.path.map(String).join("."),
        message: issue.message,
      });
    }
    return null;
  }
  return result.data;
}

export function deriveResourceNames(slug: string, appUrl: string): CloudflareResourceNames {
  const customDomain = new URL(appUrl).hostname;
  const workerName = `mailflare-${slug}`;
  return {
    workerName,
    customDomain,
    d1DatabaseName: workerName,
    r2BucketName: `${workerName}-raw`,
    queues: {
      inbound: `${workerName}-inbound`,
      inboundDlq: `${workerName}-inbound-dlq`,
      outbound: `${workerName}-outbound`,
      agent: `${workerName}-agent`,
    },
  };
}

function canSendOnSharedMailbox(permission: string): boolean {
  return (
    permission === "send_on_behalf" || permission === "send_as" || permission === "full_access"
  );
}

function resolveInstance(
  file: string,
  spec: InstanceSpec,
  defaults: OrgDefaults,
  employeeMap: ReadonlyMap<string, Employee>,
  issues: Array<ConfigIssue>,
): InstanceDesiredState {
  const primaryDomain = spec.domains[0] ?? "";
  const appUrl = spec.appUrl ?? `https://mail.${primaryDomain}`;
  const resources = deriveResourceNames(spec.slug, appUrl);

  const cloudflare = {
    accountId: spec.cloudflare?.accountId ?? defaults.cloudflare.accountId,
    tokenMode: spec.cloudflare?.tokenMode ?? defaults.cloudflare.tokenMode,
    jurisdiction: spec.cloudflare?.jurisdiction ?? defaults.cloudflare.jurisdiction,
    region: spec.cloudflare?.region ?? defaults.cloudflare.region,
    placement: spec.cloudflare?.placement ?? defaults.cloudflare.placement,
  };

  const mergedAi = spec.ai ?? defaults.ai;
  const defaultModel = mergedAi.defaultModel ?? mergedAi.models[0] ?? "";

  const memberIds = new Set<string>();
  const wantedGroups = new Set(spec.members.groups);

  for (const emp of employeeMap.values()) {
    if (emp.groups.some((group) => wantedGroups.has(group))) {
      memberIds.add(emp.id);
    }
  }

  for (const empId of spec.members.employees) {
    if (!employeeMap.has(empId)) {
      issues.push({
        file,
        path: "members.employees",
        message: `Unknown employee id '${empId}'`,
      });
      continue;
    }
    memberIds.add(empId);
  }

  for (const excludedId of spec.members.exclude) {
    if (!employeeMap.has(excludedId)) {
      issues.push({
        file,
        path: "members.exclude",
        message: `Unknown excluded employee id '${excludedId}'`,
      });
      continue;
    }
    memberIds.delete(excludedId);
  }

  for (const overrideId of Object.keys(spec.members.overrides)) {
    if (!employeeMap.has(overrideId)) {
      issues.push({
        file,
        path: `members.overrides.${overrideId}`,
        message: `Unknown employee id '${overrideId}' in overrides`,
      });
    } else if (!memberIds.has(overrideId)) {
      issues.push({
        file,
        path: `members.overrides.${overrideId}`,
        message: `Employee '${overrideId}' has an override but is not a member of instance '${spec.slug}'`,
      });
    }
  }

  const members: Array<ResolvedMember> = [];
  for (const id of [...memberIds].sort()) {
    const emp = employeeMap.get(id);
    if (!emp) {
      continue;
    }
    const override = spec.members.overrides[id];
    const resolvedMember: ResolvedMember = {
      employeeId: emp.id,
      name: emp.name,
      localPart: emp.localPart,
      email: `${emp.localPart}@${primaryDomain}`,
      personalEmail: emp.personalEmail,
      role: override?.role ?? emp.defaultRole,
      disabled: emp.disabled,
      aliases: override?.aliases ?? [],
      useAllDomains: override?.useAllDomains ?? false,
    };
    if (emp.timeZone) {
      resolvedMember.timeZone = emp.timeZone;
    }
    members.push(resolvedMember);
  }

  const memberById = new Map(members.map((m) => [m.employeeId, m]));
  const domainSet = new Set(spec.domains);
  const seenSharedAddresses = new Set<string>();

  const sharedMailboxes: Array<ResolvedSharedMailbox> = spec.sharedMailboxes.map((mb, index) => {
    const domain = mb.domain ?? primaryDomain;
    if (!domainSet.has(domain)) {
      issues.push({
        file,
        path: `sharedMailboxes.${index}.domain`,
        message: `Domain '${domain}' is not listed in instance.domains`,
      });
    }
    const address = `${mb.localPart}@${domain}`;
    if (seenSharedAddresses.has(address)) {
      issues.push({
        file,
        path: `sharedMailboxes.${index}.localPart`,
        message: `Duplicate shared mailbox '${address}'`,
      });
    }
    seenSharedAddresses.add(address);

    const resolvedMembers: ResolvedSharedMailbox["members"] = [];
    for (const [mIndex, grant] of mb.members.entries()) {
      const member = memberById.get(grant.employeeId);
      if (!member) {
        issues.push({
          file,
          path: `sharedMailboxes.${index}.members.${mIndex}.employeeId`,
          message: `Employee '${grant.employeeId}' must be a member of instance '${spec.slug}' to access shared mailbox '${address}'`,
        });
        continue;
      }
      resolvedMembers.push({
        employeeId: grant.employeeId,
        email: member.email,
        permission: grant.permission,
      });
    }

    let resolvedAi: ResolvedSharedMailbox["ai"];
    if (mb.ai) {
      const modelId = mb.ai.modelId ?? defaultModel;
      if (mb.ai.modelId && !mergedAi.models.includes(mb.ai.modelId)) {
        issues.push({
          file,
          path: `sharedMailboxes.${index}.ai.modelId`,
          message: `Model '${mb.ai.modelId}' is not enabled in instance ai.models`,
        });
      }
      if (mb.ai.reviewerEmployeeId) {
        const reviewer = memberById.get(mb.ai.reviewerEmployeeId);
        const reviewerGrant = resolvedMembers.find(
          (entry) => entry.employeeId === mb.ai?.reviewerEmployeeId,
        );
        if (!reviewer || reviewer.disabled) {
          issues.push({
            file,
            path: `sharedMailboxes.${index}.ai.reviewerEmployeeId`,
            message: `Reviewer '${mb.ai.reviewerEmployeeId}' must be an active (non-disabled) member`,
          });
        } else if (!reviewerGrant || !canSendOnSharedMailbox(reviewerGrant.permission)) {
          issues.push({
            file,
            path: `sharedMailboxes.${index}.ai.reviewerEmployeeId`,
            message: `Reviewer '${mb.ai.reviewerEmployeeId}' needs send_on_behalf, send_as, or full_access on '${address}'`,
          });
        }
      }
      resolvedAi = {
        enabled: mb.ai.enabled,
        modelId,
        autoDraftEnabled: mb.ai.autoDraftEnabled,
        reviewerEmployeeId: mb.ai.reviewerEmployeeId,
        dailyLimit: mb.ai.dailyLimit,
        instructions: mb.ai.instructions,
      };
    }

    return {
      address,
      localPart: mb.localPart,
      domain,
      displayName: mb.displayName,
      aliases: mb.aliases,
      members: resolvedMembers,
      signature: mb.signature,
      autoReply: mb.autoReply,
      folders: mb.folders,
      rules: mb.rules,
      templates: mb.templates,
      ai: resolvedAi,
    };
  });

  const domainRoutingRules = spec.domainRoutingRules.map((rule, index) => {
    const domain = rule.domain ?? primaryDomain;
    if (!domainSet.has(domain)) {
      issues.push({
        file,
        path: `domainRoutingRules.${index}.domain`,
        message: `Domain '${domain}' is not listed in instance.domains`,
      });
    }
    return { ...rule, domain };
  });

  return {
    slug: spec.slug,
    status: spec.status,
    canary: spec.canary,
    primaryDomain,
    domains: spec.domains,
    appUrl,
    resources,
    mailflare: defaults.mailflare,
    macos: defaults.macos,
    cloudflare,
    storage: spec.storage ?? defaults.storage,
    branding: {
      appName: spec.branding?.appName ?? `${spec.slug} Mail`,
      iconPath: spec.branding?.iconPath,
      outboundAttachmentMaxMb: spec.branding?.outboundAttachmentMaxMb,
      driveStorageLimitGb: spec.branding?.driveStorageLimitGb,
    },
    apps: { ...defaults.apps, ...spec.apps },
    mailProviders: spec.mailProviders ?? { receiving: "cloudflare", sending: "cloudflare" },
    ai: { ...mergedAi, defaultModel },
    backups: { ...defaults.backups, ...spec.backups },
    spam: { ...defaults.spam, ...spec.spam },
    deliverability: { ...defaults.deliverability, ...spec.deliverability },
    security: spec.security ?? defaults.security,
    license: spec.license ?? defaults.license,
    members,
    sharedMailboxes,
    domainRoutingRules,
    webhooks: spec.webhooks,
    mcp: spec.mcp,
  };
}

export async function loadAndResolveConfig(repo: ConfigRepo): Promise<ResolvedFleetConfig> {
  const issues: Array<ConfigIssue> = [];

  const defaultsRaw = await repo.readFile("org/defaults.yaml");
  const defaults =
    defaultsRaw === null
      ? (issues.push({
          file: "org/defaults.yaml",
          path: "",
          message: "Missing required file org/defaults.yaml",
        }),
        null)
      : parseYamlDocument("org/defaults.yaml", defaultsRaw, orgDefaultsSchema, issues);

  const employeesRaw = await repo.readFile("org/employees.yaml");
  const employeesDoc =
    employeesRaw === null
      ? { employees: [] }
      : parseYamlDocument("org/employees.yaml", employeesRaw, orgEmployeesSchema, issues);

  const allInstanceFiles = (await repo.listFiles("instances/")).filter((file) => {
    const basename = file.split("/").pop() ?? "";
    return !basename.startsWith("_") && (basename.endsWith(".yaml") || basename.endsWith(".yml"));
  });

  const parsedInstances: Array<{ file: string; spec: InstanceSpec }> = [];
  for (const file of allInstanceFiles) {
    const raw = await repo.readFile(file);
    if (raw === null) {
      continue;
    }
    const spec = parseYamlDocument(file, raw, instanceSpecSchema, issues);
    if (spec) {
      const expectedSlug = (file.split("/").pop() ?? "").replace(/\.ya?ml$/, "");
      if (spec.slug !== expectedSlug) {
        issues.push({
          file,
          path: "slug",
          message: `Filename expects slug '${expectedSlug}', found '${spec.slug}'`,
        });
      }
      parsedInstances.push({ file, spec });
    }
  }

  if (defaults && employeesDoc) {
    const employeeMap = new Map(employeesDoc.employees.map((e) => [e.id, e]));
    const activeDomainOwner = new Map<string, string>();
    const resolvedInstances: Array<InstanceDesiredState> = [];

    for (const { file, spec } of parsedInstances) {
      if (spec.status === "active") {
        for (const domain of spec.domains) {
          const existingOwner = activeDomainOwner.get(domain);
          if (existingOwner) {
            issues.push({
              file,
              path: "domains",
              message: `Domain '${domain}' is already claimed by active instance '${existingOwner}'`,
            });
          } else {
            activeDomainOwner.set(domain, spec.slug);
          }
        }
      }
      resolvedInstances.push(resolveInstance(file, spec, defaults, employeeMap, issues));
    }

    if (issues.length === 0) {
      return {
        defaults,
        employees: employeesDoc.employees,
        instances: resolvedInstances,
      };
    }
  }

  throw new ConfigValidationError(issues);
}
