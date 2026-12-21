import { z } from "zod";

const slugPattern = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const hostnamePattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const localPartPattern = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/;
const githubRepoPattern = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;

export const slugSchema = z
  .string()
  .trim()
  .regex(slugPattern, "Must be lowercase alphanumeric with hyphens (1-40 chars)");

export const hostnameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(hostnamePattern, "Must be a valid lowercase domain hostname");

export const localPartSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(localPartPattern, "Must be a valid lowercase email local-part");

export const mailflareSourceSchema = z.object({
  repo: z
    .string()
    .trim()
    .regex(githubRepoPattern, "Expected owner/repo format")
    .default("coworkinc/mailflare"),
  ref: z.string().trim().min(1).default("v0.6.4"),
  plugins: z.record(z.string().min(1), z.string().min(1)).optional(),
});

export const macosAppSchema = z.object({
  repo: z
    .string()
    .trim()
    .regex(githubRepoPattern, "Expected owner/repo format")
    .default("hieunc229/mailflare-macos"),
  version: z.string().trim().min(1).default("1.8"),
});

export const cloudflareTokenModeSchema = z.enum(["auto-mint", "two-token"]);
export const jurisdictionSchema = z.enum(["eu", "fedramp"]);

export const cloudflareDefaultsSchema = z.object({
  accountId: z.string().trim().min(1),
  tokenMode: cloudflareTokenModeSchema.default("two-token"),
  jurisdiction: jurisdictionSchema.optional(),
  region: z.string().trim().min(1).optional(),
  placement: z.string().trim().min(1).optional(),
});

export const cloudflareOverrideSchema = cloudflareDefaultsSchema.partial();

export const aiConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    provider: z.enum(["cloudflare", "compatible"]).default("cloudflare"),
    preset: z.enum(["openai", "openrouter", "groq", "custom"]).optional(),
    baseUrl: z.url().optional(),
    apiKeySecret: z.string().trim().min(1).optional(),
    models: z
      .array(z.string().trim().min(1).max(200))
      .min(1)
      .max(20)
      .default(["@cf/meta/llama-3.3-70b-instruct-fp8-fast"]),
    defaultModel: z.string().trim().min(1).max(200).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.provider === "compatible") {
      if (!value.preset) {
        ctx.addIssue({
          code: "custom",
          path: ["preset"],
          message: "preset is required when ai.provider is 'compatible'",
        });
      }
      if (value.preset === "custom" && !value.baseUrl) {
        ctx.addIssue({
          code: "custom",
          path: ["baseUrl"],
          message: "baseUrl is required when ai.preset is 'custom'",
        });
      }
      if (!value.apiKeySecret) {
        ctx.addIssue({
          code: "custom",
          path: ["apiKeySecret"],
          message: "apiKeySecret is required when ai.provider is 'compatible'",
        });
      }
    }
    if (value.defaultModel && !value.models.includes(value.defaultModel)) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultModel"],
        message: `defaultModel '${value.defaultModel}' must be listed in ai.models`,
      });
    }
  });

export const appsConfigSchema = z.object({
  email: z.boolean().default(true),
  calendar: z.boolean().default(true),
  booking: z.boolean().default(true),
  drive: z.boolean().default(true),
  contacts: z.boolean().default(true),
  calls: z.boolean().default(false),
});

export const backupsConfigSchema = z.object({
  enabled: z.boolean().default(true),
  schedule: z.enum(["daily", "weekly"]).default("daily"),
  retentionDays: z.number().int().min(1).max(365).default(30),
});

export const spamConfigSchema = z.object({
  enabled: z.boolean().default(true),
  level: z.enum(["low", "standard", "strict"]).default("standard"),
});

export const oidcConfigSchema = z.object({
  issuer: z.url(),
  clientId: z.string().trim().min(1),
  clientSecretRef: z.string().trim().min(1),
  label: z.string().trim().min(1).max(40).default("SSO"),
  requiredClaims: z.record(z.string(), z.string()).optional(),
  /** Keep true when employees use mailflare-macos (POST /api/auth/device requires password login). */
  passwordLogin: z.boolean().default(true),
});

export const securityConfigSchema = z.object({
  oidc: oidcConfigSchema.optional(),
});

