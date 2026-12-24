import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  CLAUDE_CLI_NPM_PACKAGE,
  CLAUDE_CLI_PREFIX_ENV,
  ensureClaudeCliInstalled,
  formatGitHubActionsOutputs,
  formatIsoWeekBucket,
  planClaudeCliInstall,
  resolvePackageManagerCache,
  resolvePackageManagerStorePaths,
} from "./helpers/di-policy-adapters.ts";

const existsOnly =
  (...files: string[]) =>
  (path: string) =>
    files.includes(path);

describe("resolvePackageManagerCache", () => {
  it("enables pnpm cache when pnpm-lock.yaml exists", () => {
    assert.deepEqual(resolvePackageManagerCache(existsOnly("pnpm-lock.yaml")), {
      cache: "pnpm",
      cacheDependencyPath: "pnpm-lock.yaml",
    });
  });

  it("enables npm cache when package-lock.json exists", () => {
    assert.deepEqual(
      resolvePackageManagerCache(existsOnly("package-lock.json"), "npm"),
      {
        cache: "npm",
        cacheDependencyPath: "package-lock.json",
      },
    );
  });

  it("prefers the lockfile matching the configured packageManager", () => {
    const exists = existsOnly("pnpm-lock.yaml", "package-lock.json");
    assert.equal(resolvePackageManagerCache(exists, "npm@10.9.0").cache, "npm");
    assert.equal(
      resolvePackageManagerCache(exists, "pnpm@10.11.0").cache,
      "pnpm",
    );
    assert.equal(resolvePackageManagerCache(exists).cache, "pnpm");
  });

  it("disables cache without error when no lockfile exists", () => {
    assert.deepEqual(resolvePackageManagerCache(existsOnly(), "pnpm"), {
      cache: "",
      cacheDependencyPath: "",
    });
  });
});

describe("planClaudeCliInstall", () => {
  const pkg = CLAUDE_CLI_NPM_PACKAGE;

  it("skips when claude is already on PATH", () => {
    assert.deepEqual(
      planClaudeCliInstall({
        claudeOnPath: true,
        prefix: "/c",
        cachedBinaryExists: true,
        packageName: pkg,
      }),
      { action: "skip" },
    );
  });

  it("falls back to the legacy global install when no prefix is configured", () => {
    assert.deepEqual(
      planClaudeCliInstall({
        claudeOnPath: false,
        prefix: " ",
        cachedBinaryExists: false,
        packageName: pkg,
      }),
      { action: "install", command: `npm install -g ${pkg}` },
    );
  });

  it("uses the cached binary on cache hit", () => {
    assert.deepEqual(
      planClaudeCliInstall({
        claudeOnPath: false,
        prefix: "/tmp/cli/",
        cachedBinaryExists: true,
        packageName: pkg,
      }),
      { action: "use-cache", binDir: "/tmp/cli/bin" },
    );
  });

  it("installs into the prefix on cache miss", () => {
    assert.deepEqual(
      planClaudeCliInstall({
        claudeOnPath: false,
        prefix: "/tmp/cli",
        cachedBinaryExists: false,
        packageName: pkg,
      }),
      {
        action: "install",
        command: `npm install -g --prefix "/tmp/cli" ${pkg}`,
        binDir: "/tmp/cli/bin",
      },
    );
  });
});

