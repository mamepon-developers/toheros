import "reflect-metadata";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { Container, inject, injectable } from "inversify";
import {
  ENGINE_TSCONFIG_PATH,
  ensureEngineTsconfig,
} from "../core/entities/utility/Paths.ts";
import { DECIDE_STAGES } from "../src/di.config.ts";
import { WORKFLOW_STAGES } from "../src/router/interfaces/IWorkflowRouter.ts";
import { loadRepoConfig } from "./helpers/di-policy-adapters.ts";
import {
  expandLocalCompositeSteps,
  parseWorkflowYaml,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");

interface IGreetingRepository {
  fetchPrefix(): string;
}

interface IGreetingHandler {
  greet(target: string): string;
}

const TEST_TYPES = {
  GreetingRepository: Symbol.for("Test.GreetingRepository"),
  GreetingHandler: Symbol.for("Test.GreetingHandler"),
} as const;

@injectable()
class GreetingRepositoryImpl implements IGreetingRepository {
  fetchPrefix(): string {
    return "Hello";
  }
}

@injectable()
class GreetingHandler implements IGreetingHandler {
  @inject(TEST_TYPES.GreetingRepository)
  private readonly repo!: IGreetingRepository;

  greet(target: string): string {
    return `${this.repo.fetchPrefix()}, ${target}!`;
  }
}

describe("Issue #153 runtime foundation (InversifyJS + tsx + branch config)", () => {
  it("resolves @injectable() / @inject() classes via Inversify Container", () => {
    const container = new Container();
    container
      .bind<IGreetingRepository>(TEST_TYPES.GreetingRepository)
      .to(GreetingRepositoryImpl)
      .inSingletonScope();
    container
      .bind<IGreetingHandler>(TEST_TYPES.GreetingHandler)
      .to(GreetingHandler)
      .inSingletonScope();

    const handler = container.get<IGreetingHandler>(TEST_TYPES.GreetingHandler);
    assert.equal(handler.greet("toheros"), "Hello, toheros!");
  });

  it("configures feature/base-issue-* and feature/issue-* in .github/toheros.config.json", () => {
    const config = loadRepoConfig(
      join(REPO_ROOT, ".github", "toheros.config.json"),
    );
    assert.deepEqual(config.branches, {
      projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
      issue: "feature/issue-{{ISSUE_NUMBER}}",
      childIssue: "feature/issue-{{ISSUE_NUMBER}}",
      tag: "feature/tag-{{VERSION}}",
    });
  });

  it("configures gate1 (25 files / 500 lines, Medium×Medium enabled), gate2 (40 files / 800 lines), and gate3 (enabled, 25 files / 500 lines) in .github/toheros.config.json", () => {
    const config = loadRepoConfig(
      join(REPO_ROOT, ".github", "toheros.config.json"),
    );
    assert.equal(config.guardrails.gate1.riskMatrix.Medium.Medium, true);
    assert.equal(config.guardrails.gate1.maxChangedFiles, 25);
    assert.equal(config.guardrails.gate1.maxChangedLines, 500);
    assert.equal(config.guardrails.gate2.riskMatrix.Medium.Medium, false);
    assert.equal(config.guardrails.gate2.maxChangedFiles, 40);
    assert.equal(config.guardrails.gate2.maxChangedLines, 800);
    assert.equal(config.guardrails.gate3.enabled, true);
    assert.equal(config.guardrails.gate3.maxChangedFiles, 25);
    assert.equal(config.guardrails.gate3.maxChangedLines, 500);
    assert.equal("maxChangedFiles" in config.guardrails, false);
    assert.equal("maxChangedLines" in config.guardrails, false);
  });

  it("enables decorator metadata and core/**/*.ts in tsconfig.json", () => {
    const tsconfig = JSON.parse(
      readFileSync(join(REPO_ROOT, "tsconfig.json"), "utf8"),
    ) as {
      compilerOptions: Record<string, unknown>;
      include: string[];
    };
    assert.equal(tsconfig.compilerOptions.experimentalDecorators, true);
    assert.equal(tsconfig.compilerOptions.emitDecoratorMetadata, true);
    assert.equal("erasableSyntaxOnly" in tsconfig.compilerOptions, false);
    assert.ok(tsconfig.include.includes("core/**/*.ts"));
  });

  it("installs engine dependencies and invokes tsx across all 10 reusable-*.yml workflows", () => {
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
        `${file} must use a stage-preparation composite action`,
      );
      assert.match(
        content,
        /uses:\s+\.\/\.toheros\/\.github\/actions\/run-stage/,
        `${file} must use run-stage composite action`,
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
      assert.match(
        expandedSerialized,
        /node_modules\/\.bin\/tsx/,
        `${file} must execute stages via tsx`,
      );
    }
  });

  it("all src/stages/*.ts entrypoints bootstrap via ensureEngineTsconfig without leaking TSX_TSCONFIG_PATH", () => {
    const stagesDir = join(REPO_ROOT, "src", "stages");
    const stageFiles = readdirSync(stagesDir)
      .filter((f) => f.endsWith(".ts"))
      .sort();
    assert.equal(
      stageFiles.length,
      new Set([...WORKFLOW_STAGES, ...DECIDE_STAGES]).size + 1,
    );
    for (const file of stageFiles) {
      const content = readFileSync(join(stagesDir, file), "utf8");
      assert.match(
        content,
        /ensureEngineTsconfig\(import\.meta\.filename\)/,
        file,
      );
      assert.doesNotMatch(content, /TSX_TSCONFIG_PATH/, file);
    }
  });

  it("ensureEngineTsconfig respawns once with engine tsconfig and restores or deletes TSX_TSCONFIG_PATH", () => {
    // Case 1: TSX_TSCONFIG_PATH initially unset -> respawns, then deletes in child
    const parentEnvUnset: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
    let spawnedChildEnv: NodeJS.ProcessEnv | undefined;
    let exitCode: number | undefined;
    ensureEngineTsconfig("/engine/src/stages/implement.ts", {
      tsconfigPath: ENGINE_TSCONFIG_PATH,
      env: parentEnvUnset,
      argv: ["node", "implement.ts", "--flag"],
      execPath: "/usr/local/bin/node",
      execArgv: ["--import", "tsx"],
      spawnFn: ((
        _cmd: string,
        _args: readonly string[],
        opts: { env?: NodeJS.ProcessEnv },
      ) => {
        spawnedChildEnv = { ...opts.env };
        return { status: 0 };
      }) as never,
      exitFn: (code) => {
        exitCode = code;
      },
    });
    assert.equal(exitCode, 0);
    assert.ok(spawnedChildEnv);
    assert.equal(spawnedChildEnv.TSX_TSCONFIG_PATH, ENGINE_TSCONFIG_PATH);

    ensureEngineTsconfig("/engine/src/stages/implement.ts", {
      tsconfigPath: ENGINE_TSCONFIG_PATH,
      env: spawnedChildEnv,
    });
    assert.equal("TSX_TSCONFIG_PATH" in spawnedChildEnv, false);
    assert.equal("TOHEROS_RESTORE_TSX_TSCONFIG" in spawnedChildEnv, false);
    assert.equal("TOHEROS_ORIG_TSX_TSCONFIG_PATH" in spawnedChildEnv, false);

    // Case 2: TSX_TSCONFIG_PATH initially set by caller -> restored in child
    const parentEnvCaller: NodeJS.ProcessEnv = {
      TSX_TSCONFIG_PATH: "/caller/tsconfig.custom.json",
    };
    let callerChildEnv: NodeJS.ProcessEnv | undefined;
    ensureEngineTsconfig("/engine/src/stages/implement.ts", {
      tsconfigPath: ENGINE_TSCONFIG_PATH,
      env: parentEnvCaller,
      spawnFn: ((
        _cmd: string,
        _args: readonly string[],
        opts: { env?: NodeJS.ProcessEnv },
      ) => {
        callerChildEnv = { ...opts.env };
        return { status: 0 };
      }) as never,
      exitFn: () => {},
    });
    assert.ok(callerChildEnv);
    assert.equal(callerChildEnv.TSX_TSCONFIG_PATH, ENGINE_TSCONFIG_PATH);
    ensureEngineTsconfig("/engine/src/stages/implement.ts", {
      tsconfigPath: ENGINE_TSCONFIG_PATH,
      env: callerChildEnv,
    });
    assert.equal(
      callerChildEnv.TSX_TSCONFIG_PATH,
      "/caller/tsconfig.custom.json",
    );
    assert.equal("TOHEROS_RESTORE_TSX_TSCONFIG" in callerChildEnv, false);
    assert.equal("TOHEROS_ORIG_TSX_TSCONFIG_PATH" in callerChildEnv, false);

    // Case 3: TSX_TSCONFIG_PATH already equal to engine tsconfig (e.g. tsx --tsconfig) -> deleted without respawn
    const preconfiguredEnv: NodeJS.ProcessEnv = {
      TSX_TSCONFIG_PATH: ENGINE_TSCONFIG_PATH,
    };
    let respawned = false;
    ensureEngineTsconfig("/engine/src/stages/implement.ts", {
      tsconfigPath: ENGINE_TSCONFIG_PATH,
      env: preconfiguredEnv,
      spawnFn: (() => {
        respawned = true;
        return { status: 0 };
      }) as never,
      exitFn: () => {},
    });
    assert.equal(respawned, false);
    assert.equal("TSX_TSCONFIG_PATH" in preconfiguredEnv, false);
  });

  it("isolates external engine TSX_TSCONFIG_PATH so caller-repo tsx child processes compile parameter decorators", () => {
    const extEngine = mkdtempSync(join(tmpdir(), "toheros-ext-engine-"));
    try {
      mkdirSync(join(extEngine, "src", "stages"), { recursive: true });
      writeFileSync(
        join(extEngine, "package.json"),
        JSON.stringify({ type: "module" }),
      );
      writeFileSync(
        join(extEngine, "tsconfig.json"),
        readFileSync(join(REPO_ROOT, "tsconfig.json"), "utf8"),
      );
      writeFileSync(
        join(extEngine, "src", "decorated.ts"),
        [
          "function paramDec(_target: object, _key: string | symbol | undefined, _index: number): void {}",
          "export class ExternalEngineProbe {",
          "  readonly value: string;",
          "  constructor(@paramDec value: string) { this.value = value; }",
          "}",
        ].join("\n"),
      );

      const pathsUrl = pathToFileURL(
        join(REPO_ROOT, "core", "entities", "utility", "Paths.ts"),
      ).href;
      const shellUrl = pathToFileURL(
        join(REPO_ROOT, "core", "entities", "utility", "ShellExecutor.ts"),
      ).href;
      const stageScript = join(extEngine, "src", "stages", "sim.ts");
      const extTsconfig = join(extEngine, "tsconfig.json");
      writeFileSync(
        stageScript,
        [
          `import { ensureEngineTsconfig } from ${JSON.stringify(pathsUrl)};`,
          `import { ShellExecutor } from ${JSON.stringify(shellUrl)};`,
          `ensureEngineTsconfig(import.meta.filename, { tsconfigPath: ${JSON.stringify(extTsconfig)} });`,
          `if (process.env.TSX_TSCONFIG_PATH !== undefined) throw new Error("Leaked TSX_TSCONFIG_PATH: " + process.env.TSX_TSCONFIG_PATH);`,
          `const { ExternalEngineProbe } = await import("../decorated.ts");`,
          `if (new ExternalEngineProbe("ok").value !== "ok") throw new Error("Probe failed");`,
          `const shell = new ShellExecutor();`,
          `const out = shell.capture("node --import tsx -e 'await import(\\"./src/handler/implement/AdvanceParentProjectHandler.ts\\"); console.log(\\"CALLER_DECORATORS_OK\\")'");`,
          `if (!out.includes("CALLER_DECORATORS_OK")) throw new Error("Unexpected output: " + out);`,
        ].join("\n"),
      );

      const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
      delete cleanEnv.TSX_TSCONFIG_PATH;
      const tsxBin = join(REPO_ROOT, "node_modules", ".bin", "tsx");
      execFileSync(tsxBin, [stageScript], {
        cwd: REPO_ROOT,
        env: cleanEnv,
        stdio: "pipe",
      });
    } finally {
      rmSync(extEngine, { recursive: true, force: true });
    }
  });

  it("run-stage executes dist/bundled/stages/<stage>.mjs via node when bundled and falls back to tsx across all 3 paths (#1005)", () => {
    const actionDoc = parseWorkflowYaml(
      readFileSync(
        join(REPO_ROOT, ".github", "actions", "run-stage", "action.yml"),
        "utf8",
      ),
    ) as {
      runs?: { steps?: Array<{ id?: string; run?: string }> };
    };
    const stepMap = new Map(
      (actionDoc.runs?.steps ?? []).map((s) => [s.id, s.run ?? ""]),
    );
    const paths = [
      ["run-deterministic", "resolve-lock"],
      ["run-think", "implement-think"],
      ["run-hybrid", "write-spec"],
    ] as const;

    const sandbox = mkdtempSync(join(tmpdir(), "run-stage-test-"));
    try {
      const runnerTemp = join(sandbox, "runner-temp");
      const engineDir = join(runnerTemp, "toheros-engine");
      const logFile = join(sandbox, "stage-calls.log");
      mkdirSync(join(engineDir, "dist", "bundled", "stages"), {
        recursive: true,
      });
      mkdirSync(join(engineDir, "src", "stages"), { recursive: true });
      mkdirSync(join(engineDir, "node_modules", ".bin"), { recursive: true });

      const tsxShim = join(engineDir, "node_modules", ".bin", "tsx");
      writeFileSync(
        tsxShim,
        `#!/usr/bin/env bash\necho "tsx:$(basename "$1")" >> ${JSON.stringify(logFile)}\n`,
      );
      chmodSync(tsxShim, 0o755);

      for (const [stepId, stage] of paths) {
        const runScript = stepMap.get(stepId);
        assert.ok(runScript, `Missing step ${stepId}`);
        assert.match(runScript, /dist\/bundled\/stages\/\$\{STAGE_NAME\}\.mjs/);
        assert.match(runScript, /node_modules\/\.bin\/tsx/);

        const bundledFile = join(
          engineDir,
          "dist",
          "bundled",
          "stages",
          `${stage}.mjs`,
        );
        writeFileSync(
          bundledFile,
          `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(logFile)}, "node:${stage}.mjs\\n");`,
        );
        writeFileSync(join(engineDir, "src", "stages", `${stage}.ts`), "");

        writeFileSync(logFile, "");
        execFileSync("bash", ["-euo", "pipefail", "-c", runScript], {
          env: { ...process.env, RUNNER_TEMP: runnerTemp, STAGE_NAME: stage },
        });
        assert.equal(readFileSync(logFile, "utf8"), `node:${stage}.mjs\n`);

        rmSync(bundledFile);
        writeFileSync(logFile, "");
        execFileSync("bash", ["-euo", "pipefail", "-c", runScript], {
          env: { ...process.env, RUNNER_TEMP: runnerTemp, STAGE_NAME: stage },
        });
        assert.equal(readFileSync(logFile, "utf8"), `tsx:${stage}.ts\n`);

        assert.throws(() =>
          execFileSync("bash", ["-euo", "pipefail", "-c", runScript], {
            env: {
              ...process.env,
              RUNNER_TEMP: runnerTemp,
              STAGE_NAME: "../evil",
            },
            stdio: "pipe",
          }),
        );
      }
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it("keeps prepare-trusted-stage, prepare-isolated-stage, and archive-engine flat with bundled resolve-cache + tsx fallback (#990)", () => {
    for (const name of "prepare-trusted-stage prepare-isolated-stage archive-engine".split(
      " ",
    )) {
      const p = join(REPO_ROOT, ".github", "actions", name, "action.yml");
      const doc = parseWorkflowYaml(readFileSync(p, "utf8")) as {
        runs?: {
          using?: string;
          steps?: Array<{ id?: string; uses?: string; run?: string }>;
        };
      };
      assert.equal(doc.runs?.using, "composite", name);
      const steps = doc.runs?.steps ?? [];
      assert.equal(
        steps.some((s) => (s.uses ?? "").startsWith("./.toheros/")),
        false,
        name,
      );
      if (name !== "archive-engine") {
        const run = steps.find((s) => s.id === "cache-config")?.run ?? "";
        assert.match(run, /dist\/bundled\/stages\/resolve-cache\.mjs/, name);
        assert.match(run, /node_modules\/\.bin\/tsx/, name);
      }
    }
  });
});
