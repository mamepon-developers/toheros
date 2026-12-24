import "reflect-metadata";
import { existsSync, readFileSync } from "node:fs";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_JUDGE,
  COREPACK_NPM_PACKAGE,
  DEFAULT_AI_LABEL,
  DEFAULT_AUTO_REBASE_ON_CONFLICT,
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
  LABEL_HUMAN_DECISION_REQUIRED,
  LABEL_PREFIX_STATUS,
  LOCKFILES,
  PROJECT_DECOMPOSED_MARKER,
  SPEC_GENERATED_MARKER,
  UNIFIED_PR_SECTION_END_MARKER,
  UNIFIED_PR_SECTION_START_MARKER,
} from "../../core/entities/constants/index.ts";
import type {
  BoardConfigDto,
  ClientIssueCommentDto,
  ClientIssueEventDto,
  ClientPullRequestReviewDto,
  ClientReviewCommentDto,
  GuardrailsConfigDto,
  OidcConfigDto,
  RepoCommandsDto,
  ToherosConfigDto,
} from "../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../core/entities/i18n/index.ts";
import {
  type ITemplateRenderer,
  Logger,
  resolveSafeFilePath,
  ShellExecutor,
  type ShellOptions,
  TemplateRenderer,
  type TemplateVariables,
  toBranchNameList,
  toCountVo,
  toCountVoOrNull,
  toFlagVo,
  toItemStateVo,
  toLabelNameList,
  toLabelNameOrDefault,
  toOptionalBodyVo,
  toOptionalBranchName,
  toOptionalBranchPatternVo,
  toOptionalClientActorTypeVo,
  toOptionalIssueNumber,
  toOptionalItemStateVo,
  toOptionalLabelName,
  toOptionalPullRequestNumber,
  toOptionalRepositorySlug,
  toOptionalTextVo,
  toPositiveIntVoOrNull,
  toTrimmedTextVoList,
  usesCorepack,
} from "../../core/entities/utility/index.ts";
import {
  AnthropicAuthModeVo,
  type AnthropicConfigPlain,
  type AnthropicOidcPlain,
  AnthropicOidcVo,
  AuthorAssociationVo,
  type BoardFieldsPlain,
  BodyVo,
  BranchName,
  type BranchPatternsPlain,
  ClientActorVo,
  CommitSha,
  CountVo,
  type DisplayLocaleValue,
  FlagVo,
  type GuardrailsPlain,
  guardrailsToPlain,
  IssueEventTypeVo,
  IssueNumber,
  KanbanStatus,
  type KanbanStatusValue,
  LabelName,
  PackageManagerNameVo,
  PositiveIntVo,
  PullRequestNumber,
  PullRequestReviewStateVo,
  type PullRequestTemplatesPlain,
  type RepoCommandsPlain,
  type RiskLevelValue,
  type StatusOptionMapPlain,
  TextVo,
} from "../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../src/DITypes.ts";
import { createContainer } from "../../src/di.config.ts";
import type { IBranchLogic } from "../../src/logic/interfaces/IBranchLogic.ts";
import type { IBranchNamingLogic } from "../../src/logic/interfaces/IBranchNamingLogic.ts";
import type { ICacheLogic } from "../../src/logic/interfaces/ICacheLogic.ts";
import type { IConfigLogic } from "../../src/logic/interfaces/IConfigLogic.ts";
import type {
  IDecompositionLogic,
  RawChildTaskInputDto,
} from "../../src/logic/interfaces/IDecompositionLogic.ts";
import type { IDiffGuardrailLogic } from "../../src/logic/interfaces/IDiffGuardrailLogic.ts";
import type { IDiscoveryLogic } from "../../src/logic/interfaces/IDiscoveryLogic.ts";
import type { IKanbanLogic } from "../../src/logic/interfaces/IKanbanLogic.ts";
import type { IParentAggregationLogic } from "../../src/logic/interfaces/IParentAggregationLogic.ts";
import type { IReleasePromotionLogic } from "../../src/logic/interfaces/IReleasePromotionLogic.ts";
import type { IRevisionLogic } from "../../src/logic/interfaces/IRevisionLogic.ts";
import type {
  AiJudgeResultInputDto,
  IRiskLogic,
} from "../../src/logic/interfaces/IRiskLogic.ts";
import type { IActionOutputPresenter } from "../../src/presenter/interfaces/IActionOutputPresenter.ts";
import type { IIssuePresenter } from "../../src/presenter/interfaces/IIssuePresenter.ts";
import type { IPullRequestPresenter } from "../../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../src/repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../../src/repository/interfaces/IOidcAuthProvider.ts";

/** テスト用: GuardrailEvaluationDto のプリミティブ表示。 */
export interface GuardrailEvaluationView {
  readonly passed: boolean;
  readonly changedFilesCount: number;
  readonly totalLinesChanged: number;
  readonly changedFiles: readonly string[];
  readonly violations: readonly string[];
}

export type RiskLevel = RiskLevelValue;
export type KanbanStatusKey = KanbanStatusValue;
export interface PlainBoardConfig {
  readonly owner: string;
  readonly projectNumber: number | null;
  readonly fields: BoardFieldsPlain;
  readonly statuses: StatusOptionMapPlain;
}
export type BoardConfig = BoardConfigDto | PlainBoardConfig;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PartialAiLoopConfig = Record<string, any>;
export type GitHubIssueEvent = {
  readonly id: number;
  readonly event: string;
  readonly created_at?: string;
  readonly label?: { readonly name: string };
};
export type GitHubComment = {
  readonly id?: number;
  readonly html_url?: string;
  readonly body?: string | null;
  readonly created_at?: string;
  readonly author_association?: string | null;
  readonly performed_via_github_app?: {
    readonly id?: number;
    readonly slug?: string | null;
  } | null;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
};
export type GitHubPullRequestReview = {
  readonly id: number;
  readonly state: string;
  readonly body: string | null;
  readonly submitted_at?: string | null;
  readonly html_url?: string | null;
  readonly author_association?: string | null;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
};
export type GitHubPullRequestReviewComment = {
  readonly id: number;
  readonly pull_request_review_id?: number | null;
  readonly in_reply_to_id?: number | null;
  readonly path: string;
  readonly line?: number | null;
  readonly original_line?: number | null;
  readonly diff_hunk?: string | null;
  readonly body: string;
  readonly author_association?: string | null;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
};

const toVoEvent = (e: GitHubIssueEvent): ClientIssueEventDto => ({
  id: new CountVo(Math.max(0, Math.trunc(e.id))),
  event: IssueEventTypeVo.from(e.event),
  ...(e.created_at !== undefined
    ? { createdAt: new TextVo(e.created_at) }
    : {}),
  ...(e.label?.name?.trim()
    ? { label: new LabelName(e.label.name.trim()) }
    : {}),
});
const toVoComment = (c: GitHubComment): ClientIssueCommentDto => ({
  ...(c.body !== undefined
    ? { body: c.body === null ? null : new BodyVo(c.body) }
    : {}),
  ...(c.created_at !== undefined
    ? { createdAt: new TextVo(c.created_at) }
    : {}),
  ...(c.author_association !== undefined
    ? {
        authorAssociation: AuthorAssociationVo.fromNullable(
          c.author_association,
        ),
      }
    : {}),
  ...(c.user !== undefined ? { user: ClientActorVo.fromPlain(c.user) } : {}),
  ...(c.performed_via_github_app
    ? {
        performedViaApp: {
          id:
            c.performed_via_github_app.id === undefined
              ? null
              : new CountVo(c.performed_via_github_app.id),
          slug: c.performed_via_github_app.slug
            ? new TextVo(c.performed_via_github_app.slug)
            : null,
        },
      }
    : {}),
});
const toVoReview = (
  r: GitHubPullRequestReview,
): ClientPullRequestReviewDto => ({
  id: new CountVo(Math.max(0, Math.trunc(r.id))),
  state: PullRequestReviewStateVo.fromNullable(r.state),
  body: r.body === null || r.body === undefined ? null : new BodyVo(r.body),
  submittedAt: r.submitted_at ? new TextVo(r.submitted_at) : null,
  htmlUrl: r.html_url ? new TextVo(r.html_url) : null,
  authorAssociation: AuthorAssociationVo.fromNullable(r.author_association),
  user: ClientActorVo.fromPlain(r.user),
});
const toVoReviewComment = (
  c: GitHubPullRequestReviewComment,
): ClientReviewCommentDto => ({
  id: new CountVo(Math.max(0, Math.trunc(c.id))),
  pullRequestReviewId:
    typeof c.pull_request_review_id === "number" &&
    c.pull_request_review_id >= 0
      ? new CountVo(c.pull_request_review_id)
      : null,
  inReplyToId:
    typeof c.in_reply_to_id === "number" && c.in_reply_to_id >= 0
      ? new CountVo(c.in_reply_to_id)
      : null,
  path: new TextVo(c.path),
  line: typeof c.line === "number" && c.line >= 0 ? new CountVo(c.line) : null,
  originalLine:
    typeof c.original_line === "number" && c.original_line >= 0
      ? new CountVo(c.original_line)
      : null,
  diffHunk: c.diff_hunk ? new TextVo(c.diff_hunk) : null,
  body: new BodyVo(c.body),
  authorAssociation: AuthorAssociationVo.fromNullable(c.author_association),
  user: ClientActorVo.fromPlain(c.user),
});
export type RevisionSummaryOutput = {
  summary?: string;
  replies?: { comment_id: number; reply: string }[];
};

