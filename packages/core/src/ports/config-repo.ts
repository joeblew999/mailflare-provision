export interface ConfigFileChange {
  path: string;
  /** File content to write, or `null` to delete the file. */
  content: string | null;
}

export interface ConfigCommitOptions {
  message: string;
  expectedParentSha?: string;
}

export interface ConfigCommitResult {
  sha: string;
  changedPaths: Array<string>;
}

export class ConfigConflictError extends Error {
  readonly expectedSha: string;
  readonly actualSha: string;

  constructor(expectedSha: string, actualSha: string) {
    super(`Config repo conflict: expected HEAD ${expectedSha}, found ${actualSha}`);
    this.name = "ConfigConflictError";
    this.expectedSha = expectedSha;
    this.actualSha = actualSha;
  }
}

export interface ConfigRepo {
  readFile(path: string): Promise<string | null>;
  listFiles(prefix?: string): Promise<Array<string>>;
  getHeadSha(): Promise<string | null>;
  writeFiles(
    changes: ReadonlyArray<ConfigFileChange>,
    options: ConfigCommitOptions,
  ): Promise<ConfigCommitResult>;
}

function normalizePath(path: string): string {
  return path.replace(/^\/+/, "").replaceAll(/\/+/g, "/");
}

export class InMemoryConfigRepo implements ConfigRepo {
  readonly #files = new Map<string, string>();
  #revision = 1;

  constructor(initial?: Record<string, string>) {
    if (initial) {
      for (const [path, content] of Object.entries(initial)) {
        this.#files.set(normalizePath(path), content);
      }
    }
  }

  readFile(path: string): Promise<string | null> {
    return Promise.resolve(this.#files.get(normalizePath(path)) ?? null);
  }

  listFiles(prefix?: string): Promise<Array<string>> {
    const normalizedPrefix = prefix ? normalizePath(prefix) : "";
    const results: Array<string> = [];
    for (const key of this.#files.keys()) {
      if (!normalizedPrefix || key.startsWith(normalizedPrefix)) {
        results.push(key);
      }
    }
    return Promise.resolve(results.sort());
  }

  getHeadSha(): Promise<string | null> {
    return Promise.resolve(`mem-${this.#revision}`);
  }

  writeFiles(
    changes: ReadonlyArray<ConfigFileChange>,
    options: ConfigCommitOptions,
  ): Promise<ConfigCommitResult> {
    const currentSha = `mem-${this.#revision}`;
    if (options.expectedParentSha && options.expectedParentSha !== currentSha) {
      return Promise.reject(new ConfigConflictError(options.expectedParentSha, currentSha));
    }

    const changedPaths: Array<string> = [];
    for (const change of changes) {
      const key = normalizePath(change.path);
      if (change.content === null) {
        this.#files.delete(key);
      } else {
        this.#files.set(key, change.content);
      }
      changedPaths.push(key);
    }
    this.#revision += 1;
    return Promise.resolve({
      sha: `mem-${this.#revision}`,
      changedPaths,
    });
  }
}
