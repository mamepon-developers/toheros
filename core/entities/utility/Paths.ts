import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

declare const __AI_LOOP_BUNDLED__: boolean | undefined;

const __dirname = dirname(fileURLToPath(import.meta.url));
const canonicalizeIfExists = (p: string): string =>
  existsSync(p) ? realpathSync(p) : p;
const hasEngineAssets = (dir: string): boolean =>
  existsSync(resolve(dir, "prompts")) && existsSync(resolve(dir, "templates"));

/**
 * Resolves the engine root directory:
 * 1. `AI_LOOP_ENGINE_ROOT` environment variable when non-empty.
 * 2. Default 3-level ancestor (`core/entities/utility` or `dist/bundled/stages` -> root) when `prompts/` & `templates/` exist.
 * 3. Upward root-marker search from `startDir` for a directory containing `prompts/` & `templates/`.
 * 4. Fallback to the 3-level ancestor for backward compatibility.
 */
export function resolveEngineRoot(
  startDir: string = __dirname,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const override = env.AI_LOOP_ENGINE_ROOT?.trim();
  if (override) return resolve(override);
  const defaultRoot = resolve(startDir, "../../..");
  if (hasEngineAssets(defaultRoot)) return defaultRoot;
  let current = resolve(startDir);
  while (true) {
    if (hasEngineAssets(current)) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return defaultRoot;
}

/** Engine repository root (`core/entities/utility` or bundled output -> engine root). */
export const ENGINE_ROOT: string = resolveEngineRoot();
export const ENGINE_TSCONFIG_PATH: string = canonicalizeIfExists(
  resolve(ENGINE_ROOT, "tsconfig.json"),
);
export const PROMPTS_DIR: string = resolve(ENGINE_ROOT, "prompts");
export const TEMPLATES_DIR: string = resolve(ENGINE_ROOT, "templates");
export const DECISION_RESULT_FILENAME = "decision-result.json";
export const IMPLEMENT_CONTEXT_FILENAME = "implement-context.json";
export const IMPLEMENT_PATCH_FILENAME = "implement-patch.json";
export const IMPLEMENT_THINK_RESULT_FILENAME = "implement-think-result.json";
export const REVISE_PR_CONTEXT_FILENAME = "revise-pr-context.json";
export const REVISE_PR_PATCH_FILENAME = "revise-pr-patch.json";
export const REVISE_PR_THINK_RESULT_FILENAME = "revise-pr-think-result.json";
export const PROMOTE_RELEASE_CONTEXT_FILENAME = "promote-release-context.json";
export const PROMOTE_RELEASE_PATCH_FILENAME = "promote-release-patch.json";
export const PROMOTE_RELEASE_THINK_RESULT_FILENAME =
  "promote-release-think-result.json";
export const EVALUATE_GATE_CONTEXT_FILENAME = "evaluate-gate-context.json";
export const EVALUATE_GATE_THINK_RESULT_FILENAME =
  "evaluate-gate-think-result.json";

export const resolveEvaluateGateArtifactPaths = (artifactDir: string) => {
  const base = resolve(artifactDir);
  return {
    contextPath: resolve(base, EVALUATE_GATE_CONTEXT_FILENAME),
    thinkResultPath: resolve(base, EVALUATE_GATE_THINK_RESULT_FILENAME),
  };
};

export const resolveImplementArtifactPaths = (artifactDir: string) => {
  const base = resolve(artifactDir);
  return {
    contextPath: resolve(base, IMPLEMENT_CONTEXT_FILENAME),
    decisionResultPath: resolve(base, DECISION_RESULT_FILENAME),
    patchPath: resolve(base, IMPLEMENT_PATCH_FILENAME),
    thinkResultPath: resolve(base, IMPLEMENT_THINK_RESULT_FILENAME),
  };
};

export const resolveRevisePrArtifactPaths = (artifactDir: string) => {
  const base = resolve(artifactDir);
  return {
    contextPath: resolve(base, REVISE_PR_CONTEXT_FILENAME),
    decisionResultPath: resolve(base, DECISION_RESULT_FILENAME),
    patchPath: resolve(base, REVISE_PR_PATCH_FILENAME),
    thinkResultPath: resolve(base, REVISE_PR_THINK_RESULT_FILENAME),
  };
};

export const resolvePromoteReleaseArtifactPaths = (artifactDir: string) => {
  const base = resolve(artifactDir);
  return {
    contextPath: resolve(base, PROMOTE_RELEASE_CONTEXT_FILENAME),
    patchPath: resolve(base, PROMOTE_RELEASE_PATCH_FILENAME),
    thinkResultPath: resolve(base, PROMOTE_RELEASE_THINK_RESULT_FILENAME),
  };
};

const RESTORE_FLAG_ENV = "AI_LOOP_RESTORE_TSX_TSCONFIG";
const ORIG_TSCONFIG_ENV = "AI_LOOP_ORIG_TSX_TSCONFIG_PATH";

export type StageBootstrapOptions = {
  tsconfigPath?: string;
  env?: NodeJS.ProcessEnv;
  argv?: readonly string[];
  execPath?: string;
  execArgv?: readonly string[];
  spawnFn?: typeof spawnSync;
  exitFn?: (code: number) => void;
};

/**
 * Respawns the stage entrypoint once with `TSX_TSCONFIG_PATH` pointing at the engine's
 * `tsconfig.json` (so `tsx` caches decorator compilerOptions before loading Inversify classes),
 * then immediately restores `TSX_TSCONFIG_PATH` in `env` so child processes in caller repos
 * resolve their own `tsconfig.json`.
 */
export function ensureEngineTsconfig(
  entrypointPath: string,
  options: StageBootstrapOptions = {},
): void {
  if (
    typeof __AI_LOOP_BUNDLED__ !== "undefined" &&
    __AI_LOOP_BUNDLED__ &&
    options.tsconfigPath === undefined
  ) {
    return;
  }
  const tsconfigPath = canonicalizeIfExists(
    options.tsconfigPath ?? ENGINE_TSCONFIG_PATH,
  );
  const env = options.env ?? process.env;
  if (env.TSX_TSCONFIG_PATH !== tsconfigPath) {
    const orig = env.TSX_TSCONFIG_PATH;
    const childEnv: NodeJS.ProcessEnv = {
      ...env,
      TSX_TSCONFIG_PATH: tsconfigPath,
      [RESTORE_FLAG_ENV]: "1",
    };
    if (orig !== undefined) childEnv[ORIG_TSCONFIG_ENV] = orig;
    else delete childEnv[ORIG_TSCONFIG_ENV];
    const execPath = options.execPath ?? process.execPath;
    const execArgv = options.execArgv ?? process.execArgv;
    const args = (options.argv ?? process.argv).slice(2);
    const res = (options.spawnFn ?? spawnSync)(
      execPath,
      [...execArgv, entrypointPath, ...args],
      {
        stdio: "inherit",
        env: childEnv,
      },
    );
    (options.exitFn ?? process.exit)(res.status ?? 1);
    return;
  }

  if (env[RESTORE_FLAG_ENV] === "1" && env[ORIG_TSCONFIG_ENV] !== undefined) {
    env.TSX_TSCONFIG_PATH = env[ORIG_TSCONFIG_ENV];
  } else {
    delete env.TSX_TSCONFIG_PATH;
  }
  delete env[RESTORE_FLAG_ENV];
  delete env[ORIG_TSCONFIG_ENV];
}