describe("ensureClaudeCliInstalled", () => {
  it("does not reinstall on cache hit and prepends the cached bin dir to PATH", () => {
    const executed: string[] = [];
    const env: NodeJS.ProcessEnv = {
      [CLAUDE_CLI_PREFIX_ENV]: "/cache/claude",
      PATH: "/usr/bin",
    };
    ensureClaudeCliInstalled({
      env,
      isOnPath: () => false,
      fileExists: (p) => p === "/cache/claude/bin/claude",
      runCommand: (c) => executed.push(c),
    });
    assert.deepEqual(executed, []);
    assert.equal(env.PATH, "/cache/claude/bin:/usr/bin");
  });

  it("installs into the prefix on cache miss", () => {
    const executed: string[] = [];
    const env: NodeJS.ProcessEnv = {
      [CLAUDE_CLI_PREFIX_ENV]: "/cache/claude",
      PATH: "/usr/bin",
    };
    ensureClaudeCliInstalled({
      env,
      isOnPath: () => false,
      fileExists: () => false,
      runCommand: (c) => executed.push(c),
    });
    assert.deepEqual(executed, [
      `npm install -g --prefix "/cache/claude" ${CLAUDE_CLI_NPM_PACKAGE}`,
    ]);
    assert.equal(env.PATH, "/cache/claude/bin:/usr/bin");
  });

  it("keeps the legacy behavior when no prefix is configured", () => {
    const executed: string[] = [];
    const env: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
    ensureClaudeCliInstalled({
      env,
      isOnPath: () => false,
      fileExists: () => false,
      runCommand: (c) => executed.push(c),
    });
    assert.deepEqual(executed, [`npm install -g ${CLAUDE_CLI_NPM_PACKAGE}`]);
    assert.equal(env.PATH, "/usr/bin");
  });
});

describe("resolve-cache workflow helpers & stage", () => {
  it("resolves store paths for npm, pnpm (Linux/macOS + PNPM_HOME), and yarn", () => {
    assert.deepEqual(
      resolvePackageManagerStorePaths("npm", {
        homeDir: "/h",
        npmCacheDir: "/c/npm",
      }),
      ["/c/npm"],
    );
    assert.deepEqual(
      resolvePackageManagerStorePaths("pnpm", {
        homeDir: "/h",
        platform: "linux",
        pnpmHome: "/p",
      }),
      ["/p/store", "/h/.local/share/pnpm/store", "/h/.cache/node/corepack"],
    );
    assert.deepEqual(
      resolvePackageManagerStorePaths("pnpm", {
        homeDir: "/h",
        platform: "darwin",
      }),
      ["/h/Library/pnpm/store", "/h/.cache/node/corepack"],
    );
    assert.equal(
      resolvePackageManagerStorePaths("yarn", { homeDir: "/h" }).length,
      3,
    );
  });

  it("formats ISO week buckets and single/multiline GitHub Actions outputs", () => {
    assert.match(
      formatIsoWeekBucket(new Date("2026-12-06T00:00:00Z")),
      /^2026-W\d{2}$/,
    );
    const out = formatGitHubActionsOutputs({ a: "1", b: "x\ny" });
    assert.match(out, /a=1\nb<<__TOHEROS_EOF__\nx\ny\n__TOHEROS_EOF__\n/);
  });

  it("resolve-cache.ts enables cache with lockfile and skips cleanly without lockfile", () => {
    const script = resolve("src/stages/resolve-cache.ts");
    const tmp = mkdtempSync(join(tmpdir(), "toheros-cache-test-"));
    try {
      const tsxBin = resolve("node_modules/.bin/tsx");
      const outNoLock = join(tmp, "out1.txt");
      execFileSync(tsxBin, [script], {
        cwd: tmp,
        env: { ...process.env, GITHUB_OUTPUT: outNoLock },
      });
      const text1 = readFileSync(outNoLock, "utf8");
      assert.match(text1, /claude-enabled=true/);
      assert.match(text1, /pm-enabled=false/);

      writeFileSync(join(tmp, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
      const outWithLock = join(tmp, "out2.txt");
      execFileSync(tsxBin, [script], {
        cwd: tmp,
        env: { ...process.env, GITHUB_OUTPUT: outWithLock },
      });
      const text2 = readFileSync(outWithLock, "utf8");
      assert.match(text2, /pm-enabled=true/);
      assert.match(text2, /pm-key=toheros-pm-\w+-pnpm-[0-9a-f]{64}/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
