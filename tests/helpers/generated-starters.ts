import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { writeStarterBundle } from "../../scripts/build-caller-templates.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..");

let cachedPromise: Promise<{
  readonly starterRoot: string;
  readonly parentDir: string;
  readonly childDir: string;
}> | null = null;

/**
 * Generates `parent` (13 files) and `child` (18 files) starter bundles into an
 * isolated temporary directory once per test process without writing to `REPO_ROOT`.
 */
export function ensureGeneratedStarters(): Promise<{
  readonly starterRoot: string;
  readonly parentDir: string;
  readonly childDir: string;
}> {
  if (!cachedPromise) {
    cachedPromise = (async () => {
      const starterRoot = mkdtempSync(
        join(tmpdir(), "toheros-generated-starters-"),
      );
      const parentDir = join(starterRoot, "parent");
      const childDir = join(starterRoot, "child");
      process.on("exit", () => {
        rmSync(starterRoot, { recursive: true, force: true });
      });
      await Promise.all([
        writeStarterBundle({
          repoRoot: REPO_ROOT,
          role: "parent",
          outDir: parentDir,
        }),
        writeStarterBundle({
          repoRoot: REPO_ROOT,
          role: "child",
          outDir: childDir,
        }),
      ]);
      return { starterRoot, parentDir, childDir };
    })();
  }
  return cachedPromise;
}