export const deliverabilityConfigSchema = z.object({
  dmarcPolicy: z.enum(["none", "quarantine", "reject"]).default("quarantine"),
  dmarcReports: z.boolean().default(true),
  mtaSts: z.enum(["none", "testing", "enforce"]).default("testing"),
});

export const licenseConfigSchema = z.object({
  plan: z.enum(["pro", "team"]),
  secretKey: z.string().trim().min(1),
});

export const storageConfigSchema = z
  .object({
    provider: z.enum(["r2", "b2", "s3"]).default("r2"),
    bucket: z.string().trim().min(1).optional(),
    endpoint: z.string().trim().min(1).optional(),
    region: z.string().trim().min(1).optional(),
    secretPrefix: z.string().trim().min(1).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.provider === "b2" && (!value.bucket || !value.endpoint)) {
      ctx.addIssue({
        code: "custom",
        path: ["bucket"],
        message: "B2 storage requires both bucket and endpoint",
      });
    }
    if (value.provider === "s3" && (!value.bucket || !value.region)) {
      ctx.addIssue({
        code: "custom",
        path: ["bucket"],
        message: "S3 storage requires both bucket and region",
      });
    }
  });

export const orgDefaultsSchema = z.object({
  mailflare: mailflareSourceSchema.default({
    repo: "coworkinc/mailflare",
    ref: "v0.6.4",
  }),
  macos: macosAppSchema.default({
    repo: "hieunc229/mailflare-macos",
    version: "1.8",
  }),
  cloudflare: cloudflareDefaultsSchema,
  ai: aiConfigSchema.default({
    enabled: true,
    provider: "cloudflare",
    models: ["@cf/meta/llama-3.3-70b-instruct-fp8-fast"],
  }),
  apps: appsConfigSchema.default({
    email: true,
    calendar: true,
    booking: true,
    drive: true,
    contacts: true,
    calls: false,
  }),
  backups: backupsConfigSchema.default({
    enabled: true,
    schedule: "daily",
    retentionDays: 30,
  }),
  spam: spamConfigSchema.default({
    enabled: true,
    level: "standard",
  }),
  security: securityConfigSchema.default({}),
  deliverability: deliverabilityConfigSchema.default({
    dmarcPolicy: "quarantine",
    dmarcReports: true,
    mtaSts: "testing",
  }),
  storage: storageConfigSchema.default({ provider: "r2" }),
  license: licenseConfigSchema.optional(),
});

export type OrgDefaults = z.infer<typeof orgDefaultsSchema>;

export const employeeRoleSchema = z.enum(["user", "admin"]);

export const employeeSchema = z.object({
  id: slugSchema,
  name: z.string().trim().min(1).max(120),
  localPart: localPartSchema,
  personalEmail: z.email(),
  groups: z.array(slugSchema).default([]),
  defaultRole: employeeRoleSchema.default("user"),
  timeZone: z.string().trim().min(1).optional(),
  disabled: z.boolean().default(false),
});

export type Employee = z.infer<typeof employeeSchema>;

export const orgEmployeesSchema = z
  .object({
    employees: z.array(employeeSchema).default([]),
  })
  .superRefine((value, ctx) => {
    const seenIds = new Set<string>();
    const seenLocalParts = new Set<string>();
    for (const [index, emp] of value.employees.entries()) {
      if (seenIds.has(emp.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["employees", index, "id"],
          message: `Duplicate employee id '${emp.id}'`,
        });
      }
      seenIds.add(emp.id);

      if (seenLocalParts.has(emp.localPart)) {
        ctx.addIssue({
          code: "custom",
          path: ["employees", index, "localPart"],
          message: `Duplicate employee localPart '${emp.localPart}'`,
        });
      }
      seenLocalParts.add(emp.localPart);
    }
  });

export type OrgEmployees = z.infer<typeof orgEmployeesSchema>;

export const mailProviderSchema = z.enum(["cloudflare", "resend", "ses", "none"]);

export const mailProvidersConfigSchema = z.object({
  receiving: mailProviderSchema.default("cloudflare"),
  sending: mailProviderSchema.default("cloudflare"),
});

export const mailboxPermissionSchema = z.enum([
  "read_only",
  "send_on_behalf",
  "send_as",
  "full_access",
]);

export const sharedMailboxAiSchema = z.object({
  enabled: z.boolean().default(true),
  modelId: z.string().trim().min(1).max(200).optional(),
  autoDraftEnabled: z.boolean().default(false),
  reviewerEmployeeId: slugSchema.optional(),
  dailyLimit: z.number().int().min(1).max(100).default(25),
  instructions: z.string().max(4000).default(""),
});

