import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import {
  ENGINE_ROOT,
  ENGINE_TSCONFIG_PATH,
  PROMPTS_DIR,
  resolveEngineRoot,
  TEMPLATES_DIR,
} from "../core/entities/utility/Paths.ts";
import { DECIDE_STAGES, TRANSLATE_README_STAGE } from "../src/di.config.ts";
import { WORKFLOW_STAGES } from "../src/router/interfaces/IWorkflowRouter.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const BUNDLE_SCRIPT = join(REPO_ROOT, "scripts", "bundle-engine.mjs");

const collectMarkdownRelPaths = (rootDir: string, dir = rootDir): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) return collectMarkdownRelPaths(rootDir, full);
      return entry.name.endsWith(".md")
        ? [relative(rootDir, full).replaceAll("\\", "/")]
        : [];
    })
    .sort();

const cleanNodeEnv = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.TSX_TSCONFIG_PATH;
  delete env.TOHEROS_RESTORE_TSX_TSCONFIG;
  delete env.TOHEROS_ORIG_TSX_TSCONFIG_PATH;
  delete env.TOHEROS_ENGINE_ROOT;
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  return { ...env, ...extra };
};

describe("Engine ESM bundle (scripts/bundle-engine.mjs + Paths.ts)", () => {
  let sandboxDir = "";
  let engineDir = "";
  let callerDir = "";
  let distExistedBefore = false;

  before(() => {
    const repoDist = join(REPO_ROOT, "dist");
    distExistedBefore = existsSync(repoDist);
    execFileSync(process.execPath, [BUNDLE_SCRIPT], {
      cwd: REPO_ROOT,
      env: cleanNodeEnv(),
      stdio: "pipe",
    });

    sandboxDir = mkdtempSync(join(tmpdir(), "toheros-bundle-test-"));
    engineDir = join(sandboxDir, "engine");
    callerDir = join(sandboxDir, "caller");
    mkdirSync(join(engineDir, "dist"), { recursive: true });
    mkdirSync(join(callerDir, ".github"), { recursive: true });

    cpSync(
      join(REPO_ROOT, "dist", "bundled"),
      join(engineDir, "dist", "bundled"),
      { recursive: true },
    );
    cpSync(join(REPO_ROOT, "prompts"), join(engineDir, "prompts"), {
      recursive: true,
    });
    cpSync(join(REPO_ROOT, "templates"), join(engineDir, "templates"), {
      recursive: true,
    });
    if (!distExistedBefore) {
      rmSync(repoDist, { recursive: true, force: true });
    }

    writeFileSync(
      join(callerDir, ".github", "toheros.config.json"),
      JSON.stringify({ packageManager: "pnpm@10.11.0" }),
    );
    writeFileSync(
      join(callerDir, "pnpm-lock.yaml"),
      "lockfileVersion: '9.0'\n",
    );
  });

  after(() => {
    if (sandboxDir) rmSync(sandboxDir, { recursive: true, force: true });
    if (!distExistedBefore) {
      rmSync(join(REPO_ROOT, "dist"), { recursive: true, force: true });
    }
  });

  it("emits ESM bundles for all WORKFLOW_STAGES, DECIDE_STAGES, resolve-cache, and translate-readme", () => {
    assert.equal(existsSync(join(engineDir, "node_modules")), false);
    assert.equal(existsSync(join(engineDir, "tsconfig.json")), false);
    const expected = [
      ...new Set([
        ...WORKFLOW_STAGES,
        ...DECIDE_STAGES,
        "resolve-cache",
        TRANSLATE_README_STAGE,
      ]),
    ].sort();
    for (const stage of expected) {
      assert.equal(
        existsSync(
          join(engineDir, "dist", "bundled", "stages", `${stage}.mjs`),
        ),
        true,
        `Missing bundled stage: ${stage}.mjs`,
      );
    }
  });

  it("executes bundled resolve-cache stage directly with node (no node_modules / tsx) and does not set or leak TSX_TSCONFIG_PATH", () => {
    const outputFile = join(callerDir, "github-output.txt");
    writeFileSync(outputFile, "");
    const resolveCacheMjs = join(
      engineDir,
      "dist",
      "bundled",
      "stages",
      "resolve-cache.mjs",
    );

    execFileSync(process.execPath, [resolveCacheMjs], {
      cwd: callerDir,
      env: cleanNodeEnv({
        GITHUB_OUTPUT: outputFile,
        STAGE_CONFIG_PATH: ".github/toheros.config.json",
      }),
      stdio: "pipe",
    });
    const output = readFileSync(outputFile, "utf8");
    assert.match(output, /^pm-enabled=true$/m);
    assert.match(output, /^claude-enabled=true$/m);
    assert.match(output, /^claude-prefix=.+$/m);
  });

  it("resolves PROMPTS_DIR / TEMPLATES_DIR, loads all prompts & templates, resolves all 5 DI containers, and preserves caller TSX_TSCONFIG_PATH in standalone node", () => {
    const promptFiles = collectMarkdownRelPaths(join(REPO_ROOT, "prompts"));
    const templateFiles = collectMarkdownRelPaths(join(REPO_ROOT, "templates"));
    assert.ok(promptFiles.length > 0 && templateFiles.length > 0);

    const diUrl = pathToFileURL(
      join(engineDir, "dist", "bundled", "runtime", "di.config.mjs"),
    ).href;
    const typesUrl = pathToFileURL(
      join(engineDir, "dist", "bundled", "runtime", "DITypes.mjs"),
    ).href;
    const utilUrl = pathToFileURL(
      join(engineDir, "dist", "bundled", "runtime", "utility.mjs"),
    ).href;

    const probeScript = [
      'import { realpathSync } from "node:fs";',
      `const di = await import(${JSON.stringify(diUrl)});`,
      `const { DI_TYPES } = await import(${JSON.stringify(typesUrl)});`,
      `const util = await import(${JSON.stringify(utilUrl)});`,
      "const counts = {};",
      "for (const [name, build] of [",
      '  ["base", di.buildBaseContainer],',
      '  ["decide", di.buildDecideContainer],',
      '  ["think", di.buildThinkContainer],',
      '  ["apply", di.buildApplyContainer],',
      '  ["full", di.buildFullContainer],',
      "]) {",
      "  const c = build({});",
      "  let n = 0;",
      "  for (const sym of Object.values(DI_TYPES)) {",
      "    if (c.isBound(sym)) { c.get(sym); n++; }",
      "  }",
      "  counts[name] = { count: n, hasPub: c.isBound(DI_TYPES.GitPublisher) };",
      "}",
      "const renderer = di.buildFullContainer({}).get(DI_TYPES.TemplateRenderer);",
      `for (const p of ${JSON.stringify(promptFiles)}) {`,
      '  if (!renderer.renderPrompt(p).length) throw new Error("Empty prompt: " + p);',
      "}",
      `for (const t of ${JSON.stringify(templateFiles)}) {`,
      '  if (!renderer.renderMarkdownTemplate(t).length) throw new Error("Empty template: " + t);',
      "}",
      'if (!renderer.renderLocalizedMarkdownTemplate("github/pull-request/body.md", "en").length) throw new Error("Empty localized template");',
      'util.ensureEngineTsconfig("/bundled/stage.mjs", {',
      '  spawnFn: () => { throw new Error("Bundled stage must not respawn"); },',
      "});",
      "const childEnvProbe = new util.ShellExecutor().capture(",
      `  ${JSON.stringify(`${process.execPath} -e 'process.stdout.write(JSON.stringify({ tsx: process.env.TSX_TSCONFIG_PATH ?? null, restore: process.env.TOHEROS_RESTORE_TSX_TSCONFIG ?? null }))'`)},`,
      ");",
      "process.stdout.write(JSON.stringify({",
      "  engineRoot: realpathSync(util.ENGINE_ROOT),",
      "  promptsDir: realpathSync(util.PROMPTS_DIR),",
      "  templatesDir: realpathSync(util.TEMPLATES_DIR),",
      "  counts,",
      "  childEnv: JSON.parse(childEnvProbe),",
      "}));",
    ].join("\n");

    const unsetOut = JSON.parse(
      execFileSync(
        process.execPath,
        ["--input-type=module", "-e", probeScript],
        {
          cwd: callerDir,
          env: cleanNodeEnv(),
          encoding: "utf8",
        },
      ),
    );
    const realEngine = realpathSync(engineDir);
    assert.equal(unsetOut.engineRoot, realEngine);
    assert.equal(unsetOut.promptsDir, join(realEngine, "prompts"));
    assert.equal(unsetOut.templatesDir, join(realEngine, "templates"));
    assert.deepEqual(unsetOut.childEnv, { tsx: null, restore: null });
    assert.equal(unsetOut.counts.base.hasPub, false);
    assert.equal(unsetOut.counts.decide.hasPub, false);
    assert.equal(unsetOut.counts.think.hasPub, false);
    assert.equal(unsetOut.counts.apply.hasPub, true);
    assert.equal(unsetOut.counts.full.hasPub, true);
    assert.ok(unsetOut.counts.base.count >= 60);
    assert.ok(unsetOut.counts.decide.count > unsetOut.counts.base.count);
    assert.ok(unsetOut.counts.think.count > unsetOut.counts.decide.count);
    assert.ok(unsetOut.counts.apply.count > unsetOut.counts.think.count);
    assert.equal(unsetOut.counts.full.count, unsetOut.counts.apply.count);

    const callerTsconfig = "/caller/tsconfig.caller.json";
    const callerOut = JSON.parse(
      execFileSync(
        process.execPath,
        ["--input-type=module", "-e", probeScript],
        {
          cwd: callerDir,
          env: cleanNodeEnv({ TSX_TSCONFIG_PATH: callerTsconfig }),
          encoding: "utf8",
        },
      ),
    );
    assert.deepEqual(callerOut.childEnv, {
      tsx: callerTsconfig,
      restore: null,
    });
  });

  it("honors TOHEROS_ENGINE_ROOT override and upward root-marker search while keeping default tsx Paths unchanged", () => {
    assert.equal(ENGINE_ROOT, REPO_ROOT);
    assert.equal(PROMPTS_DIR, join(REPO_ROOT, "prompts"));
    assert.equal(TEMPLATES_DIR, join(REPO_ROOT, "templates"));
    assert.equal(
      ENGINE_TSCONFIG_PATH,
      realpathSync(join(REPO_ROOT, "tsconfig.json")),
    );

    const customRoot = join(sandboxDir, "custom-engine");
    mkdirSync(join(customRoot, "prompts"), { recursive: true });
    mkdirSync(join(customRoot, "templates"), { recursive: true });
    writeFileSync(join(customRoot, "prompts", "custom.md"), "HELLO {{NAME}}");

    assert.equal(
      resolveEngineRoot(join(customRoot, "dist"), {
        TOHEROS_ENGINE_ROOT: "   ",
      }),
      customRoot,
    );
    assert.equal(
      resolveEngineRoot(join(customRoot, "a", "b", "c", "d"), {}),
      customRoot,
    );
    assert.equal(
      resolveEngineRoot("/nonexistent/x/y/z", {
        TOHEROS_ENGINE_ROOT: customRoot,
      }),
      resolve(customRoot),
    );
    assert.equal(
      resolveEngineRoot("/nonexistent/a/b/c", {}),
      resolve("/nonexistent"),
    );

    const utilUrl = pathToFileURL(
      join(engineDir, "dist", "bundled", "runtime", "utility.mjs"),
    ).href;
    const rendered = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const u = await import(${JSON.stringify(utilUrl)}); process.stdout.write(new u.TemplateRenderer().renderPrompt("custom.md", { NAME: "BUNDLE" }));`,
      ],
      {
        cwd: callerDir,
        env: cleanNodeEnv({ TOHEROS_ENGINE_ROOT: customRoot }),
        encoding: "utf8",
      },
    );
    assert.equal(rendered, "HELLO BUNDLE");
  });
});
