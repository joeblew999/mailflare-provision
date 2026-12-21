#!/usr/bin/env bun
import { resolve } from "node:path";
import { LocalFsConfigRepo } from "@mailflare-provision/adapter-local-fs";
import { ConfigValidationError, loadAndResolveConfig } from "@mailflare-provision/core";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function parseFlagValue(args: ReadonlyArray<string>, flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) {
    return undefined;
  }
  const value = args[index + 1];
  return value && !value.startsWith("--") ? value : undefined;
}

export async function runCli(argv: ReadonlyArray<string>): Promise<CliResult> {
  const command = argv[0];
  const json = argv.includes("--json");

  if (!command || command === "--help" || command === "-h" || command === "help") {
    return {
      exitCode: 0,
      stdout: [
        "mailflare-provision — idempotent Mailflare provisioning CLI",
        "",
        "Usage:",
        "  mailflare-provision validate --config <dir> [--instance <slug>] [--json]",
        "",
        "Phase 1 commands implemented: validate",
        "Upcoming (Phases 2-4): doctor, tokens guide, plan, apply, deploy, verify, upgrade, rollback, destroy, mac",
      ].join("\n"),
      stderr: "",
    };
  }

  if (command !== "validate") {
    const msg = `Unknown command '${command}'. Run 'mailflare-provision --help' for available commands.`;
    return {
      exitCode: 1,
      stdout: json ? JSON.stringify({ ok: false, error: msg }, null, 2) : "",
      stderr: json ? "" : msg,
    };
  }

  const configDir = parseFlagValue(argv, "--config");
  if (!configDir) {
    const msg = "Missing required flag: --config <dir>";
    return {
      exitCode: 1,
      stdout: json ? JSON.stringify({ ok: false, error: msg }, null, 2) : "",
      stderr: json ? "" : msg,
    };
  }

  const instanceFilter = parseFlagValue(argv, "--instance");
  const repo = new LocalFsConfigRepo(resolve(configDir));

  try {
    const resolved = await loadAndResolveConfig(repo);
    const instances = instanceFilter
      ? resolved.instances.filter((item) => item.slug === instanceFilter)
      : resolved.instances;

    if (instanceFilter && instances.length === 0) {
      const msg = `No instance found with slug '${instanceFilter}'`;
      return {
        exitCode: 1,
        stdout: json ? JSON.stringify({ ok: false, error: msg }, null, 2) : "",
        stderr: json ? "" : msg,
      };
    }

    if (json) {
      return {
        exitCode: 0,
        stdout: JSON.stringify(
          {
            ok: true,
            mailflare: resolved.defaults.mailflare,
            macos: resolved.defaults.macos,
            employeeCount: resolved.employees.length,
            instances: instances.map((inst) => ({
              slug: inst.slug,
              status: inst.status,
              canary: inst.canary,
              appUrl: inst.appUrl,
              domains: inst.domains,
              accountId: inst.cloudflare.accountId,
              tokenMode: inst.cloudflare.tokenMode,
              workerName: inst.resources.workerName,
              aiProvider: inst.ai.provider,
              aiModels: inst.ai.models,
              memberCount: inst.members.length,
              sharedMailboxCount: inst.sharedMailboxes.length,
            })),
          },
          null,
          2,
        ),
        stderr: "",
      };
    }

    const lines = [
      `Valid config (${resolved.employees.length} employees, ${instances.length} instance(s))`,
      `Mailflare source: ${resolved.defaults.mailflare.repo}@${resolved.defaults.mailflare.ref}`,
      ...instances.map(
        (inst) =>
          `  - ${inst.slug} [${inst.status}${inst.canary ? ", canary" : ""}] -> ${inst.appUrl} (${inst.domains.join(", ")}) | ${inst.members.length} members, ${inst.sharedMailboxes.length} shared mailboxes | AI: ${inst.ai.provider}`,
      ),
    ];
    return { exitCode: 0, stdout: lines.join("\n"), stderr: "" };
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      if (json) {
        return {
          exitCode: 1,
          stdout: JSON.stringify({ ok: false, issues: error.issues }, null, 2),
          stderr: "",
        };
      }
      return { exitCode: 1, stdout: "", stderr: error.message };
    }
    const msg = error instanceof Error ? error.message : String(error);
    return {
      exitCode: 1,
      stdout: json ? JSON.stringify({ ok: false, error: msg }, null, 2) : "",
      stderr: json ? "" : msg,
    };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const result = await runCli(process.argv.slice(2));
  if (result.stdout) {
    console.log(result.stdout);
  }
  if (result.stderr) {
    console.error(result.stderr);
  }
  process.exit(result.exitCode);
}
