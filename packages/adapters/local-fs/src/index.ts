import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type {
  ConfigCommitOptions,
  ConfigCommitResult,
  ConfigFileChange,
  ConfigRepo,
} from "@mailflare-provision/core/ports";

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

function assertInsideRoot(rootDir: string, relPath: string): string {
  const cleanRel = relPath.replace(/^\/+/, "");
  const fullPath = resolve(rootDir, cleanRel);
  const rel = relative(rootDir, fullPath);
  if (rel.startsWith("..") || rel === "") {
    throw new Error(`Path '${relPath}' escapes config root '${rootDir}'`);
  }
  return fullPath;
}

async function walkFiles(dir: string, rootDir: string, out: Array<string>): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return;
    }
    throw error;
  }

  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === "node_modules") {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(full, rootDir, out);
    } else if (entry.isFile()) {
      out.push(toPosix(relative(rootDir, full)));
    }
  }
}

export class LocalFsConfigRepo implements ConfigRepo {
  readonly #rootDir: string;

  constructor(rootDir: string) {
    this.#rootDir = resolve(rootDir);
  }

  async readFile(path: string): Promise<string | null> {
    const fullPath = assertInsideRoot(this.#rootDir, path);
    try {
      return await readFile(fullPath, "utf8");
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  async listFiles(prefix?: string): Promise<Array<string>> {
    const cleanPrefix = prefix ? prefix.replace(/^\/+/, "") : "";
    const results: Array<string> = [];
    await walkFiles(this.#rootDir, this.#rootDir, results);
    return results.filter((file) => !cleanPrefix || file.startsWith(cleanPrefix)).sort();
  }

  getHeadSha(): Promise<string | null> {
    return Promise.resolve(null);
  }

  async writeFiles(
    changes: ReadonlyArray<ConfigFileChange>,
    _options: ConfigCommitOptions,
  ): Promise<ConfigCommitResult> {
    const changedPaths: Array<string> = [];
    for (const change of changes) {
      const fullPath = assertInsideRoot(this.#rootDir, change.path);
      if (change.content === null) {
        await rm(fullPath, { force: true });
      } else {
        await mkdir(dirname(fullPath), { recursive: true });
        await writeFile(fullPath, change.content, "utf8");
      }
      changedPaths.push(change.path.replace(/^\/+/, ""));
    }
    return { sha: "local-fs", changedPaths };
  }
}