export const autoReplySchema = z.object({
  enabled: z.boolean().default(false),
  subject: z.string().trim().max(200).optional(),
  body: z.string().max(4000).optional(),
});

export const mailboxTemplateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  subject: z.string().max(200).optional(),
  body: z.string().min(1).max(20_000),
});

export const inboxRuleSchema = z.object({
  name: z.string().trim().min(1).max(120),
  match: z.object({
    from: z.string().trim().min(1).optional(),
    to: z.string().trim().min(1).optional(),
    subject: z.string().trim().min(1).optional(),
  }),
  action: z.enum(["move", "mark_read", "star", "archive", "trash"]),
  folder: z.string().trim().min(1).optional(),
});

export const sharedMailboxSchema = z
  .object({
    localPart: localPartSchema,
    domain: hostnameSchema.optional(),
    displayName: z.string().trim().min(1).max(120),
    aliases: z.array(localPartSchema).default([]),
    members: z
      .array(
        z.object({
          employeeId: slugSchema,
          permission: mailboxPermissionSchema.default("send_as"),
        }),
      )
      .default([]),
    signature: z.string().max(4000).optional(),
    autoReply: autoReplySchema.optional(),
    folders: z.array(z.string().trim().min(1).max(80)).default([]),
    rules: z.array(inboxRuleSchema).default([]),
    templates: z.array(mailboxTemplateSchema).default([]),
    ai: sharedMailboxAiSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.ai?.autoDraftEnabled && value.autoReply?.enabled) {
      ctx.addIssue({
        code: "custom",
        path: ["ai", "autoDraftEnabled"],
        message: "Cannot enable both autoDraftEnabled and autoReply.enabled on the same mailbox",
      });
    }
  });

export const domainRoutingRuleSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    domain: hostnameSchema.optional(),
    match: z.object({
      type: z.enum(["all", "literal", "regex"]),
      field: z.enum(["to", "from", "subject"]).default("to"),
      value: z.string().trim().min(1).optional(),
    }),
    action: z.enum(["store", "forward", "reject"]),
    target: z.string().trim().min(1).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.match.type !== "all" && !value.match.value) {
      ctx.addIssue({
        code: "custom",
        path: ["match", "value"],
        message: "match.value is required unless match.type is 'all'",
      });
    }
    if (value.action === "forward" && !value.target) {
      ctx.addIssue({
        code: "custom",
        path: ["target"],
        message: "target is required when action is 'forward'",
      });
    }
  });

export const webhookSchema = z.object({
  url: z.url().refine((u) => u.startsWith("https://"), "Webhook URL must use https://"),
  events: z.array(z.string().trim().min(1)).min(1),
});

export const mcpKeySpecSchema = z.object({
  name: slugSchema,
  scope: z.enum(["admin", "shared"]),
  permissions: z.array(z.string().trim().min(1)).min(1),
  mailboxes: z.array(z.string().trim().min(1)).default([]),
});

export const memberOverrideSchema = z.object({
  role: employeeRoleSchema.optional(),
  aliases: z.array(localPartSchema).optional(),
  useAllDomains: z.boolean().optional(),
});

export const instanceMembersSchema = z.object({
  groups: z.array(slugSchema).default([]),
  employees: z.array(slugSchema).default([]),
  exclude: z.array(slugSchema).default([]),
  overrides: z.record(slugSchema, memberOverrideSchema).default({}),
});

export const brandingConfigSchema = z.object({
  appName: z.string().trim().min(1).max(60).optional(),
  iconPath: z.string().trim().min(1).optional(),
  outboundAttachmentMaxMb: z.number().int().min(1).max(100).optional(),
  driveStorageLimitGb: z.number().int().min(1).max(10_000).optional(),
});

