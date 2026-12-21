export type SecretScope = { kind: "shared" } | { kind: "instance"; slug: string };

export interface SecretRef {
  scope: SecretScope;
  name: string;
}

export interface SecretMeta {
  description?: string;
}

export interface SecretStore {
  get(ref: SecretRef): Promise<string | null>;
  set(ref: SecretRef, value: string, meta?: SecretMeta): Promise<void>;
  delete(ref: SecretRef): Promise<void>;
  has(ref: SecretRef): Promise<boolean>;
}

/**
 * Deterministic secret key name matching NodeWarden / fnox conventions:
 * - Shared secrets: `<NAME>` (e.g. `CLOUDFLARE_API_TOKEN`)
 * - Per-instance secrets: `<slug>__<NAME>` (e.g. `acme-app__CF_TOKEN`)
 */
export function secretKeyName(ref: SecretRef): string {
  if (ref.scope.kind === "shared") {
    return ref.name;
  }
  return `${ref.scope.slug}__${ref.name}`;
}

export class InMemorySecretStore implements SecretStore {
  readonly #values = new Map<string, string>();

  constructor(initial?: Record<string, string>) {
    if (initial) {
      for (const [key, value] of Object.entries(initial)) {
        this.#values.set(key, value);
      }
    }
  }

  get(ref: SecretRef): Promise<string | null> {
    return Promise.resolve(this.#values.get(secretKeyName(ref)) ?? null);
  }

  set(ref: SecretRef, value: string, _meta?: SecretMeta): Promise<void> {
    this.#values.set(secretKeyName(ref), value);
    return Promise.resolve();
  }

  delete(ref: SecretRef): Promise<void> {
    this.#values.delete(secretKeyName(ref));
    return Promise.resolve();
  }

  has(ref: SecretRef): Promise<boolean> {
    return Promise.resolve(this.#values.has(secretKeyName(ref)));
  }

  keys(): Array<string> {
    return [...this.#values.keys()].sort();
  }
}
