export type CallerTemplateTarget = "parent" | "child" | "toheros";

export type CallerTemplateSourceKind = "file" | "cost-dashboard-bundle";

export type CallerTemplateCategory =
  | "shared-all"
  | "shared-parent-child"
  | "shared-child-toheros"
  | "single-target"
  | "same-name-diff";

export interface CallerTemplateManifestEntry {
  readonly sourceKind: CallerTemplateSourceKind;
  readonly source: string;
  readonly outputRelPath: string;
  readonly targets: readonly CallerTemplateTarget[];
  readonly executable: boolean;
  readonly category: CallerTemplateCategory;
}

export interface ExcludedTemplatePathEntry {
  readonly path: string;
  readonly kind:
    | "engine-reusable-workflow"
    | "engine-composite-action"
    | "toheros-own-ci-workflow"
    | "toheros-own-repo-config";
  readonly reason: string;
}

export interface CallerTemplatePlanOutput {
  readonly sourceKind: CallerTemplateSourceKind;
  readonly source: string;
  readonly repoRelSourcePath: string;
  readonly absSourcePath: string;
  readonly target: CallerTemplateTarget;
  readonly outputRelPath: string;
  readonly displayPath: string;
  readonly absOutputPath: string;
  readonly executable: boolean;
  readonly category: CallerTemplateCategory;
  readonly contentBuffer: Buffer;
}

export interface CallerTemplateOptions {
  readonly repoRoot?: string;
  readonly starterOutDir?: string;
  readonly skipStarters?: boolean;
  readonly manifest?: readonly CallerTemplateManifestEntry[];
}

export interface CallerTemplateDiscrepancy {
  readonly path: string;
  readonly reason: string;
}

export const CALLER_TEMPLATE_SRC_DIR: string;
export const DEFAULT_STARTER_OUT_DIR: string;
export const CALLER_TEMPLATE_MANIFEST: readonly CallerTemplateManifestEntry[];
export const EXCLUDED_TEMPLATE_PATHS: readonly ExcludedTemplatePathEntry[];

export function buildCallerTemplatePlan(
  options?: CallerTemplateOptions,
): Promise<{
  readonly repoRoot: string;
  readonly srcRoot: string;
  readonly starterOutAbs: string;
  readonly outputs: readonly CallerTemplatePlanOutput[];
  readonly byTargetAndRelPath: ReadonlyMap<string, CallerTemplatePlanOutput>;
  readonly unregisteredSources: readonly string[];
}>;

export function getExpectedStarterFileBuffer(
  target: CallerTemplateTarget,
  outputRelPath: string,
  options?: CallerTemplateOptions,
): Buffer;

export function getExpectedStarterFileText(
  target: CallerTemplateTarget,
  outputRelPath: string,
  options?: CallerTemplateOptions,
): string;

export function getExpectedStarterFileTextAsync(
  target: CallerTemplateTarget,
  outputRelPath: string,
  options?: CallerTemplateOptions,
): Promise<string>;

export function getExpectedCallerTemplateText(
  repoRelOutputPath: string,
  options?: CallerTemplateOptions,
): string;

export function getExpectedCallerTemplateTextAsync(
  repoRelOutputPath: string,
  options?: CallerTemplateOptions,
): Promise<string>;

export function verifyCallerTemplates(
  options?: CallerTemplateOptions,
): Promise<{
  readonly ok: boolean;
  readonly checkedCount: number;
  readonly discrepancies: readonly CallerTemplateDiscrepancy[];
}>;

export function writeStarterBundle(options: {
  readonly repoRoot?: string;
  readonly role: "parent" | "child";
  readonly outDir: string;
  readonly manifest?: readonly CallerTemplateManifestEntry[];
}): Promise<{
  readonly role: "parent" | "child";
  readonly outDir: string;
  readonly outputCount: number;
  readonly outputPaths: readonly string[];
}>;

export function writeCallerTemplates(options?: CallerTemplateOptions): Promise<{
  readonly starterOutDir: string | null;
  readonly outputCount: number;
  readonly outputPaths: readonly string[];
}>;

export function pinEngineRefInCallerTemplates(options: {
  readonly repoRoot?: string;
  readonly sha: string;
  readonly tag: string;
  readonly engineRepoSlug?: string;
  readonly starterOutDir?: string;
  readonly skipStarters?: boolean;
  readonly manifest?: readonly CallerTemplateManifestEntry[];
}): Promise<{
  readonly sha: string;
  readonly tag: string;
  readonly updatedSourcePaths: readonly string[];
  readonly outputCount: number;
}>;