export const instanceSpecSchema = z
  .object({
    slug: slugSchema,
    status: z.enum(["active", "archived"]).default("active"),
    canary: z.boolean().default(false),
    domains: z.array(hostnameSchema).min(1),
    appUrl: z
      .url()
      .refine((u) => u.startsWith("https://"), "appUrl must use https://")
      .optional(),
    cloudflare: cloudflareOverrideSchema.optional(),
    storage: storageConfigSchema.optional(),
    branding: brandingConfigSchema.optional(),
    apps: appsConfigSchema.partial().optional(),
    mailProviders: mailProvidersConfigSchema.optional(),
    ai: aiConfigSchema.optional(),
    backups: backupsConfigSchema.partial().optional(),
    spam: spamConfigSchema.partial().optional(),
    deliverability: deliverabilityConfigSchema.partial().optional(),
    security: securityConfigSchema.optional(),
    license: licenseConfigSchema.optional(),
    members: instanceMembersSchema.default({
      groups: [],
      employees: [],
      exclude: [],
      overrides: {},
    }),
    sharedMailboxes: z.array(sharedMailboxSchema).default([]),
    domainRoutingRules: z.array(domainRoutingRuleSchema).default([]),
    webhooks: z.array(webhookSchema).default([]),
    mcp: z.array(mcpKeySpecSchema).default([]),
  })
  .superRefine((value, ctx) => {
    const seenDomains = new Set<string>();
    for (const [index, domain] of value.domains.entries()) {
      if (seenDomains.has(domain)) {
        ctx.addIssue({
          code: "custom",
          path: ["domains", index],
          message: `Duplicate domain '${domain}' in instance '${value.slug}'`,
        });
      }
      seenDomains.add(domain);
    }
  });

export type InstanceSpec = z.infer<typeof instanceSpecSchema>;

export interface CloudflareResourceNames {
  workerName: string;
  customDomain: string;
  d1DatabaseName: string;
  r2BucketName: string;
  queues: {
    inbound: string;
    inboundDlq: string;
    outbound: string;
    agent: string;
  };
}

export interface ResolvedMember {
  employeeId: string;
  name: string;
  localPart: string;
  email: string;
  personalEmail: string;
  role: z.infer<typeof employeeRoleSchema>;
  disabled: boolean;
  timeZone?: string;
  aliases: Array<string>;
  useAllDomains: boolean;
}

export interface ResolvedSharedMailbox {
  address: string;
  localPart: string;
  domain: string;
  displayName: string;
  aliases: Array<string>;
  members: Array<{
    employeeId: string;
    email: string;
    permission: z.infer<typeof mailboxPermissionSchema>;
  }>;
  signature?: string;
  autoReply?: z.infer<typeof autoReplySchema>;
  folders: Array<string>;
  rules: Array<z.infer<typeof inboxRuleSchema>>;
  templates: Array<z.infer<typeof mailboxTemplateSchema>>;
  ai?: {
    enabled: boolean;
    modelId: string;
    autoDraftEnabled: boolean;
    reviewerEmployeeId?: string;
    dailyLimit: number;
    instructions: string;
  };
}

export interface InstanceDesiredState {
  slug: string;
  status: "active" | "archived";
  canary: boolean;
  primaryDomain: string;
  domains: Array<string>;
  appUrl: string;
  resources: CloudflareResourceNames;
  mailflare: z.infer<typeof mailflareSourceSchema>;
  macos: z.infer<typeof macosAppSchema>;
  cloudflare: z.infer<typeof cloudflareDefaultsSchema>;
  storage: z.infer<typeof storageConfigSchema>;
  branding: {
    appName: string;
    iconPath?: string;
    outboundAttachmentMaxMb?: number;
    driveStorageLimitGb?: number;
  };
  apps: z.infer<typeof appsConfigSchema>;
  mailProviders: z.infer<typeof mailProvidersConfigSchema>;
  ai: z.infer<typeof aiConfigSchema> & { defaultModel: string };
  backups: z.infer<typeof backupsConfigSchema>;
  spam: z.infer<typeof spamConfigSchema>;
  deliverability: z.infer<typeof deliverabilityConfigSchema>;
  security: z.infer<typeof securityConfigSchema>;
  license?: z.infer<typeof licenseConfigSchema>;
  members: Array<ResolvedMember>;
  sharedMailboxes: Array<ResolvedSharedMailbox>;
  domainRoutingRules: Array<z.infer<typeof domainRoutingRuleSchema> & { domain: string }>;
  webhooks: Array<z.infer<typeof webhookSchema>>;
  mcp: Array<z.infer<typeof mcpKeySpecSchema>>;
}

export interface ResolvedFleetConfig {
  defaults: OrgDefaults;
  employees: Array<Employee>;
  instances: Array<InstanceDesiredState>;
}