export const CLAUDE_CLI_NPM_PACKAGE = "@anthropic-ai/claude-code";
export const CLAUDE_CLI_PREFIX_ENV = "TOHEROS_CLAUDE_CLI_PREFIX";
export const MAX_MODEL_OUTPUT_ERROR_PREVIEW_CHARS = 300;
export const MAX_PROMPT_DIFF_CHARS = 35_000;
export const MAX_INLINE_DIFF_HUNK_CHARS = 800;
export const MAX_REVISION_SUMMARY_CHARS = 60_000;
export const PROJECT_OVERVIEW_MAX_CHARS = 1500;
export const PR_SECTION_START = UNIFIED_PR_SECTION_START_MARKER;
export const PR_SECTION_END = UNIFIED_PR_SECTION_END_MARKER;
export { PROJECT_DECOMPOSED_MARKER, SPEC_GENERATED_MARKER };

const container = createContainer({});
const branchLogic = container.get<IBranchLogic>(DI_TYPES.BranchLogic);
const configLogic = container.get<IConfigLogic>(DI_TYPES.ConfigLogic);
const cacheLogic = container.get<ICacheLogic>(DI_TYPES.CacheLogic);
const diffGuardrailLogic = container.get<IDiffGuardrailLogic>(
  DI_TYPES.DiffGuardrailLogic,
);
const kanbanLogic = container.get<IKanbanLogic>(DI_TYPES.KanbanLogic);
const riskLogic = container.get<IRiskLogic>(DI_TYPES.RiskLogic);
const discoveryLogic = container.get<IDiscoveryLogic>(DI_TYPES.DiscoveryLogic);
const revisionLogic = container.get<IRevisionLogic>(DI_TYPES.RevisionLogic);
const releasePromotionLogic = container.get<IReleasePromotionLogic>(
  DI_TYPES.ReleasePromotionLogic,
);
const branchNamingLogic = container.get<IBranchNamingLogic>(
  DI_TYPES.BranchNamingLogic,
);
const decompositionLogic = container.get<IDecompositionLogic>(
  DI_TYPES.DecompositionLogic,
);
const parentAggregationLogic = container.get<IParentAggregationLogic>(
  DI_TYPES.ParentAggregationLogic,
);
const oidcAuth = container.get<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider);
const claudeRepo = container.get<IClaudeRepository>(DI_TYPES.ClaudeRepository);
const issuePresenter = container.get<IIssuePresenter>(DI_TYPES.IssuePresenter);
const prPresenter = container.get<IPullRequestPresenter>(
  DI_TYPES.PullRequestPresenter,
);
const outputPresenter = container.get<IActionOutputPresenter>(
  DI_TYPES.ActionOutputPresenter,
);
const templateRenderer: ITemplateRenderer = new TemplateRenderer({
  logger: new Logger(undefined, {
    writer: (line) => console.warn(line),
  }),
});

export interface PlainAiLoopConfig {
  readonly aiLabel: string;
  readonly language: string;
  readonly issueKeyPrefix: string;
  readonly locale: DisplayLocaleValue;
  readonly anthropic: AnthropicConfigPlain;
  readonly board: PlainBoardConfig;
  readonly packageManager: string;
  readonly commands: RepoCommandsPlain;
  readonly guardrails: GuardrailsPlain;
  readonly reviewers: readonly string[];
  readonly loop: {
    readonly enabled: boolean;
    readonly maxOpenAiBacklogIssues: number;
    readonly discoverOnPush?: boolean;
    readonly focusAreas: readonly string[];
  };
  readonly branches: BranchPatternsPlain;
  readonly pullRequest: PullRequestTemplatesPlain;
}
export const buildBoardConfig = (
  raw?: Record<string, unknown>,
): BoardConfigDto => configLogic.normalizeConfig({ board: raw }).board;

