import cloudflare from "@cloudflare/oxlint-config/vite-plus";
import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    include: [
      "packages/core/test/**/*.test.ts",
      "packages/adapters/*/test/**/*.test.ts",
      "apps/*/test/**/*.test.ts",
    ],
    environment: "node",
  },
  fmt: {
    ignorePatterns: ["plans/**"],
  },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [...cloudflare.ignorePatterns, "plans/**", "examples/**"],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      "no-console": ["error", { allow: ["error", "warn"] }],
      "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],
      "no-unused-vars": [
        "error",
        {
          ignoreRestSiblings: true,
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
    overrides: [
      {
        files: ["apps/cli/src/**/*.ts"],
        rules: {
          "no-console": "off",
        },
      },
      {
        files: ["packages/core/src/**/*.ts"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["node:*", "fs", "path", "child_process", "os", "crypto", "url"],
                  message: "packages/core must remain Worker-safe (Web Standards only).",
                },
              ],
            },
          ],
        },
      },
    ],
  },
});
