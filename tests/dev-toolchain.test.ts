import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { describe, it } from "node:test";
import {
  expandLocalCompositeSteps,
  parseWorkflowYaml,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");

const readText = (...segments: string[]): string =>
  readFileSync(join(REPO_ROOT, ...segments), "utf8");

const readJson = <T>(...segments: string[]): T =>
  JSON.parse(readText(...segments)) as T;

describe("Issue #206 dev toolchain regression (pnpm + Biome + CI)", () => {
  it("pins pnpm@10.11.0 and defines lint/typecheck/test scripts in package.json", () => {
    const pkg = readJson<{
      packageManager?: string;
      scripts?: Record<string, string>;
      devDependencies?: Record<string, string>;
    }>("package.json");

    assert.equal(pkg.packageManager, "pnpm@10.11.0");
    assert.deepEqual(
      {
        lint: pkg.scripts?.lint,
        "lint:unsafe": pkg.scripts?.["lint:unsafe"],
        "lint:check": pkg.scripts?.["lint:check"],
        typecheck: pkg.scripts?.typecheck,
        test: pkg.scripts?.test,
      },
      {
        lint: "biome check --write . && biome format --write .",
        "lint:unsafe":
          "biome check --write --unsafe . && biome format --write .",
        "lint:check": "biome check .",
        typecheck: "tsc --noEmit",
        test: "node --import tsx --test tests/*.test.ts",
      },
    );
    assert.ok(
      typeof pkg.devDependencies?.["@biomejs/biome"] === "string",
      "devDependencies must include @biomejs/biome",
    );
  });

  it("uses pnpm-lock.yaml and has no package-lock.json", () => {
    assert.equal(existsSync(join(REPO_ROOT, "pnpm-lock.yaml")), true);
    assert.equal(existsSync(join(REPO_ROOT, "package-lock.json")), false);
  });

  it("configures biome.json for decorators, 2-space indent, VCS ignore and organizeImports", () => {
    const biome = readJson<{
      javascript?: { parser?: { unsafeParameterDecoratorsEnabled?: boolean } };
      formatter?: { indentStyle?: string; indentWidth?: number };
      vcs?: { useIgnoreFile?: boolean };
      assist?: { actions?: { source?: { organizeImports?: string } } };
    }>("biome.json");

    assert.equal(
      biome.javascript?.parser?.unsafeParameterDecoratorsEnabled,
      true,
    );
    assert.equal(biome.formatter?.indentStyle, "space");
    assert.equal(biome.formatter?.indentWidth, 2);
    assert.equal(biome.vcs?.useIgnoreFile, true);
    assert.equal(biome.assist?.actions?.source?.organizeImports, "on");
  });

  it("splits CI into lint.yml, typecheck.yml and test.yml with frozen install", () => {
    const workflowsDir = join(REPO_ROOT, ".github", "workflows");
    assert.equal(
      existsSync(join(workflowsDir, "ci.yml")),
      false,
      "legacy ci.yml must be removed",
    );

    const expectedWorkflows = [
      {
        file: "lint.yml",
        workflowName: 'name: "Lint"',
        jobHeader: "  lint:",
        command: "pnpm lint:check",
      },
      {
        file: "typecheck.yml",
        workflowName: 'name: "Typecheck"',
        jobHeader: "  typecheck:",
        command: "pnpm typecheck",
      },
      {
        file: "test.yml",
        workflowName: 'name: "Unit Tests"',
        jobHeader: "  test:",
        command: "pnpm test",
      },
    ] as const;

    for (const {
      file,
      workflowName,
      jobHeader,
      command,
    } of expectedWorkflows) {
      const wfPath = join(workflowsDir, file);
      assert.equal(existsSync(wfPath), true, `${file} must exist`);
      const content = readFileSync(wfPath, "utf8");
      assert.ok(
        content.includes(workflowName),
        `${file} must declare ${workflowName}`,
      );
      assert.ok(
        content.includes(jobHeader),
        `${file} must define job${jobHeader.trimEnd()}`,
      );
      assert.ok(
        content.includes("pnpm install --frozen-lockfile"),
        `${file} must run frozen-lockfile install`,
      );
      assert.ok(content.includes(command), `${file} must contain "${command}"`);
    }
  });

  it("uses pnpm commands and runs lint:check in .github/toheros.config.json", () => {
    const config = readJson<{
      packageManager?: string;
      commands?: Record<string, string>;
    }>(".github", "toheros.config.json");

    assert.match(String(config.packageManager), /^pnpm(@|$)/);
    assert.match(String(config.commands?.install), /^pnpm install\b/);
    assert.match(String(config.commands?.typecheck), /^pnpm\b.*typecheck/);
    assert.match(String(config.commands?.test), /^pnpm\b.*test/);
    assert.equal(config.commands?.lint, "pnpm lint:check");
  });

  it("references pnpm-lock.yaml in engine dependency install of all 10 reusable-*.yml", () => {
    const workflowsDir = join(REPO_ROOT, ".github", "workflows");
    const reusableFiles = readdirSync(workflowsDir)
      .filter((f) => f.startsWith("reusable-") && f.endsWith(".yml"))
      .sort();
    assert.equal(reusableFiles.length, 10);

    for (const file of reusableFiles) {
      const content = readFileSync(join(workflowsDir, file), "utf8");
      assert.match(
        content,
        /uses:\s+\.\/\.toheros\/\.github\/actions\/(?:prepare-trusted-stage|prepare-isolated-stage)\b/,
        `${file} must delegate dependency setup to a stage-preparation composite action`,
      );
      const doc = parseWorkflowYaml(content);
      const expandedSerialized = JSON.stringify(
        Object.values(doc.jobs ?? {}).map((job) =>
          expandLocalCompositeSteps(job, REPO_ROOT),
        ),
      );
      assert.match(
        expandedSerialized,
        /Install AI Loop Engine Dependencies/,
        `${file} must install engine dependencies`,
      );
      assert.ok(
        expandedSerialized.includes("pnpm-lock.yaml"),
        `${file} must reference pnpm-lock.yaml`,
      );
    }
  });

  it("documents pnpm typecheck and pnpm test in CLAUDE.md", () => {
    const claudeMd = readText("CLAUDE.md");
    assert.ok(claudeMd.includes("pnpm typecheck"));
    assert.ok(claudeMd.includes("pnpm test"));
  });

  it("documents pnpm lint and pnpm lint:check as required quality gates in CLAUDE.md (Issue #227)", () => {
    const claudeMd = readText("CLAUDE.md");
    const section = claudeMd.slice(
      claudeMd.indexOf("## 1. 必須品質ゲートコマンド"),
      claudeMd.indexOf("## 2."),
    );
    assert.ok(section.length > 0, "CLAUDE.md must have section 1");
    assert.match(section, /^pnpm lint\s+#/m);
    assert.match(section, /^pnpm lint:check\s+#/m);
    assert.ok(
      !claudeMd.includes("Lint は実行しません"),
      "CLAUDE.md must not state that lint is skipped",
    );
  });

  it("documents repository-specific prohibition on directly editing README.en.md and English Markdown in CLAUDE.md (Issue #1035)", () => {
    const claudeMd = readText("CLAUDE.md");
    assert.match(claudeMd, /README\.en\.md/);
    assert.match(claudeMd, /translate-readme\.yml/);
    assert.match(claudeMd, /英語 Markdown/);
    assert.match(claudeMd, /README\.md` のみ/);
  });

  it("declares esbuild in devDependencies (not dependencies) and defines bundle:engine script (#1003)", () => {
    const pkg = readJson<{
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    }>("package.json");

    assert.equal(
      pkg.scripts?.["bundle:engine"],
      "node scripts/bundle-engine.mjs",
    );
    assert.ok(
      typeof pkg.devDependencies?.esbuild === "string",
      "devDependencies must explicitly include esbuild",
    );
    assert.equal(
      pkg.dependencies?.esbuild,
      undefined,
      "esbuild must not be added to runtime dependencies (--prod)",
    );
  });

  it("skips corepack/pnpm install and runs bundled resolve-cache via node when dist/bundled exists, falling back to pnpm install + tsx otherwise (#1005)", () => {
    const actionNames = [
      "prepare-trusted-stage",
      "prepare-isolated-stage",
    ] as const;
    let installRun = "";
    let cacheRun = "";
    for (const actionName of actionNames) {
      const actionDoc = parseWorkflowYaml(
        readText(".github", "actions", actionName, "action.yml"),
      ) as {
        runs?: { steps?: Array<{ name?: string; id?: string; run?: string }> };
      };
      const steps = actionDoc.runs?.steps ?? [];
      const ir = steps.find(
        (s) => s.name === "Install AI Loop Engine Dependencies",
      )?.run;
      const cr = steps.find((s) => s.id === "cache-config")?.run;
      assert.ok(ir && cr, actionName);
      assert.ok(
        ir.indexOf("dist/bundled/stages/resolve-cache.mjs") <
          ir.indexOf("pnpm-lock.yaml"),
        actionName,
      );
      assert.match(ir, /install --frozen-lockfile --prod/, actionName);
      assert.ok(
        cr.indexOf("dist/bundled/stages/resolve-cache.mjs") <
          cr.indexOf("src/stages/resolve-cache.ts"),
        actionName,
      );
      if (!installRun) {
        installRun = ir;
        cacheRun = cr;
      }
    }

    const sandbox = mkdtempSync(join(tmpdir(), "prepare-stage-test-"));
    try {
      const runnerTemp = join(sandbox, "runner-temp");
      const engineDir = join(runnerTemp, "toheros-engine");
      const fakeBin = join(sandbox, "fake-bin");
      const logFile = join(sandbox, "calls.log");
      mkdirSync(join(engineDir, "dist", "bundled", "stages"), {
        recursive: true,
      });
      mkdirSync(join(engineDir, "src", "stages"), { recursive: true });
      mkdirSync(join(engineDir, "node_modules", ".bin"), { recursive: true });
      mkdirSync(fakeBin, { recursive: true });
      writeFileSync(
        join(engineDir, "pnpm-lock.yaml"),
        "lockfileVersion: '9.0'\n",
      );
      writeFileSync(
        join(engineDir, "dist", "bundled", "stages", "resolve-cache.mjs"),
        `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(logFile)}, "bundled-resolve-cache\\n");`,
      );
      writeFileSync(join(engineDir, "src", "stages", "resolve-cache.ts"), "");

      for (const tool of ["npm", "corepack", "pnpm"]) {
        const p = join(fakeBin, tool);
        writeFileSync(
          p,
          `#!/usr/bin/env bash\necho "${tool}:$*" >> ${JSON.stringify(logFile)}\n`,
        );
        chmodSync(p, 0o755);
      }
      const tsxShim = join(engineDir, "node_modules", ".bin", "tsx");
      writeFileSync(
        tsxShim,
        `#!/usr/bin/env bash\necho "tsx:$1" >> ${JSON.stringify(logFile)}\n`,
      );
      chmodSync(tsxShim, 0o755);

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        RUNNER_TEMP: runnerTemp,
        PATH: `${fakeBin}${delimiter}${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`,
      };

      writeFileSync(logFile, "");
      execFileSync("bash", ["-euo", "pipefail", "-c", installRun], { env });
      execFileSync("bash", ["-euo", "pipefail", "-c", cacheRun], { env });
      assert.equal(readFileSync(logFile, "utf8"), "bundled-resolve-cache\n");

      rmSync(join(engineDir, "dist"), { recursive: true, force: true });
      writeFileSync(logFile, "");
      execFileSync("bash", ["-euo", "pipefail", "-c", installRun], { env });
      execFileSync("bash", ["-euo", "pipefail", "-c", cacheRun], { env });
      const fallbackLog = readFileSync(logFile, "utf8");
      assert.match(fallbackLog, /^npm:install -g corepack@latest$/m);
      assert.match(fallbackLog, /^pnpm:.*install --frozen-lockfile --prod$/m);
      assert.match(fallbackLog, /^tsx:.*src\/stages\/resolve-cache\.ts$/m);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it("bundles engine cleanly under pnpm install --prod and keeps the remaining 5 reusable workflows on the traditional checkout path (#1006)", () => {
    for (const file of [
      "reusable-issue-write-spec.yml",
      "reusable-issue-decompose-project.yml",
      "reusable-issue-decompose-group.yml",
      "reusable-release-deploy.yml",
      "reusable-board-sync.yml",
      "reusable-pr-auto-merge.yml",
    ] as const) {
      const content = readText(".github", "workflows", file);
      assert.doesNotMatch(content, /bundle-engine\.mjs/, file);
      assert.match(
        content,
        /uses:\s+\.\/\.toheros\/\.github\/actions\/prepare-trusted-stage\b/,
        file,
      );
    }

    const prodDir = mkdtempSync(join(tmpdir(), "toheros-prod-bundle-"));
    try {
      for (const entry of [
        "package.json",
        "pnpm-lock.yaml",
        "tsconfig.json",
        "core",
        "src",
        "scripts",
      ]) {
        cpSync(join(REPO_ROOT, entry), join(prodDir, entry), {
          recursive: true,
        });
      }
      execFileSync("pnpm", ["install", "--frozen-lockfile", "--prod"], {
        cwd: prodDir,
        stdio: "pipe",
      });
      assert.equal(existsSync(join(prodDir, "node_modules", "esbuild")), false);
      execFileSync(process.execPath, ["scripts/bundle-engine.mjs"], {
        cwd: prodDir,
        stdio: "pipe",
      });
      assert.equal(
        existsSync(
          join(prodDir, "dist", "bundled", "stages", "resolve-cache.mjs"),
        ),
        true,
      );
    } finally {
      rmSync(prodDir, { recursive: true, force: true });
    }
  });
});
