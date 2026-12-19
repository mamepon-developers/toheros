import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { runCostDashboardCli } from "../scripts/cost-dashboard/cli.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const BUILD_DASHBOARD_SCRIPT = join(
  REPO_ROOT,
  "scripts",
  "build-cost-dashboard.mjs",
);
const BUNDLE_ENGINE_SCRIPT = join(REPO_ROOT, "scripts", "bundle-engine.mjs");

interface BuildCostDashboardModule {
  buildCostDashboardScript(options?: { repoRoot?: string }): Promise<string>;
  getCostDashboardOutputPaths(repoRoot?: string): string[];
  writeCostDashboardScripts(options?: {
    repoRoot?: string;
    outputPaths?: readonly string[];
  }): Promise<{ content: string; outputPaths: readonly string[] }>;
}

interface BundleEngineModule {
  bundleEngine(options?: {
    repoRoot?: string;
    outdir?: string;
  }): Promise<{ outdir: string; stages: string[] }>;
}

const loadBuildDashboardModule = (): Promise<BuildCostDashboardModule> =>
  import(
    pathToFileURL(BUILD_DASHBOARD_SCRIPT).href
  ) as Promise<BuildCostDashboardModule>;

const loadBundleEngineModule = (): Promise<BundleEngineModule> =>
  import(
    pathToFileURL(BUNDLE_ENGINE_SCRIPT).href
  ) as Promise<BundleEngineModule>;

describe("cost-dashboard.sh esbuild generator (Issue #1081)", () => {
  it("exports typed CLI runner from scripts/cost-dashboard/cli.ts", () => {
    assert.equal(typeof runCostDashboardCli, "function");
  });

  it("regenerates identical output idempotently and matches committed .github and caller-repo cost-dashboard.sh byte-for-byte", async () => {
    const { buildCostDashboardScript, getCostDashboardOutputPaths } =
      await loadBuildDashboardModule();
    const first = await buildCostDashboardScript({ repoRoot: REPO_ROOT });
    const second = await buildCostDashboardScript({ repoRoot: REPO_ROOT });
    assert.equal(first, second, "buildCostDashboardScript must be idempotent");

    const [selfPath, childPath, parentPath] =
      getCostDashboardOutputPaths(REPO_ROOT);
    assert.ok(selfPath && childPath && parentPath);
    assert.equal(
      readFileSync(selfPath, "utf8"),
      first,
      ".github/scripts/cost-dashboard.sh is out of date; run `pnpm build:cost-dashboard`",
    );
    assert.equal(
      readFileSync(childPath, "utf8"),
      first,
      "templates/caller-repo/child/.github/scripts/cost-dashboard.sh is out of date; run `pnpm build:cost-dashboard`",
    );
    assert.equal(
      readFileSync(parentPath, "utf8"),
      first,
      "templates/caller-repo/parent/.github/scripts/cost-dashboard.sh is out of date; run `pnpm build:cost-dashboard`",
    );
  });

  it("passes `node scripts/build-cost-dashboard.mjs --check` and writes executable scripts to custom outputPaths", async () => {
    const checkRun = spawnSync(
      process.execPath,
      [BUILD_DASHBOARD_SCRIPT, "--check"],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    assert.equal(checkRun.status, 0, checkRun.stderr);

    const { writeCostDashboardScripts } = await loadBuildDashboardModule();
    const dir = mkdtempSync(join(tmpdir(), "cost-dashboard-gen-"));
    try {
      const outA = join(dir, "a", "cost-dashboard.sh");
      const outB = join(dir, "b", "cost-dashboard.sh");
      const { content } = await writeCostDashboardScripts({
        repoRoot: REPO_ROOT,
        outputPaths: [outA, outB],
      });
      assert.equal(readFileSync(outA, "utf8"), content);
      assert.equal(readFileSync(outB, "utf8"), content);

      const helpRun = spawnSync("bash", [outA, "--help"], {
        encoding: "utf8",
      });
      assert.equal(helpRun.status, 0);
      assert.match(helpRun.stdout, /Usage: cost-dashboard\.sh/);

      const unknownOptRun = spawnSync("bash", [outA, "--unknown-flag"], {
        encoding: "utf8",
      });
      assert.notEqual(unknownOptRun.status, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not leak any cost-dashboard entrypoint into dist/bundled produced by scripts/bundle-engine.mjs", async () => {
    const { bundleEngine } = await loadBundleEngineModule();
    const dir = mkdtempSync(join(tmpdir(), "engine-bundle-isolation-"));
    try {
      const { outdir } = await bundleEngine({
        repoRoot: REPO_ROOT,
        outdir: join(dir, "bundled"),
      });
      const stageFiles = readdirSync(join(outdir, "stages"));
      assert.equal(
        stageFiles.some((f) => f.includes("cost-dashboard")),
        false,
        "dist/bundled/stages must not include cost-dashboard",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