const toPlainConfig = (dto: ToherosConfigDto): PlainAiLoopConfig => ({
  aiLabel: dto.aiLabel.getValue(),
  language: dto.language.getValue(),
  issueKeyPrefix: dto.issueKeyPrefix.getValue(),
  locale: dto.locale.getValue(),
  anthropic: dto.anthropic.toPlain(),
  board: {
    owner: dto.board.owner.getValue(),
    projectNumber: dto.board.projectNumber?.getValue() ?? null,
    fields: dto.board.fields.toPlain(),
    statuses: dto.board.statuses.toPlain(),
  },
  packageManager: dto.packageManager.getValue(),
  commands: dto.commands.toPlain(),
  guardrails: guardrailsToPlain(dto.guardrails),
  reviewers: dto.reviewers.map((r) => r.getValue()),
  loop: {
    enabled: dto.loop.enabled.getValue(),
    maxOpenAiBacklogIssues: dto.loop.maxOpenAiBacklogIssues.getValue(),
    ...(dto.loop.discoverOnPush !== undefined
      ? { discoverOnPush: dto.loop.discoverOnPush.getValue() }
      : {}),
    focusAreas: dto.loop.focusAreas.map((a) => a.getValue()),
  },
  branches: dto.branches.toPlain(),
  pullRequest: dto.pullRequest.toPlain(),
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const parseConfigJson = (
  text: string,
  sourcePath: string,
): Record<string, any> => configLogic.parseConfigJson(text, sourcePath);
export const normalizeConfig = (
  raw?: Record<string, unknown>,
): PlainAiLoopConfig => toPlainConfig(configLogic.normalizeConfig(raw));
export const DEFAULT_CONFIG: PlainAiLoopConfig = normalizeConfig({});
export const loadRepoConfig = (configPath?: string): PlainAiLoopConfig => {
  const p = String(configPath ?? "").trim();
  return p && existsSync(p)
    ? normalizeConfig(
        parseConfigJson(readFileSync(p, "utf8"), p) as Record<string, unknown>,
      )
    : normalizeConfig({});
};
export const normalizeMaxReviewIterations = (raw: unknown): number =>
  configLogic.normalizeMaxReviewIterations(raw);
export const normalizeOutputLanguage = (raw?: unknown): string =>
  configLogic.normalizeOutputLanguage(raw);
export const normalizeLocale = (
  explicit?: unknown,
  language?: string,
): SupportedLocale => configLogic.normalizeLocale(explicit, language);
export const normalizeTemplatePath = (raw: unknown): string =>
  configLogic.normalizeTemplatePath(raw);
export const formatLimitForPrompt = (limit: number | null): string =>
  limit !== null && limit > 0 ? String(limit) : "上限なし";

export const isValidGitBranchName = (name: string): boolean =>
  branchLogic.isValidBranchName(name);
export const isValidBranchNamePattern = (pattern: string): boolean =>
  branchLogic.isValidPattern(pattern);
export const normalizeBranchNamePattern = (raw: unknown, fb: string): string =>
  branchLogic.normalizePattern(raw, fb);
export const expandBranchNamePattern = (pattern: string, num: number): string =>
  branchLogic.expandPattern(pattern, new IssueNumber(num)).getValue();

const optText = (v: string | undefined): TextVo | null =>
  v === undefined ? null : new TextVo(v);
const plainCacheDecision = (d: {
  cache: { getValue(): string };
  cacheDependencyPath: { getValue(): string };
}) => ({
  cache: d.cache.getValue(),
  cacheDependencyPath: d.cacheDependencyPath.getValue(),
});
/** 計画 DTO を平文化する（該当しない command / binDir は省略）。 */
const plainInstallPlan = (p: {
  action: { getValue(): string };
  command: { getValue(): string };
  binDir: { getValue(): string };
}) => ({
  action: p.action.getValue(),
  ...(p.command.getValue() ? { command: p.command.getValue() } : {}),
  ...(p.binDir.getValue() ? { binDir: p.binDir.getValue() } : {}),
});
export const resolvePackageManagerCache = (
  existsFn: (path: string) => boolean,
  packageManager?: string,
) =>
  plainCacheDecision(
    cacheLogic.resolvePackageManagerCache(
      LOCKFILES.filter((f) => existsFn(f)).map((f) => new TextVo(f)),
      packageManager === undefined ? null : new TextVo(packageManager),
    ),
  );
export const planClaudeCliInstall = (
  input: Parameters<ICacheLogic["planClaudeCliInstall"]>[0],
) => plainInstallPlan(cacheLogic.planClaudeCliInstall(input));
export const formatIsoWeekBucket = (date?: Date): string =>
  cacheLogic.formatIsoWeekBucket(date);
export const resolvePackageManagerStorePaths = (
  manager: "pnpm" | "yarn" | "npm",
  options: {
    homeDir: string;
    platform?: string;
    npmCacheDir?: string;
    pnpmHome?: string;
  },
) =>
  cacheLogic
    .resolvePackageManagerStorePaths(new PackageManagerNameVo(manager), {
      homeDir: new TextVo(options.homeDir),
      platform: optText(options.platform),
      npmCacheDir: optText(options.npmCacheDir),
      pnpmHome: optText(options.pnpmHome),
    })
    .map((p) => p.getValue());
export const formatGitHubActionsOutputs = (
  outputs: Record<string, string>,
): string => outputPresenter.formatOutputs(outputs);
export function ensureClaudeCliInstalled(
  deps: {
    env?: NodeJS.ProcessEnv;
    isOnPath?: () => boolean;
    fileExists?: (p: string) => boolean;
    runCommand?: (cmd: string) => void;
  } = {},
): void {
  const env = deps.env ?? process.env,
    prefix = (env[CLAUDE_CLI_PREFIX_ENV] ?? "").trim();
  const plan = plainInstallPlan(
    cacheLogic.planClaudeCliInstall({
      claudeOnPath: deps.isOnPath ? deps.isOnPath() : false,
      prefix,
      cachedBinaryExists: Boolean(
        prefix &&
          (deps.fileExists
            ? deps.fileExists(`${prefix}/bin/claude`)
            : existsSync(`${prefix}/bin/claude`)),
      ),
      packageName: CLAUDE_CLI_NPM_PACKAGE,
    }),
  );
  if (plan.action === "install")
    (deps.runCommand ?? ((c: string) => new ShellExecutor().run(c)))(
      plan.command ?? "",
    );
  if (
    "binDir" in plan &&
    plan.binDir &&
    !(env.PATH ?? "").split(":").includes(plan.binDir)
  )
    env.PATH = `${plan.binDir}:${env.PATH ?? ""}`;
}

export const usesCorepackPackageManager = (pm?: string): boolean =>
  usesCorepack(pm);
export function buildPackageManagerSetupCommands(config: {
  packageManager?: string;
  commands: { setup?: string; install?: string };
}): string[] {
  const cmds: string[] = [];
  if (config.commands.setup?.trim()) cmds.push(config.commands.setup.trim());
  if (usesCorepack(config.packageManager))
    cmds.push(
      `npm install -g ${COREPACK_NPM_PACKAGE}`,
      "corepack enable",
      `corepack prepare "${String(config.packageManager)}" --activate`,
    );
  if (config.commands.install?.trim())
    cmds.push(config.commands.install.trim());
  return cmds;
}
const toVoCommands = (
  commands: Record<string, string | TextVo | undefined>,
): Partial<RepoCommandsDto> => {
  const out: Record<string, TextVo> = {};
  for (const [k, v] of Object.entries(commands))
    if (v !== undefined) out[k] = v instanceof TextVo ? v : new TextVo(v);
  return out as Partial<RepoCommandsDto>;
};

export function setupPackageManagerAndDeps(
  config: { packageManager?: string; commands: Record<string, string> },
  runFn?: (cmd: string, opts?: ShellOptions) => void,
): void {
  new ShellExecutor({ runFn }).setupPackageManager({
    packageManager: config.packageManager,
    commands: toVoCommands(config.commands),
  });
}
export function runQualityGates(
  config: { commands: Record<string, string> },
  runFn?: (cmd: string, opts?: ShellOptions) => void,
): void {
  new ShellExecutor({ runFn }).runQualityGates(toVoCommands(config.commands));
}

export const parseNumstat = (numstatOutput: string) =>
  diffGuardrailLogic.parseNumstat(numstatOutput).map((s) => ({
    filePath: s.filePath.getValue(),
    added: s.added.getValue(),
    deleted: s.deleted.getValue(),
  }));
export const globToRegExp = (glob: string): RegExp =>
  diffGuardrailLogic.globToRegExp(glob);
export const matchesAnyGlob = (
  filePath: string,
  globs: readonly string[],
): string[] => [
  ...diffGuardrailLogic.matchesAnyGlob(filePath, toTrimmedTextVoList(globs)),
];
export const detectTestDeletions = (rawDiffOutput: string): string[] => [
  ...diffGuardrailLogic.detectTestDeletions(rawDiffOutput),
];
export function evaluateDiffGuardrails({
  numstatOutput,
  rawDiffOutput = "",
  config = {},
}: {
  numstatOutput: string;
  rawDiffOutput?: string;
  config?: Record<string, unknown>;
}): GuardrailEvaluationView {
  const rawG = (config.guardrails ?? {}) as Record<string, unknown>,
    normG = configLogic.normalizeGuardrails(rawG);
  const res = diffGuardrailLogic.evaluate({
    numstatOutput,
    rawDiffOutput,
    guardrails: {
      ...normG,
      ...(Array.isArray(rawG.protectedGlobs)
        ? { protectedGlobs: toTrimmedTextVoList(rawG.protectedGlobs) }
        : {}),
    },
  });
  return {
    passed: res.passed.getValue(),
    changedFilesCount: res.changedFilesCount.getValue(),
    totalLinesChanged: res.totalLinesChanged.getValue(),
    changedFiles: res.changedFiles.map((f) => f.getValue()),
    violations: res.violations.map((v) => v.getValue()),
  };
}

export const extractJsonFromModelOutput = <T = Record<string, unknown>>(
  rawStdout: string,
): T => claudeRepo.extractJson<T>(rawStdout);
const toOidcVo = (
  oidc?: OidcConfigDto | Partial<AnthropicOidcPlain> | null,
): OidcConfigDto | undefined =>
  oidc instanceof AnthropicOidcVo
    ? oidc
    : oidc
      ? AnthropicOidcVo.fromPartial(oidc)
      : undefined;

export const resolveAnthropicAuth = (
  env: NodeJS.ProcessEnv,
  configOidc?: OidcConfigDto | Partial<AnthropicOidcPlain>,
) => {
  const r = oidcAuth.resolveAuth(env, toOidcVo(configOidc));
  return r.mode.equals(AnthropicAuthModeVo.Oidc) && r.oidc
    ? { mode: "oidc" as const, oidc: r.oidc.toPlain() }
    : { mode: "api-key" as const, apiKey: r.apiKey?.getValue() ?? "" };
};
export const writeOidcFederationProfile = (
  baseDir: string,
  oidc: OidcConfigDto | AnthropicOidcPlain,
): string =>
  oidcAuth.writeFederationProfile(
    baseDir,
    oidc instanceof AnthropicOidcVo ? oidc : AnthropicOidcVo.fromPlain(oidc),
  );

export const renderTemplateString = (
  tpl: string,
  vars?: TemplateVariables,
): string => templateRenderer.renderTemplateString(tpl, vars);
export const renderPrompt = (file: string, vars?: TemplateVariables): string =>
  templateRenderer.renderPrompt(file, vars);
export const renderMarkdownTemplate = (
  file: string,
  vars?: TemplateVariables,
): string => templateRenderer.renderMarkdownTemplate(file, vars);
export const renderMarkdownTemplateWithOverride = (
  builtin: string,
  overridePath: string | null | undefined,
  vars?: TemplateVariables,
  opts?: { repoRoot?: string },
): string =>
  templateRenderer.renderMarkdownTemplateWithOverride(
    builtin,
    overridePath,
    vars,
    opts,
  );
export const resolveRepoTemplatePath = (
  relPath: string | null | undefined,
  repoRoot: string = process.cwd(),
): string | null => resolveSafeFilePath(repoRoot, relPath);
export const upsertPullRequestSection = (
  body: string,
  url: string,
  prTitle?: string,
  prNumber?: number,
): string =>
  issuePresenter.upsertPullRequestSection(body, url, prTitle, prNumber);
export const upsertChildPullRequestLink = (
  body: string,
  childIssueNumber: number,
  url: string,
  prTitle?: string,
  prNumber?: number,
): string =>
  issuePresenter.upsertChildPullRequestLink(
    body,
    childIssueNumber,
    url,
    prTitle,
    prNumber,
  );
export const extractUncheckedChecklistItems = (md: string) =>
  issuePresenter.extractUncheckedChecklist(md).map((item) => ({
    index: item.index.getValue(),
    text: item.text.getValue(),
    details: item.details.getValue(),
  }));
export const applyVerifiedChecklistIndices = (
  md: string,
  indices: number[],
): string => issuePresenter.applyVerifiedChecklist(md, indices);
export const formatGitHubNoreplyIdentity = ({
  id,
  login,
}: {
  id?: number | null;
  login: string;
}) => ({
  name: login,
  email:
    typeof id === "number" && id > 0
      ? `${id}+${login}@users.noreply.github.com`
      : `${login}@users.noreply.github.com`,
});

export const renderPullRequestTitle = (
  tpl: string | null | undefined,
  vars: {
    ISSUE_NUMBER: number;
    ISSUE_TITLE: string;
    HEAD_BRANCH?: string;
    BASE_BRANCH?: string;
  },
  fb: string,
): string => prPresenter.renderTitle(tpl, vars, fb);
export const ensureLinkedIssueReference = (
  body: string | null | undefined,
  issueNumber: number,
  keyword: "Refs" | "Closes" = "Refs",
  issueKeyPrefix?: string,
  issueTitle?: string,
): string =>
  prPresenter.ensureLinkedIssueReference(
    String(body ?? ""),
    new IssueNumber(issueNumber),
    keyword,
    issueKeyPrefix,
    issueTitle,
  );
export function extractProjectOverview(
  body: string | null | undefined,
  maxChars: number = PROJECT_OVERVIEW_MAX_CHARS,
): string {
  const cleaned = String(body ?? "")
      .replace(/\r\n?/g, "\n")
      .replace(/<!--[\s\S]*?-->/g, ""),
    lines = cleaned.split("\n");
  const h = lines.findIndex((l) =>
    /^##\s+(?:\d+\.\s*)?概要(?:・目的)?\s*$/.test(l.trim()),
  );
  let sec = cleaned;
  if (h >= 0) {
    const rest = lines.slice(h + 1),
      end = rest.findIndex((l) => /^#{1,2}\s/.test(l.trim()));
    sec = (end >= 0 ? rest.slice(0, end) : rest).join("\n");
  }
  const secLines = sec.split("\n");
  let i = 0;
  while (i < secLines.length && secLines[i].trim() === "") i++;
  if (i < secLines.length && secLines[i].trim().startsWith("|"))
    while (i < secLines.length && secLines[i].trim().startsWith("|")) i++;
  const text = secLines.slice(i).join("\n").trim(),
    chars = Array.from(text);
  return !text
    ? "(概要なし)"
    : chars.length <= maxChars
      ? text
      : `${chars
          .slice(0, maxChars - 1)
          .join("")
          .trimEnd()}…`;
}
export function formatSubIssueList(
  subIssues?: ReadonlyArray<{ number: number; title?: string | null }> | null,
): string {
  const items = [...(subIssues ?? [])].sort((a, b) => a.number - b.number);
  return items.length === 0
    ? "(子 Issue なし)"
    : items
        .map((s) => {
          const t = String(s.title ?? "")
            .replace(/\s+/g, " ")
            .trim();
          return t ? `- Refs #${s.number} ${t}` : `- Refs #${s.number}`;
        })
        .join("\n");
}
export const buildProjectIntegrationPrVariables = (inp: {
  parentNumber: number;
  parentTitle?: string | null;
  parentBody?: string | null;
  subIssues?: ReadonlyArray<{ number: number; title?: string | null }> | null;
  headBranch: string;
  baseBranch: string;
  overviewMaxChars?: number;
}) => {
  const cleanTitle = String(inp.parentTitle ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return {
    ISSUE_NUMBER: inp.parentNumber,
    ISSUE_TITLE: cleanTitle,
    ISSUE_REFERENCE: cleanTitle
      ? `Closes #${inp.parentNumber} ${cleanTitle}`
      : `Closes #${inp.parentNumber}`,
    PROJECT_OVERVIEW: extractProjectOverview(
      inp.parentBody,
      inp.overviewMaxChars ?? PROJECT_OVERVIEW_MAX_CHARS,
    ),
    SUB_ISSUE_LIST: formatSubIssueList(inp.subIssues),
    HEAD_BRANCH: inp.headBranch,
    BASE_BRANCH: inp.baseBranch,
  };
};
export const formatProjectIntegrationPrLine = (
  pr?: {
    number: number;
    html_url?: string | null;
    htmlUrl?: string | null;
    title?: string | null;
  } | null,
): string =>
  issuePresenter.formatProjectIntegrationPrLine(
    pr
      ? {
          number: pr.number,
          htmlUrl: pr.htmlUrl ?? pr.html_url,
          title: pr.title,
        }
      : null,
  );
export function upsertProjectIntegrationPrLine(
  body: string | null | undefined,
  line: string,
): string {
  const refsMatch = line.match(/Refs\s+#(\d+)(?:[ \t]+([^\r\n]+))?/),
    linkMatch = !refsMatch ? line.match(/\[#(\d+)\]\(([^)]+)\)/) : null,
    bulletUrlMatch =
      !refsMatch && !linkMatch
        ? line.match(/(?:^|\r?\n)-\s+(?:[^:\r\n]+:\s+)?(https?:\/\/\S+)/)
        : null,
    numMatch =
      !refsMatch && !linkMatch && !bulletUrlMatch
        ? line.match(/(?:^|\s|-|:)#(\d+)\b/)
        : null,
    pr = refsMatch
      ? {
          number: Number(refsMatch[1]),
          ...(refsMatch[2]?.trim() ? { title: refsMatch[2].trim() } : {}),
        }
      : linkMatch
        ? { number: Number(linkMatch[1]), htmlUrl: linkMatch[2] }
        : bulletUrlMatch
          ? {
              number: Number(
                /\/(?:pull|pr)\/(\d+)(?:[/?#]|$)/.exec(
                  bulletUrlMatch[1],
                )?.[1] ?? 1,
              ),
              htmlUrl: bulletUrlMatch[1],
            }
          : numMatch
            ? { number: Number(numMatch[1]), htmlUrl: null }
            : null;
  return issuePresenter.upsertProjectIntegrationPrLine(String(body ?? ""), pr);
}
export function isProjectIntegrationPrLinePending(
  body: string | null | undefined,
): boolean {
  const placeholder = formatProjectIntegrationPrLine(),
    lines = String(body ?? "")
      .replace(/\r\n/g, "\n")
      .split("\n");
  let inFence = false,
    found = false,
    pending = false,
    i = 0;
  while (i < lines.length) {
    const l = lines[i] ?? "";
    if (/^\s*(`{3,}|~{3,})/.test(l)) {
      inFence = !inFence;
      i += 1;
      continue;
    }
    if (!inFence && !/^\s*>/.test(l)) {
      if (l.trim() === "<!-- toheros:pr-section:start -->") {
        let end = i + 1;
        while (
          end < lines.length &&
          (lines[end] ?? "").trim() !== "<!-- toheros:pr-section:end -->"
        )
          end += 1;
        if (end < lines.length) {
          found = true;
          const chunk = lines
            .slice(i, end + 1)
            .join("\n")
            .trimEnd();
          if (
            chunk === placeholder ||
            chunk.includes("未作成") ||
            /\bpending\b/i.test(chunk)
          )
            pending = true;
          i = end + 1;
          continue;
        }
      }
      if (l.trim() === "<!-- toheros:project-integration-pr -->") {
        found = true;
        let end = i + 1;
        if (
          end < lines.length &&
          /^##\s+Pull\s+Request\s*$/i.test((lines[end] ?? "").trim())
        ) {
          end += 1;
          while (end < lines.length && (lines[end] ?? "").trim() === "")
            end += 1;
          while (end < lines.length && /^\s*-\s+/.test(lines[end] ?? ""))
            end += 1;
        }
        const chunk = lines.slice(i, end).join("\n").trimEnd();
        if (
          chunk === placeholder ||
          chunk.includes("未作成") ||
          /\bpending\b/i.test(chunk)
        )
          pending = true;
        i = end;
        continue;
      }
      if (l.trimEnd().endsWith("<!-- toheros:project-integration-pr -->")) {
        found = true;
        if (l.includes("未作成") || /\bpending\b/i.test(l)) pending = true;
      }
    }
    i += 1;
  }
  return !found || pending;
}

export const hasSpecMarker = (body?: string | null): boolean =>
  String(body ?? "").includes(SPEC_GENERATED_MARKER);
export const hasProjectDecomposedMarker = (body?: string | null): boolean =>
  String(body ?? "").includes(PROJECT_DECOMPOSED_MARKER);
export const extractLinkedIssueNumber = (text?: string | null): number | null =>
  releasePromotionLogic.extractLinkedIssueNumber(text)?.getValue() ?? null;
export const evaluateSpecInitialStatus = (
  _spec?: unknown,
): "backlog" | "wait" =>
  riskLogic.evaluateSpecInitialStatus().getValue() as "backlog" | "wait";
export const hasAiLabel = (
  labels: string[] = [],
  aiLabel: string = DEFAULT_AI_LABEL,
): boolean =>
  riskLogic.hasLabel(
    toLabelNameList(labels),
    toLabelNameOrDefault(aiLabel, DEFAULT_AI_LABEL),
  );
export const hasHumanDecisionRequiredLabel = (labels: string[] = []): boolean =>
  riskLogic.hasHumanDecisionRequiredLabel(toLabelNameList(labels));
export const isAiAllowedRiskMatrix = (
  imp?: RiskLevel | null,
  sev?: RiskLevel | null,
  matrix?: Record<string, unknown>,
): boolean =>
  Boolean(
    imp &&
      sev &&
      riskLogic.isAllowedInMatrix(
        riskLogic.normalizeImpact(imp),
        riskLogic.normalizeSeverity(sev),
        matrix ? configLogic.normalizeRiskMatrix(matrix) : undefined,
      ),
  );
export const formatAllowedRiskCells = (
  matrix?: Record<string, unknown>,
): string =>
  riskLogic.formatAllowedRiskCells(
    matrix ? configLogic.normalizeRiskMatrix(matrix) : undefined,
  );

export function evaluateImplementationEligibility(
  labels: string[] = [],
  aiLabel: string = DEFAULT_AI_LABEL,
  opts: {
    riskMatrix?: Record<string, unknown>;
    gate1?: Record<string, unknown>;
  } = {},
) {
  const res = riskLogic.evaluateGate1({
    labels: toLabelNameList(labels),
    aiLabel: toLabelNameOrDefault(aiLabel, DEFAULT_AI_LABEL),
    guardrails: configLogic.normalizeGuardrails({
      gate1: {
        ...(opts.riskMatrix ? { riskMatrix: opts.riskMatrix } : {}),
        ...opts.gate1,
      },
    }),
  });
  return {
    eligible: res.eligible,
    skipWithoutEscalation: res.skipWithoutEscalation,
    nextStatusOnReject: (res.nextStatusOnReject?.getValue() ?? null) as
      | "wait"
      | null,
    reason: res.reason,
  };
}
export function evaluateReviewGateVerdict({
  guardrailResult,
  aiJudgeResult,
  riskMatrix,
  gate2,
}: {
  guardrailResult: { passed: boolean };
  aiJudgeResult: AiJudgeResultInputDto;
  riskMatrix?: Record<string, unknown>;
  gate2?: Record<string, unknown>;
}) {
  const v = riskLogic.evaluateGate2({
    guardrailResult: { passed: new FlagVo(guardrailResult.passed) },
    aiJudgeResult,
    guardrails: configLogic.normalizeGuardrails({
      gate2: { ...(riskMatrix ? { riskMatrix } : {}), ...gate2 },
    }),
  });
  return {
    eligible: v.eligible.getValue(),
    nextIssueStatusKey: v.nextStatus.getValue() as "inreview" | "wait",
    impact: v.impact.getValue(),
    severity: v.severity.getValue(),
    specAligned: v.specAligned.getValue(),
    hardPassed: v.hardPassed.getValue(),
    verdictHeader: v.verdictHeader.getValue(),
    nextStepGuide: v.nextStepGuide.getValue(),
  };
}
export const evaluateReleasePromotion = ({
  prState,
  labelNames = [],
  linkedIssueLabels = [],
  aiLabel = DEFAULT_AI_LABEL,
}: {
  prState: string;
  labelNames?: string[];
  linkedIssueLabels?: string[];
  aiLabel?: string;
}) => {
  const r = releasePromotionLogic.evaluateReleasePromotion({
    issueNumber: new IssueNumber(1),
    prState: toItemStateVo(prState),
    prLabels: toLabelNameList(labelNames),
    linkedIssueLabels: toLabelNameList(linkedIssueLabels),
    aiLabel: toLabelNameOrDefault(aiLabel, DEFAULT_AI_LABEL),
  });
  return {
    shouldPromote: r.shouldPromote.getValue(),
    escalateToWait: r.escalateToWait.getValue(),
    reason: r.reason.getValue(),
  };
};
export const evaluateReviewRevisionEligibility = ({
  prState,
  prLabels = [],
  linkedIssueLabels = [],
  reviews = [],
  inlineComments = [],
  targetReviewId,
  maxReviewIterations = DEFAULT_MAX_REVIEW_ITERATIONS,
  aiLabel = DEFAULT_AI_LABEL,
}: {
  prState: string;
  prLabels?: string[];
  linkedIssueLabels?: string[];
  reviews?: GitHubPullRequestReview[];
  inlineComments?: GitHubPullRequestReviewComment[];
  targetReviewId?: number | null;
  maxReviewIterations?: number;
  aiLabel?: string;
}) => {
  const r = revisionLogic.evaluateReviewRevision({
    prState: toItemStateVo(prState),
    prLabels: toLabelNameList(prLabels),
    linkedIssueLabels: toLabelNameList(linkedIssueLabels),
    reviews: reviews.map(toVoReview),
    inlineComments: inlineComments.map(toVoReviewComment),
    targetReviewId: toCountVoOrNull(targetReviewId),
    maxReviewIterations: toPositiveIntVoOrNull(maxReviewIterations),
    aiLabel: toLabelNameOrDefault(aiLabel, DEFAULT_AI_LABEL),
  });
  return {
    shouldRevise: r.shouldRevise,
    escalateToWait: r.escalateToWait,
    iteration: r.iteration,
    maxIterations: r.maxIterations,
    reason: r.reason,
  };
};
export const evaluateDiscoveryQuota = (inp: {
  loopConfig?: {
    enabled?: boolean;
    maxOpenAiBacklogIssues?: number;
    focusAreas?: string[];
  };
  openAiBacklogCount?: number;
}) =>
  discoveryLogic.evaluateDiscoveryQuota({
    loopConfig: {
      enabled:
        inp.loopConfig?.enabled !== undefined
          ? toFlagVo(inp.loopConfig.enabled, true)
          : undefined,
      maxOpenAiBacklogIssues: toCountVoOrNull(
        inp.loopConfig && "maxOpenAiBacklogIssues" in inp.loopConfig
          ? inp.loopConfig.maxOpenAiBacklogIssues
          : DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
      ),
      focusAreas: inp.loopConfig?.focusAreas
        ? toTrimmedTextVoList(inp.loopConfig.focusAreas)
        : undefined,
    },
    openAiBacklogCount: toCountVo(inp.openAiBacklogCount ?? 0),
  });
export const evaluateMergeConflictAction = (inp: {
  mergeable?: boolean | null;
  mergeableState?: string | null;
  autoRebaseOnConflict?: boolean;
}) => {
  const d = releasePromotionLogic.evaluateMergeConflictAction({
    mergeable: inp.mergeable,
    mergeableState: inp.mergeableState,
    autoRebaseOnConflict: toFlagVo(
      inp.autoRebaseOnConflict,
      DEFAULT_AUTO_REBASE_ON_CONFLICT,
    ),
  });
  return { action: d.action.getValue(), reason: d.reason.getValue() };
};
export const canAttemptAiConflictResolution = (inp: {
  conflictedFiles: string[];
  protectedGlobs?: string[];
  hasAnthropicAuth: boolean;
}) =>
  releasePromotionLogic.canAttemptAiConflictResolution({
    conflictedFiles: inp.conflictedFiles,
    protectedGlobs: toTrimmedTextVoList(inp.protectedGlobs),
    hasAnthropicAuth: inp.hasAnthropicAuth,
  });
export const hasUnresolvedConflictMarkers = (content: string): boolean =>
  releasePromotionLogic.hasUnresolvedConflictMarkers(content);

export const stripHtmlComments = (t?: string | null): string =>
  String(t ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!--[\s\S]*$/, "");
export const isIssueBodyEmptyOrCommentsOnly = (body?: string | null): boolean =>
  riskLogic.isIssueBodyEmptyOrCommentsOnly(toOptionalBodyVo(body));
export const shouldDeferBlankIssueSpec = (inp: {
  needsHumanDecision?: boolean | null;
  issueBody?: string | null;
}): boolean =>
  riskLogic.shouldDeferBlankIssueSpec({
    needsHumanDecision: inp.needsHumanDecision === true,
    issueBody: toOptionalBodyVo(inp.issueBody),
  });
export const shouldDeferBlankIssueSpecOnWait = (inp: {
  targetStatusKey: "backlog" | "wait";
  issueBody?: string | null;
}): boolean =>
  inp.targetStatusKey === "wait" &&
  riskLogic.isIssueBodyEmptyOrCommentsOnly(toOptionalBodyVo(inp.issueBody));
export const buildBlankIssueWaitComment = ({
  decisionReason,
  aiLabel,
  impact,
  severity,
}: {
  decisionReason?: string | null;
  aiLabel: string;
  impact: RiskLevel;
  severity: RiskLevel;
}): string =>
  `⚠️ **人間の判断が必要です（Status: \`Backlog\`）**: タイトルのみの Issue のため本文は変更せず、Status は **\`Backlog\`** のまま \`${LABEL_HUMAN_DECISION_REQUIRED}\` ラベルを付与しました。\n\n**確認事項**: ${String(decisionReason ?? "").trim() || "Issue 本文が未記載のため、仕様確定にあたり人間の要件補足・設計判断が必要です。"}\n\n- 初期 Impact: **${impact}** / 初期 Severity: **${severity}**\n- 対応方法: 本文またはコメントで方針を追記し \`${LABEL_HUMAN_DECISION_REQUIRED}\` を外した上で \`${aiLabel}\` と \`status:ready\` を付与してください。`;

export const isProjectIssue = (inp: {
  currentLabels?: string[];
  issueEvents?: GitHubIssueEvent[];
  hasParent?: boolean;
  subIssueCount?: number;
}): boolean =>
  parentAggregationLogic.isProjectIssue({
    ...inp,
    currentLabels: toLabelNameList(inp.currentLabels),
    issueEvents: inp.issueEvents?.map(toVoEvent),
  });
export const resolveTerminalStatusKey = (inp: {
  currentLabels?: string[];
  issueEvents?: GitHubIssueEvent[];
  hasParent?: boolean;
  subIssueCount?: number;
}): "release" | "done" =>
  parentAggregationLogic
    .resolveTerminalStatus({
      ...inp,
      currentLabels: toLabelNameList(inp.currentLabels),
      issueEvents: inp.issueEvents?.map(toVoEvent),
    })
    .getValue() as "release" | "done";
export const evaluateParentProjectCompletion = (inp: {
  parentState: string;
  parentLabels?: string[];
  parentEvents?: GitHubIssueEvent[];
  subIssues?: Array<{
    number: number;
    state?: string;
    labels: string[];
    repository?: string;
  }>;
}) =>
  parentAggregationLogic.evaluateParentProjectCompletion({
    parentState: toItemStateVo(inp.parentState),
    parentLabels: toLabelNameList(inp.parentLabels),
    parentEvents: inp.parentEvents?.map(toVoEvent),
    subIssues: (inp.subIssues ?? []).map((s) => ({
      issueNumber: new IssueNumber(s.number),
      labels: toLabelNameList(s.labels),
      state: toOptionalItemStateVo(s.state),
      repository: toOptionalRepositorySlug(s.repository),
    })),
  });
export const buildProjectBaseBranchName = (
  parentIssueNumber: number,
  pattern: string = DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
): string =>
  branchNamingLogic
    .buildProjectBaseBranch(
      new IssueNumber(parentIssueNumber),
      toOptionalBranchPatternVo(pattern) ?? undefined,
    )
    .getValue();
export const buildIssueBranchName = (inp: {
  issueNumber: number;
  hasParentProject: boolean;
  branches?: { projectBase?: string; issue?: string; childIssue?: string };
}): string =>
  branchNamingLogic
    .buildIssueWorkingBranch({
      issueNumber: new IssueNumber(inp.issueNumber),
      hasParentProject: inp.hasParentProject,
      branches: inp.branches
        ? {
            projectBase:
              toOptionalBranchPatternVo(inp.branches.projectBase) ?? undefined,
            issue: toOptionalBranchPatternVo(inp.branches.issue) ?? undefined,
            childIssue:
              toOptionalBranchPatternVo(inp.branches.childIssue) ?? undefined,
          }
        : undefined,
    })
    .getValue();
export function resolveImplementationBaseBranch(inp: {
  defaultBranch: string;
  parentIssueNumber?: number | null;
  parentLabels?: string[];
  parentEvents?: GitHubIssueEvent[];
  projectBranchExists?: boolean;
  projectBranchPattern?: string;
  parentInDifferentRepository?: boolean;
}) {
  const pNum = toOptionalIssueNumber(inp.parentIssueNumber);
  const r = branchNamingLogic.resolveImplementationBaseBranch({
    defaultBranch: new BranchName(inp.defaultBranch),
    parentIssueNumber: pNum,
    parentLabels: toLabelNameList(inp.parentLabels),
    parentEvents: inp.parentEvents?.map(toVoEvent),
    projectBranchExists: inp.projectBranchExists,
    projectBranchPattern:
      toOptionalBranchPatternVo(inp.projectBranchPattern) ?? undefined,
    parentInDifferentRepository: inp.parentInDifferentRepository,
  });
  return {
    baseBranch: r.baseBranch.getValue(),
    isProjectBranch: r.isProjectBranch,
    reason: r.reason,
  };
}
export const shouldExplicitlyCloseLinkedIssueAfterMerge = (inp: {
  baseBranch: string;
  defaultBranch: string;
}): boolean =>
  releasePromotionLogic.shouldExplicitlyCloseLinkedIssueAfterMerge({
    baseBranch: new BranchName(inp.baseBranch),
    defaultBranch: new BranchName(inp.defaultBranch),
  });
export const evaluateProjectIntegrationAction = (inp: {
  projectBranchExists: boolean;
  existingIntegrationPrNumber?: number | null;
  completeWithoutIntegrationBranch?: boolean;
}) => {
  const d = parentAggregationLogic.evaluateProjectIntegrationAction({
    projectBranchExists: inp.projectBranchExists,
    completeWithoutIntegrationBranch: inp.completeWithoutIntegrationBranch,
    existingIntegrationPrNumber:
      typeof inp.existingIntegrationPrNumber === "number"
        ? new PullRequestNumber(inp.existingIntegrationPrNumber)
        : null,
  });
  return { action: d.action.getValue(), reason: d.reason.getValue() };
};
export const formatProjectBranchNote = ({
  projectBranch,
  baseBranch,
}: {
  projectBranch: string;
  baseBranch: string;
}): string =>
  `統合ブランチ: \`${projectBranch}\`（base: \`${baseBranch}\`）— 子 Issue の PR はこのブランチ向けに作成されます。`;
export function formatPullRequestBaseBranchNote({
  decision,
  parentIssueNumber,
}: {
  decision: { baseBranch: string; isProjectBranch: boolean };
  parentIssueNumber?: number | null;
}): string {
  return decision.isProjectBranch &&
    typeof parentIssueNumber === "number" &&
    Number.isInteger(parentIssueNumber) &&
    parentIssueNumber > 0
    ? `\n\n> 🔀 親 Project #${parentIssueNumber} の統合ブランチ向け PR です（base: \`${decision.baseBranch}\`）。`
    : "";
}

export const evaluateProjectDecompositionEligibility = (inp: {
  issueState: Parameters<typeof toItemStateVo>[0];
  issueBody?: string | BodyVo | null;
  currentLabels?: readonly (LabelName | string)[];
  issueEvents?: GitHubIssueEvent[];
  triggerLabel?: LabelName | string | null;
  aiLabel?: LabelName | string;
  hasParent?: boolean;
  existingSubIssueCount?: number;
  parentInDifferentRepository?: boolean;
}) =>
  decompositionLogic.evaluateDecompositionEligibility({
    issueState: toItemStateVo(inp.issueState),
    issueBody: toOptionalBodyVo(inp.issueBody),
    currentLabels: toLabelNameList(inp.currentLabels),
    issueEvents: inp.issueEvents?.map(toVoEvent),
    triggerLabel: toOptionalLabelName(inp.triggerLabel),
    ...(inp.aiLabel !== undefined
      ? { aiLabel: toLabelNameOrDefault(inp.aiLabel, DEFAULT_AI_LABEL) }
      : {}),
    hasParent: inp.hasParent,
    existingSubIssueCount: inp.existingSubIssueCount,
    parentInDifferentRepository: inp.parentInDifferentRepository,
  });
export function evaluateSpecWriterEligibility(inp: {
  issueBody?: string | null;
  currentLabels?: string[];
  issueEvents?: GitHubIssueEvent[];
  hasParent?: boolean;
  subIssueCount?: number;
}) {
  const labels = inp.currentLabels ?? [],
    r = riskLogic.evaluateSpecWriteEligibility({
      eventAction: "opened",
      issueState: toItemStateVo("open"),
      issueBody: toOptionalBodyVo(inp.issueBody),
      currentLabels: toLabelNameList(labels),
      issueEvents: inp.issueEvents?.map(toVoEvent),
      hasParent: inp.hasParent,
      subIssueCount: inp.subIssueCount,
    });
  return {
    eligible: r.eligible,
    syncProjectBoard: r.syncProjectBoard,
    syncBacklogIfUnlabeled:
      !inp.hasParent &&
      !labels.some((l) =>
        String(l).trim().toLowerCase().startsWith(LABEL_PREFIX_STATUS),
      ),
    reason: r.reason,
  };
}
export function evaluateSpecWriteEligibility(inp: {
  eventAction: string;
  issueState: Parameters<typeof toItemStateVo>[0];
  issueBody?: string | BodyVo | null;
  currentLabels?: readonly (LabelName | string)[];
  issueEvents?: GitHubIssueEvent[];
  aiLabel?: LabelName | string;
  hasParent?: boolean;
  subIssueCount?: number;
  parentInDifferentRepository?: boolean;
  locale?: SupportedLocale;
}) {
  const r = riskLogic.evaluateSpecWriteEligibility({
    eventAction: inp.eventAction,
    issueState: toItemStateVo(inp.issueState),
    issueBody: toOptionalBodyVo(inp.issueBody),
    currentLabels: toLabelNameList(inp.currentLabels),
    issueEvents: inp.issueEvents?.map(toVoEvent),
    ...(inp.aiLabel !== undefined
      ? { aiLabel: toLabelNameOrDefault(inp.aiLabel, DEFAULT_AI_LABEL) }
      : {}),
    hasParent: inp.hasParent,
    subIssueCount: inp.subIssueCount,
    parentInDifferentRepository: inp.parentInDifferentRepository,
    locale: inp.locale,
  });
  return {
    eligible: r.eligible,
    effectiveStatusKey: (r.effectiveStatus?.getValue() ?? "") as
      | KanbanStatusKey
      | "",
    reason: r.reason,
  };
}
export function normalizeDecomposedChildTask(
  task: RawChildTaskInputDto,
  riskMatrix?: Record<string, unknown>,
) {
  const r = decompositionLogic.normalizeDecomposedChildTask(
    task,
    riskMatrix ? configLogic.normalizeRiskMatrix(riskMatrix) : undefined,
  );
  return {
    title: r.title.getValue(),
    impact: r.impact.getValue(),
    severity: r.severity.getValue(),
    aiEligible: r.aiEligible.getValue(),
    initialStatusKey: r.initialStatus.getValue() as "backlog" | "wait",
  };
}
export function resolveKanbanSyncIntent(inp: {
  eventAction: string;
  triggerLabel?: LabelName | string | null;
  currentLabels: readonly (LabelName | string)[];
  issueEvents?: GitHubIssueEvent[];
  hasParent?: boolean;
  subIssueCount?: number;
  parentInDifferentRepository?: boolean;
  linkedPullRequestMerged?: boolean;
  aiLabel?: string;
}) {
  const r = kanbanLogic.resolveKanbanSyncIntent({
    eventAction: inp.eventAction,
    triggerLabel: toOptionalLabelName(inp.triggerLabel),
    currentLabels: toLabelNameList(inp.currentLabels),
    issueEvents: inp.issueEvents?.map(toVoEvent),
    hasParent: inp.hasParent,
    subIssueCount: inp.subIssueCount,
    parentInDifferentRepository: inp.parentInDifferentRepository,
    linkedPullRequestMerged: inp.linkedPullRequestMerged,
  });
  return {
    shouldSync: r.shouldSync,
    statusKey: (r.status?.getValue() ?? "") as KanbanStatusKey | "",
    impact: (r.impact?.getValue() ?? "") as RiskLevel | "",
    severity: (r.severity?.getValue() ?? "") as RiskLevel | "",
    reason: r.reason,
  };
}

export const isBotLogin = (
  login?: string | null,
  userType?: string | null,
): boolean =>
  kanbanLogic.isBotLogin(
    toOptionalTextVo(login),
    toOptionalClientActorTypeVo(userType),
  );
export const isAutomatedSystemComment = (body?: string | null): boolean =>
  kanbanLogic.isAutomatedSystemComment(body);
export const formatHumanIssueComments = (
  comments: GitHubComment[] = [],
  maxTotalChars?: number,
): string =>
  kanbanLogic.formatHumanIssueComments(
    comments.map(toVoComment),
    maxTotalChars,
  );
export const formatPullRequestReviewFeedback = (inp: {
  readonly reviews?: readonly GitHubPullRequestReview[];
  readonly inlineComments?: readonly GitHubPullRequestReviewComment[];
  readonly targetReviewId?: number | null;
  readonly locale?: SupportedLocale;
}): string =>
  revisionLogic.formatReviewFeedback({
    reviews: inp.reviews?.map(toVoReview),
    inlineComments: inp.inlineComments?.map(toVoReviewComment),
    targetReviewId: toCountVoOrNull(inp.targetReviewId),
    locale: inp.locale,
  });
export const selectRevisionReplyTargetComments = (
  inlineComments: GitHubPullRequestReviewComment[] = [],
  targetReviewId?: number | null,
): GitHubPullRequestReviewComment[] => {
  const selectedIds = new Set(
    revisionLogic
      .selectRevisionReplyTargetComments(
        inlineComments.map(toVoReviewComment),
        toCountVoOrNull(targetReviewId),
      )
      .map((c) => c.id.getValue()),
  );
  return inlineComments.filter((c) => selectedIds.has(c.id));
};
export const sanitizeRevisionReplies = (
  replies: unknown,
  allowedIds: Iterable<number>,
): { comment_id: number; reply: string }[] =>
  revisionLogic.sanitizeRevisionReplies(replies, allowedIds).map((r) => ({
    comment_id: r.commentId.getValue(),
    reply: r.reply.getValue(),
  }));
export const selectPendingRevisionReview = (inp: {
  reviews?: GitHubPullRequestReview[];
  prComments?: GitHubComment[];
  selfApp?: { id?: number; slug?: string } | null;
  checkRuns?: {
    name: string;
    externalId?: string;
    conclusion?: string;
    app?: { id?: number; slug?: string } | null;
  }[];
}): GitHubPullRequestReview | null => {
  const hit = revisionLogic.selectPendingRevisionReview({
    reviews: (inp.reviews ?? []).map(toVoReview),
    prComments: (inp.prComments ?? []).map(toVoComment),
    checkRuns: (inp.checkRuns ?? []).map((c) => ({
      name: new TextVo(c.name),
      externalId: c.externalId ? new TextVo(c.externalId) : null,
      conclusion: c.conclusion ? new TextVo(c.conclusion) : null,
      app: c.app
        ? {
            id: c.app.id === undefined ? null : new CountVo(c.app.id),
            slug: c.app.slug ? new TextVo(c.app.slug) : null,
          }
        : null,
    })),
    selfApp: inp.selfApp
      ? {
          id: inp.selfApp.id === undefined ? null : new CountVo(inp.selfApp.id),
          slug: inp.selfApp.slug ? new TextVo(inp.selfApp.slug) : null,
        }
      : null,
  });
  return hit
    ? ((inp.reviews ?? []).find((r) => r.id === hit.id.getValue()) ?? null)
    : null;
};
export const buildRevisionSummaryComment = (
  inp: Omit<
    Parameters<IRevisionLogic["buildRevisionSummaryComment"]>[0],
    "commitSha"
  > & {
    readonly commitSha: CommitSha | string;
  },
): string =>
  revisionLogic.buildRevisionSummaryComment({
    ...inp,
    commitSha:
      inp.commitSha instanceof CommitSha
        ? inp.commitSha
        : CommitSha.of(inp.commitSha),
  });

export async function postRevisionSummary(p: {
  gh: {
    commentIssue: (
      repo: string,
      prNumber: number,
      body: string,
    ) => Promise<void>;
    replyToPullRequestReviewComment: (
      repo: string,
      prNumber: number,
      id: number,
      body: string,
    ) => Promise<void>;
  };
  repo: string;
  prNumber: number;
  config: {
    language: string;
    anthropic: { oidc?: OidcConfigDto | Partial<AnthropicOidcPlain> };
  };
  targetReview?: GitHubPullRequestReview | null;
  targetReviewId?: number | null;
  inlineComments: GitHubPullRequestReviewComment[];
  reviewFeedbackMarkdown: string;
  iteration: number;
  maxIterations: number;
  resumedFromWait?: boolean;
  deps?: {
    shCapture?: (command: string) => string;
    runClaudeJson?: (prompt: string) => Promise<RevisionSummaryOutput>;
  };
}): Promise<void> {
  try {
    const capture =
      p.deps?.shCapture ?? ((cmd: string) => new ShellExecutor().capture(cmd));
    const commitSha = capture("git rev-parse HEAD").trim();
    const changedFiles = capture("git diff --name-only HEAD~1 HEAD")
      .split("\n")
      .map((f) => f.trim())
      .filter(Boolean);
    const replyTargets = selectRevisionReplyTargetComments(
      p.inlineComments,
      p.targetReview?.id ?? p.targetReviewId,
    );
    let output: RevisionSummaryOutput = {};
    try {
      const prompt = renderPrompt("revision-summarizer.md", {
        PR_NUMBER: p.prNumber,
        ITERATION: p.iteration,
        MAX_ITERATIONS: p.maxIterations,
        REVIEW_FEEDBACK_MARKDOWN: p.reviewFeedbackMarkdown || "(指摘本文なし)",
        REPLY_TARGET_COMMENTS_JSON: JSON.stringify(
          replyTargets.map((c) => ({
            id: c.id,
            path: c.path,
            line: c.line ?? c.original_line,
            body: c.body,
          })),
          null,
          2,
        ),
        REVISION_DIFF: capture("git diff HEAD~1 HEAD").slice(
          0,
          MAX_PROMPT_DIFF_CHARS,
        ),
        OUTPUT_LANGUAGE: p.config.language,
      });
      output =
        (await (p.deps?.runClaudeJson
          ? p.deps.runClaudeJson(prompt)
          : claudeRepo.runJson<RevisionSummaryOutput>({
              prompt: new TextVo(prompt),
              allowedTools: new TextVo(CLAUDE_TOOLS_JUDGE),
              maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS.REVISION_SUMMARIZER),
              oidcConfig: toOidcVo(p.config.anthropic.oidc),
            }))) ?? {};
    } catch {
      /* fallback summary */
    }
    await p.gh.commentIssue(
      p.repo,
      p.prNumber,
      buildRevisionSummaryComment({
        reviewerLogin: p.targetReview?.user?.login,
        reviewUrl: p.targetReview?.html_url,
        iteration: p.iteration,
        maxIterations: p.maxIterations,
        commitSha,
        summary: typeof output.summary === "string" ? output.summary : "",
        changedFiles,
        resumedFromWait: p.resumedFromWait,
      }),
    );
    for (const { comment_id: id, reply } of sanitizeRevisionReplies(
      output.replies,
      replyTargets.map((c) => c.id),
    )) {
      const rootId =
        replyTargets.find((c) => c.id === id)?.in_reply_to_id ?? id;
      await p.gh
        .replyToPullRequestReviewComment(p.repo, p.prNumber, rootId, reply)
        .catch(() => {});
    }
  } catch {
    /* best-effort */
  }
}
