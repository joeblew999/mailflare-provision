import { spawn } from "node:child_process";
import { secretKeyName } from "@mailflare-provision/core/ports";
import type { SecretMeta, SecretRef, SecretStore } from "@mailflare-provision/core/ports";

export interface FnoxCommandInput {
  args: ReadonlyArray<string>;
  stdin?: string;
  cwd?: string;
  env?: Record<string, string>;
}

export interface FnoxCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type FnoxCommandRunner = (input: FnoxCommandInput) => Promise<FnoxCommandResult>;

export interface FnoxSecretStoreOptions {
  /** Path to the workspace's `fnox.toml` (defaults to searching from `cwd`). */
  configPath?: string;
  cwd?: string;
  /** Provider name in `fnox.toml` for shared secrets (default: `"shared"`). */
  sharedProvider?: string;
  /** Provider name in `fnox.toml` for per-instance secrets (default: `"project"`). */
  projectProvider?: string;
  /** Optional fnox profile name (`-P`). */
  profile?: string;
  /** Custom binary name or path (default: `"fnox"`). */
  binary?: string;
  /** Injectable runner for unit testing. */
  runner?: FnoxCommandRunner;
}

export class FnoxSecretStoreError extends Error {
  readonly exitCode: number;
  readonly stderr: string;

  constructor(message: string, exitCode: number, stderr: string) {
    super(message);
    this.name = "FnoxSecretStoreError";
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}

export function createProcessFnoxRunner(binary = "fnox"): FnoxCommandRunner {
  return (input) =>
    new Promise((resolve, reject) => {
      const child = spawn(binary, [...input.args], {
        cwd: input.cwd,
        env: {
          ...process.env,
          FNOX_NON_INTERACTIVE: "1",
          ...input.env,
        },
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
      });
      child.on("error", reject);
      child.on("close", (code) => {
        resolve({
          exitCode: code ?? 1,
          stdout,
          stderr,
        });
      });

      if (input.stdin !== undefined) {
        child.stdin.write(input.stdin);
      }
      child.stdin.end();
    });
}

function isNotFoundStderr(stderr: string): boolean {
  return /not found|no secret|does not exist|missing/i.test(stderr);
}

/**
 * Universal CLI SecretStore backed by `fnox` (`FNOX_NON_INTERACTIVE=1`).
 *
 * Works with NodeWarden (`type = "bitwarden", profile = "NodeWarden"`) for our team,
 * and with any other `fnox` provider (`age`, `keychain`, `1password`, `bitwarden`,
 * `aws-sm`, `gcp-sm`) for external CLI users.
 */
export class FnoxSecretStore implements SecretStore {
  readonly #runner: FnoxCommandRunner;
  readonly #configPath?: string;
  readonly #cwd?: string;
  readonly #sharedProvider: string;
  readonly #projectProvider: string;
  readonly #profile?: string;

  constructor(options: FnoxSecretStoreOptions = {}) {
    this.#runner = options.runner ?? createProcessFnoxRunner(options.binary);
    this.#configPath = options.configPath;
    this.#cwd = options.cwd;
    this.#sharedProvider = options.sharedProvider ?? "shared";
    this.#projectProvider = options.projectProvider ?? "project";
    this.#profile = options.profile;
  }

  #globalArgs(): Array<string> {
    const args = ["--non-interactive", "--no-color"];
    if (this.#configPath) {
      args.push("--config", this.#configPath);
    }
    if (this.#profile) {
      args.push("--profile", this.#profile);
    }
    return args;
  }

  #providerFor(ref: SecretRef): string {
    return ref.scope.kind === "shared" ? this.#sharedProvider : this.#projectProvider;
  }

  async get(ref: SecretRef): Promise<string | null> {
    const key = secretKeyName(ref);
    const result = await this.#runner({
      args: [...this.#globalArgs(), "get", key],
      cwd: this.#cwd,
    });
    if (result.exitCode === 0) {
      return result.stdout.replace(/\r?\n$/, "");
    }
    if (isNotFoundStderr(result.stderr)) {
      return null;
    }
    throw new FnoxSecretStoreError(
      `fnox get '${key}' failed (exit ${result.exitCode}): ${result.stderr.trim()}`,
      result.exitCode,
      result.stderr,
    );
  }

  async set(ref: SecretRef, value: string, meta?: SecretMeta): Promise<void> {
    const key = secretKeyName(ref);
    const provider = this.#providerFor(ref);
    const args = [...this.#globalArgs(), "set", key, "--provider", provider];
    if (meta?.description) {
      args.push("--description", meta.description);
    }
    // Pass secret on stdin so it never appears in process arguments or shell history.
    const result = await this.#runner({
      args,
      stdin: value,
      cwd: this.#cwd,
    });
    if (result.exitCode !== 0) {
      throw new FnoxSecretStoreError(
        `fnox set '${key}' failed (exit ${result.exitCode}): ${result.stderr.trim()}`,
        result.exitCode,
        result.stderr,
      );
    }
  }

  async delete(ref: SecretRef): Promise<void> {
    const key = secretKeyName(ref);
    const result = await this.#runner({
      args: [...this.#globalArgs(), "remove", key],
      cwd: this.#cwd,
    });
    if (result.exitCode !== 0 && !isNotFoundStderr(result.stderr)) {
      throw new FnoxSecretStoreError(
        `fnox remove '${key}' failed (exit ${result.exitCode}): ${result.stderr.trim()}`,
        result.exitCode,
        result.stderr,
      );
    }
  }

  async has(ref: SecretRef): Promise<boolean> {
    return (await this.get(ref)) !== null;
  }
}
