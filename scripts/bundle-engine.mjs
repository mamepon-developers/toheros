#!/usr/bin/env node
import { existsSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { builtinModules, createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_BUNDLE_OUTDIR = resolve(REPO_ROOT, "dist", "bundled");

async function loadEsbuildBuild() {
  try {
    const mod = await import("esbuild");
    return mod.build;
  } catch {
    const req = createRequire(import.meta.url);
    const tsxReq = createRequire(req.resolve("tsx/package.json"));
    return tsxReq("esbuild").build;
  }
}

const NODE_EXTERNALS = [
  ...new Set([
    ...builtinModules,
    ...builtinModules.map((m) => (m.startsWith("node:") ? m : `node:${m}`)),
  ]),
];

export async function bundleEngine(options = {}) {
  const repoRoot = resolve(options.repoRoot ?? REPO_ROOT);
  const outdir = resolve(options.outdir ?? DEFAULT_BUNDLE_OUTDIR);
  const stagesDir = join(repoRoot, "src", "stages");
  const stageFiles = readdirSync(stagesDir)
    .filter((f) => f.endsWith(".ts"))
    .sort();
  if (!stageFiles.includes("resolve-cache.ts")) {
    throw new Error("Missing required stage entrypoint: resolve-cache.ts");
  }

  const stages = stageFiles.map((f) => f.replace(/\.ts$/, ""));
  const entryPoints = {
    ...Object.fromEntries(
      stages.map((stage) => [
        `stages/${stage}`,
        join(stagesDir, `${stage}.ts`),
      ]),
    ),
    "runtime/di.config": join(repoRoot, "src", "di.config.ts"),
    "runtime/DITypes": join(repoRoot, "src", "DITypes.ts"),
    "runtime/utility": join(
      repoRoot,
      "core",
      "entities",
      "utility",
      "index.ts",
    ),
  };

  const build = await loadEsbuildBuild();
  rmSync(outdir, { recursive: true, force: true });
  await build({
    entryPoints,
    bundle: true,
    splitting: true,
    platform: "node",
    format: "esm",
    target: "node22",
    tsconfig: join(repoRoot, "tsconfig.json"),
    outdir,
    outExtension: { ".js": ".mjs" },
    chunkNames: "chunks/[name]-[hash]",
    external: NODE_EXTERNALS,
    define: { __AI_LOOP_BUNDLED__: "true" },
    logLevel: options.logLevel ?? "warning",
  });

  for (const stage of stages) {
    const outPath = join(outdir, "stages", `${stage}.mjs`);
    if (!existsSync(outPath)) {
      throw new Error(`Expected bundled stage was not generated: ${outPath}`);
    }
  }
  return { outdir, stages };
}

function parseOutdirArg(argv) {
  const idx = argv.indexOf("--outdir");
  if (idx === -1) return undefined;
  const val = argv[idx + 1];
  if (!val) throw new Error("--outdir requires a directory path");
  return resolve(val);
}

const isMain =
  Boolean(process.argv[1]) &&
  existsSync(process.argv[1]) &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;

if (isMain) {
  const { outdir, stages } = await bundleEngine({
    outdir: parseOutdirArg(process.argv.slice(2)),
  });
  console.log(`[bundle-engine] Bundled ${stages.length} stages into ${outdir}`);
}
