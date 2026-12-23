import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_ROLE_KEYS,
  type ClaudeRoleKey,
  DEFAULT_AI_LABEL,
  DEFAULT_AUTO_REBASE_ON_CONFLICT,
  DEFAULT_ISSUE_BRANCH_PATTERN,
  DEFAULT_ISSUE_PR_TITLE_TEMPLATE,
  DEFAULT_MAX_CHANGED_FILES,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  DEFAULT_OUTPUT_LANGUAGE,
  DEFAULT_PACKAGE_MANAGER,
  DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
  DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN,
  DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN,
  DEFAULT_PROTECTED_GLOBS,
  DEFAULT_TRACKER_PROVIDER,
} from "../../../core/entities/constants/index.ts";
import type {
  AiLoopConfigDto,
  DiscoveredFromChildrenConfigDto,
  GuardrailsConfigDto,
  RepositoryHierarchyConfigDto,
  RepositoryLinkDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import {
  DEFAULT_LOCALE,
  localeToLanguageName,
  parseLocaleAlias,
  resolveLocale,
  type SupportedLocale,
} from "../../../core/entities/i18n/index.ts";
import {
  AnthropicConfigVo,
  AnthropicEffortsVo,
  AnthropicMaxBudgetUsdVo,
  AnthropicModelsVo,
  AnthropicOidcVo,
  BoardFieldsVo,
  BranchPatternsVo,
  CountVo,
  DEFAULT_GATE3_RISK_MATRIX_DTO,
  DEFAULT_RISK_MATRIX_DTO,
  DEFAULT_TAG_BRANCH_PATTERN,
  DisplayLocale,
  FlagVo,
  Gate1ConfigVo,
  Gate2ConfigVo,
  Gate3ConfigVo,
  type GuardrailsPlain,
  guardrailsToPlain,
  LabelName,
  PositiveIntVo,
  type PromptRepoConfigPlain,
  type PromptRepositoryLinkPlain,
  PullRequestTemplatesVo,
  type RepoCommandsPlain,
  RepoCommandsVo,
  type RepositoryHierarchyRoleValue,
  RepositoryHierarchyRoleVo,
  RepositorySlug,
  RISK_LEVEL_VALUES,
  RiskFloorVo,
  type RiskLevelValue,
  type RiskMatrixPlain,
  RiskMatrixVo,
  StatusOptionMapVo,
  TAG_BRANCH_VERSION_PLACEHOLDER,
  TagBranchPatternVo,
  TextVo,
  TitleVo,
  TRACKER_PROVIDER_VALUES,
  type TrackerProvider,
  TrackerProviderVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../interfaces/IBranchLogic.ts";
import type {
  IConfigLogic,
  NormalizeConfigOptions,
} from "../interfaces/IConfigLogic.ts";

const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const rec = (v: unknown): Readonly<Record<string, unknown>> =>
  isRec(v) ? v : {};
const str = (v: unknown, fb: string): string =>
  typeof v === "string" ? v : fb;
const trimmed = (v: unknown, fb: string): string =>
  typeof v === "string" ? v.trim() || fb : fb;
const bool = (v: unknown, fb: boolean): boolean =>
  typeof v === "boolean" ? v : fb;
const strArr = (v: unknown, fb: readonly string[]): readonly string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : fb;
const parseIntOpt = (v: unknown): number | undefined => {
  const n =
    typeof v === "number"
      ? v
      : typeof v === "string" && v.trim() !== ""
        ? Number(v.trim())
        : Number.NaN;
  return Number.isInteger(n) ? n : undefined;
};
// 正の整数（または正の整数を表す数値文字列）のみ受け付け、それ以外は null（自動検出）にフォールバックする
const positiveNumberOrNull = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
};

const positiveIntOrNull = (v: unknown): number | null => {
  const n = parseIntOpt(v);
  return n !== undefined && n >= 1 ? n : null;
};
const parseMaxLimit = (
  v: unknown,
): { valid: true; value: number | null } | { valid: false } => {
  if (v === null) return { valid: true, value: null };
  const n = parseIntOpt(v);
  return n !== undefined && n >= 0
    ? { valid: true, value: n === 0 ? null : n }
    : { valid: false };
};
// 0 は無制限（null）、不正値（文字列・負数等）は既定値へフォールバックする
const gate3Limit = (v: unknown, defaultLimit: number): number | null => {
  const p = parseMaxLimit(v);
  return p.valid ? p.value : defaultLimit;
};
const resolveGateLimits = (
  g1RawVal: unknown,
  g2RawVal: unknown,
  legacyRawVal: unknown,
  defaultLimit: number,
): { gate1: number | null; gate2: number | null } => {
  const g2Parsed = parseMaxLimit(g2RawVal),
    legParsed = parseMaxLimit(legacyRawVal),
    g2Max = g2Parsed.valid
      ? g2Parsed.value
      : legParsed.valid
        ? legParsed.value
        : defaultLimit,
    g1Parsed = parseMaxLimit(g1RawVal),
    rawG1 = g1Parsed.valid ? g1Parsed.value : g2Max,
    g1Max = g2Max !== null && (rawG1 === null || rawG1 > g2Max) ? g2Max : rawG1;
  return { gate1: g1Max, gate2: g2Max };
};

@injectable()
export class ConfigLogic implements IConfigLogic {
  constructor(
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
  ) {}

  parseConfigJson(
    text: string,
    sourcePath: string,
  ): Readonly<Record<string, unknown>> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e: unknown) {
      throw new Error(
        `Failed to parse config file "${sourcePath}": ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
    if (!isRec(parsed))
      throw new Error(
        `Invalid config file "${sourcePath}": root must be a JSON object`,
      );
    return parsed;
  }

  normalizeRiskMatrix(
    raw?: Readonly<Record<string, unknown>>,
    defaults: RiskMatrixDto | RiskMatrixPlain = DEFAULT_RISK_MATRIX_DTO,
  ): RiskMatrixDto {
    const s = rec(raw),
      base: RiskMatrixPlain =
        defaults instanceof RiskMatrixVo ? defaults.toPlain() : defaults,
      row = (k: "Low" | "Medium" | "High") => ({
        Low: bool(rec(s[k]).Low, base[k].Low),
        Medium: bool(rec(s[k]).Medium, base[k].Medium),
        High: bool(rec(s[k]).High, base[k].High),
      });
    return RiskMatrixVo.fromPlain({
      Low: row("Low"),
      Medium: row("Medium"),
      High: row("High"),
    });
  }

  normalizeMaxReviewIterations(raw: unknown): number {
    const n =
      typeof raw === "number"
        ? raw
        : typeof raw === "string" && raw.trim() !== ""
          ? Number(raw.trim())
          : Number.NaN;
    return Number.isInteger(n) && n >= 1 ? n : DEFAULT_MAX_REVIEW_ITERATIONS;
  }

  /**
   * `riskFloors` を正規化する。globs が空のエントリは除外する。
   * impact / severity は大文字小文字・前後空白を無視して解釈し、省略（undefined）は Low、
   * 解釈できない値は安全側の High にする。
   */
  private normalizeRiskFloors(raw: unknown): readonly RiskFloorVo[] {
    if (!Array.isArray(raw)) return [];
    const level = (v: unknown): RiskLevelValue => {
      if (v === undefined) return "Low";
      if (typeof v !== "string") return "High";
      const t = v.trim().toLowerCase();
      return RISK_LEVEL_VALUES.find((l) => l.toLowerCase() === t) ?? "High";
    };
    return raw.flatMap((entry): RiskFloorVo[] => {
      const e = rec(entry);
      const globs = strArr(e.globs, [])
        .map((g) => g.trim())
        .filter((g) => g !== "");
      if (globs.length === 0) return [];
      return [
        RiskFloorVo.fromPlain({
          globs,
          impact: level(e.impact),
          severity: level(e.severity),
        }),
      ];
    });
  }

  collectRiskFloorWarnings(raw?: Readonly<Record<string, unknown>>): string[] {
    const floors = rec(rec(raw).guardrails ?? raw).riskFloors;
    if (!Array.isArray(floors)) return [];
    const warnings: string[] = [];
    floors.forEach((entry, i) => {
      const e = rec(entry);
      const hasGlobs =
        strArr(e.globs, []).filter((g) => g.trim() !== "").length > 0;
      if (!hasGlobs) return;
      for (const field of ["impact", "severity"] as const) {
        const v = e[field];
        if (v === undefined) continue;
        const t = typeof v === "string" ? v.trim().toLowerCase() : null;
        if (t !== null && RISK_LEVEL_VALUES.some((l) => l.toLowerCase() === t))
          continue;
        warnings.push(
          `guardrails.riskFloors[${i}].${field} の値 ${JSON.stringify(v) ?? String(v)} は不正なため High（安全側）として扱います。Low / Medium / High のいずれかを指定してください。`,
        );
      }
    });
    return warnings;
  }

  normalizeGuardrails(
    raw?: Readonly<Record<string, unknown>>,
  ): GuardrailsConfigDto {
    const s = rec(raw),
      g1 = rec(s.gate1),
      g2 = rec(s.gate2),
      g3 = rec(s.gate3),
      files = resolveGateLimits(
        g1.maxChangedFiles,
        g2.maxChangedFiles,
        s.maxChangedFiles,
        DEFAULT_MAX_CHANGED_FILES,
      ),
      lines = resolveGateLimits(
        g1.maxChangedLines,
        g2.maxChangedLines,
        s.maxChangedLines,
        DEFAULT_MAX_CHANGED_LINES,
      );
    const toLimitVo = (n: number | null): PositiveIntVo | null =>
        n === null ? null : new PositiveIntVo(n),
      g3Files = gate3Limit(g3.maxChangedFiles, DEFAULT_MAX_CHANGED_FILES),
      g3Lines = gate3Limit(g3.maxChangedLines, DEFAULT_MAX_CHANGED_LINES);
    return {
      gate1: new Gate1ConfigVo({
        enabled: new FlagVo(bool(g1.enabled, true)),
        riskMatrix: this.normalizeRiskMatrix(rec(g1.riskMatrix)),
        requireRiskLabels: new FlagVo(bool(g1.requireRiskLabels, true)),
        maxChangedFiles: toLimitVo(files.gate1),
        maxChangedLines: toLimitVo(lines.gate1),
      }),
      gate2: new Gate2ConfigVo({
        enabled: new FlagVo(bool(g2.enabled, true)),
        riskMatrix: this.normalizeRiskMatrix(rec(g2.riskMatrix)),
        checkRiskMatrix: new FlagVo(bool(g2.checkRiskMatrix, true)),
        checkSpecAlignment: new FlagVo(bool(g2.checkSpecAlignment, true)),
        maxChangedFiles: toLimitVo(files.gate2),
        maxChangedLines: toLimitVo(lines.gate2),
      }),
      gate3: new Gate3ConfigVo({
        enabled: new FlagVo(bool(g3.enabled, false)),
        riskMatrix: this.normalizeRiskMatrix(
          rec(g3.riskMatrix),
          DEFAULT_GATE3_RISK_MATRIX_DTO,
        ),
        maxChangedFiles: toLimitVo(g3Files),
        maxChangedLines: toLimitVo(g3Lines),
        excludeProjectChildPr: new FlagVo(
          bool(g3.excludeProjectChildPr, false),
        ),
      }),
      maxChangedFiles: toLimitVo(files.gate2),
      maxChangedLines: toLimitVo(lines.gate2),
      maxReviewIterations: new PositiveIntVo(
        this.normalizeMaxReviewIterations(s.maxReviewIterations),
      ),
      autoRebaseOnConflict: new FlagVo(
        bool(s.autoRebaseOnConflict, DEFAULT_AUTO_REBASE_ON_CONFLICT),
      ),
      protectedGlobs: strArr(s.protectedGlobs, [
        ...DEFAULT_PROTECTED_GLOBS,
      ]).map((g) => new TextVo(g)),
      testDirs: strArr(s.testDirs, [])
        .map((d) => d.trim())
        .filter((d) => d !== "")
        .map((d) => new TextVo(d)),
      riskFloors: this.normalizeRiskFloors(s.riskFloors),
      forbidTestDeletion: new FlagVo(bool(s.forbidTestDeletion, true)),
      decision: { enabled: new FlagVo(bool(rec(s.decision).enabled, true)) },
    };
  }

  normalizeOutputLanguage(raw: unknown): string {
    const parsed = parseLocaleAlias(raw);
    return parsed !== null
      ? localeToLanguageName(parsed)
      : trimmed(raw, DEFAULT_OUTPUT_LANGUAGE);
  }

  normalizeLocale(explicit: unknown, language?: string): SupportedLocale {
    return resolveLocale(explicit, language);
  }

  resolveDisplayLocale(language?: unknown): DisplayLocale {
    const normalizedLanguage = this.normalizeOutputLanguage(language);
    return DisplayLocale.from(resolveLocale(undefined, normalizedLanguage));
  }

  private normalizeTagBranchPattern(raw: unknown): string {
    if (raw === undefined) return DEFAULT_TAG_BRANCH_PATTERN;
    if (typeof raw !== "string") {
      throw new Error(
        `Invalid branches.tag: must be a string containing ${TAG_BRANCH_VERSION_PLACEHOLDER}`,
      );
    }
    const candidate = raw.trim();
    if (!new TagBranchPatternVo(candidate).isValid()) {
      throw new Error(
        `Invalid branches.tag "${raw}": must contain ${TAG_BRANCH_VERSION_PLACEHOLDER} exactly once and expand to a valid branch name`,
      );
    }
    return candidate;
  }

  normalizeBranches(raw?: Readonly<Record<string, unknown>>): BranchPatternsVo {
    const s = rec(raw),
      projectBase = this.branchLogic.normalizePattern(
        s.projectBase,
        DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
      ),
      issue = this.branchLogic.normalizePattern(
        s.issue,
        DEFAULT_ISSUE_BRANCH_PATTERN,
      );
    return BranchPatternsVo.fromPlain({
      projectBase,
      issue,
      childIssue: this.branchLogic.normalizePattern(s.childIssue, issue),
      tag: this.normalizeTagBranchPattern(s.tag),
    });
  }

  normalizeTemplatePath(raw: unknown): string {
    const t = typeof raw === "string" ? raw.trim() : "";
    return !t ||
      /^[\\/]/.test(t) ||
      /^[A-Za-z]:/.test(t) ||
      t.split(/[\\/]/).includes("..")
      ? ""
      : t;
  }

  normalizePullRequest(
    raw?: Readonly<Record<string, unknown>>,
    locale: SupportedLocale = DEFAULT_LOCALE,
    role: RepositoryHierarchyRoleValue | RepositoryHierarchyRoleVo = "child",
  ): PullRequestTemplatesVo {
    const s = rec(raw),
      tpl = (v: unknown, def: string) => ({
        titleTemplate: trimmed(rec(v).titleTemplate, def),
        bodyTemplatePath: this.normalizeTemplatePath(rec(v).bodyTemplatePath),
      }),
      isParent =
        (role instanceof RepositoryHierarchyRoleVo ? role.getValue() : role) ===
        "parent",
      defaultProjectTitle = isParent
        ? locale !== "ja"
          ? DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN
          : DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE
        : locale !== "ja"
          ? DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN
          : DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE;
    return PullRequestTemplatesVo.fromPlain({
      issue: tpl(s.issue, DEFAULT_ISSUE_PR_TITLE_TEMPLATE),
      projectIntegration: tpl(s.projectIntegration, defaultProjectTitle),
    });
  }

  private normalizeAnthropicModels(
    raw?: Readonly<Record<string, unknown>>,
  ): AnthropicModelsVo {
    const s = rec(raw);
    const out = {} as Record<ClaudeRoleKey, string>;
    for (const role of CLAUDE_ROLE_KEYS) {
      out[role] = trimmed(s[role], CLAUDE_DEFAULT_MODELS[role]);
    }
    return AnthropicModelsVo.fromPlain(out);
  }

  private normalizeAnthropicEfforts(
    raw?: Readonly<Record<string, unknown>>,
  ): AnthropicEffortsVo {
    const s = rec(raw);
    const out = {} as Record<ClaudeRoleKey, string>;
    for (const role of CLAUDE_ROLE_KEYS) {
      out[role] = typeof s[role] === "string" ? s[role].trim() : "";
    }
    return AnthropicEffortsVo.fromPlain(out);
  }

  /** 数値（全ロール共通）またはロール別オブジェクトを正規化する。不正値・0以下は null。 */
  private normalizeAnthropicMaxBudgetUsd(
    raw: unknown,
  ): AnthropicMaxBudgetUsdVo {
    const out = {} as Record<ClaudeRoleKey, number | null>;
    const perRole = typeof raw === "object" && raw !== null ? rec(raw) : null;
    for (const role of CLAUDE_ROLE_KEYS) {
      out[role] = positiveNumberOrNull(perRole ? perRole[role] : raw);
    }
    return AnthropicMaxBudgetUsdVo.fromPlain(out);
  }

  normalizeIssueKeyPrefix(raw: unknown): string {
    if (typeof raw !== "string") return "";
    const v = raw.trim().replace(/-+$/, "");
    return /^[A-Za-z][A-Za-z0-9_]*$/.test(v) ? v : "";
  }

  normalizeTrackerProvider(raw: unknown): TrackerProvider {
    const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    return (TRACKER_PROVIDER_VALUES as readonly string[]).includes(v)
      ? (v as TrackerProvider)
      : DEFAULT_TRACKER_PROVIDER;
  }

  private normalizeRepositoryLinks(
    raw: unknown,
    selfSlug: string | null,
  ): readonly RepositoryLinkDto[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: RepositoryLinkDto[] = [];
    for (const entry of raw) {
      const e = rec(entry);
      if (typeof e.slug !== "string") continue;
      const slugText = e.slug.trim();
      if (!slugText || !new RepositorySlug(slugText).isValid()) continue;
      const key = slugText.toLowerCase();
      if (key === selfSlug || seen.has(key)) continue;
      seen.add(key);
      const role = trimmed(e.role, "");
      const description = trimmed(e.description, "");
      out.push({
        slug: new RepositorySlug(slugText),
        ...(role ? { role: new TextVo(role) } : {}),
        ...(description ? { description: new TextVo(description) } : {}),
      });
    }
    return out;
  }

  private normalizeDiscoveredFromChildren(
    raw: unknown,
  ): DiscoveredFromChildrenConfigDto | undefined {
    if (raw === undefined) return undefined;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new Error("Invalid loop.discoveredFromChildren: must be an object");
    }
    const { aiLabel, maxOpenPerChild, maxOpenTotal } = raw as {
      readonly aiLabel?: unknown;
      readonly maxOpenPerChild?: unknown;
      readonly maxOpenTotal?: unknown;
    };
    if (aiLabel !== undefined && typeof aiLabel !== "boolean") {
      throw new Error(
        "Invalid loop.discoveredFromChildren.aiLabel: must be a boolean",
      );
    }
    const nonNegInt = (v: unknown): number | undefined =>
      typeof v === "number" && Number.isSafeInteger(v) && v >= 0
        ? v
        : undefined;
    const perChild = nonNegInt(maxOpenPerChild);
    const total = nonNegInt(maxOpenTotal);
    if (aiLabel === undefined && perChild === undefined && total === undefined)
      return undefined;
    return {
      aiLabel: new FlagVo(aiLabel ?? true),
      ...(perChild !== undefined
        ? { maxOpenPerChild: new CountVo(perChild) }
        : {}),
      ...(total !== undefined ? { maxOpenTotal: new CountVo(total) } : {}),
    };
  }

  normalizeRepositoryHierarchy(
    raw: unknown,
    options?: NormalizeConfigOptions,
  ): RepositoryHierarchyConfigDto | undefined {
    const s = rec(raw);
    const self = options?.selfRepository;
    const selfText =
      self === undefined
        ? ""
        : (typeof self === "string" ? self : self.getValue()).trim();
    const selfSlug = selfText ? selfText.toLowerCase() : null;
    const role = RepositoryHierarchyRoleVo.parse(s.role);
    const children = this.normalizeRepositoryLinks(s.children, selfSlug);
    const parents = this.normalizeRepositoryLinks(s.parents, selfSlug);
    return !role && children.length === 0 && parents.length === 0
      ? undefined
      : { ...(role ? { role } : {}), children, parents };
  }

  resolveRepositoryRole(
    repositories?: RepositoryHierarchyConfigDto,
  ): RepositoryHierarchyRoleVo {
    if (repositories?.role) return repositories.role;
    return (repositories?.children.length ?? 0) > 0
      ? RepositoryHierarchyRoleVo.Parent
      : RepositoryHierarchyRoleVo.Child;
  }

  normalizeConfig(
    raw: Readonly<Record<string, unknown>> = {},
    options?: NormalizeConfigOptions,
  ): AiLoopConfigDto {
    const s = rec(raw),
      language = this.normalizeOutputLanguage(s.language),
      // 統合キー `language` から表示ロケールを導出し、有効な旧キー `locale`（非推奨）があれば優先する
      locale = this.normalizeLocale(s.locale, language),
      anth = rec(s.anthropic),
      oidc = rec(anth.oidc),
      b = rec(s.board),
      f = rec(b.fields),
      st = rec(b.statuses),
      c = rec(s.commands),
      l = rec(s.loop),
      mb = l.maxOpenAiBacklogIssues,
      projectNumber = positiveIntOrNull(b.projectNumber),
      discoveredFromChildren = this.normalizeDiscoveredFromChildren(
        l.discoveredFromChildren,
      ),
      repositories = this.normalizeRepositoryHierarchy(s.repositories, options),
      role = this.resolveRepositoryRole(repositories);
    return {
      aiLabel: new LabelName(trimmed(s.aiLabel, DEFAULT_AI_LABEL)),
      language: new TitleVo(language),
      issueKeyPrefix: new TextVo(
        this.normalizeIssueKeyPrefix(s.issueKeyPrefix),
      ),
      trackerProvider: new TrackerProviderVo(
        this.normalizeTrackerProvider(rec(s.tracker).provider),
      ),
      locale: DisplayLocale.from(locale),
      anthropic: new AnthropicConfigVo({
        oidc: AnthropicOidcVo.fromPlain({
          federationRuleId: str(oidc.federationRuleId, ""),
          organizationId: str(oidc.organizationId, ""),
          serviceAccountId: str(oidc.serviceAccountId, ""),
          workspaceId: str(oidc.workspaceId, ""),
          audience: trimmed(oidc.audience, "https://api.anthropic.com"),
        }),
        models: this.normalizeAnthropicModels(rec(anth.models)),
        efforts: this.normalizeAnthropicEfforts(rec(anth.efforts)),
        maxBudgetUsd: this.normalizeAnthropicMaxBudgetUsd(anth.maxBudgetUsd),
      }),
      board: {
        owner: new TextVo(str(b.owner, "")),
        projectNumber:
          projectNumber !== null ? new CountVo(projectNumber) : null,
        fields: BoardFieldsVo.fromPlain({
          status: trimmed(f.status, "Status"),
          impact: trimmed(f.impact, "Impact"),
          severity: trimmed(f.severity, "Severity"),
        }),
        statuses: StatusOptionMapVo.fromPlain({
          projectgroup: trimmed(st.projectgroup, "ProjectGroup"),
          taskgroup: trimmed(st.taskgroup, "TaskGroup"),
          sync: trimmed(st.sync, "Sync"),
          backlog: trimmed(st.backlog, "Backlog"),
          ready: trimmed(st.ready, "Ready"),
          inprogress: trimmed(st.inprogress, "InProgress"),
          inreview: trimmed(st.inreview, "InReview"),
          release: trimmed(st.release, "Release"),
          done: trimmed(st.done, "Done"),
          wait: trimmed(st.wait, "Wait"),
        }),
      },
      packageManager: new TextVo(
        typeof s.packageManager === "string"
          ? s.packageManager.trim()
          : DEFAULT_PACKAGE_MANAGER,
      ),
      commands: RepoCommandsVo.fromPlain({
        setup: str(c.setup, ""),
        install: str(c.install, "pnpm install --frozen-lockfile"),
        lint: str(c.lint, "pnpm lint"),
        typecheck: str(c.typecheck, "pnpm typecheck"),
        build: str(c.build, "pnpm build"),
        test: str(c.test, "pnpm test"),
        smokeTest: str(c.smokeTest, ""),
      }),
      guardrails: this.normalizeGuardrails(rec(s.guardrails)),
      reviewers: strArr(s.reviewers, []).map((r) => new TextVo(r)),
      loop: {
        enabled: new FlagVo(bool(l.enabled, true)),
        maxOpenAiBacklogIssues: new CountVo(
          typeof mb === "number" && Number.isSafeInteger(mb) && mb >= 0
            ? mb
            : DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
        ),
        discoverOnPush: new FlagVo(bool(l.discoverOnPush, true)),
        ...(discoveredFromChildren ? { discoveredFromChildren } : {}),
        focusAreas: strArr(l.focusAreas, []).map((area) => new TextVo(area)),
      },
      branches: this.normalizeBranches(rec(s.branches)),
      pullRequest: this.normalizePullRequest(rec(s.pullRequest), locale, role),
      ...(repositories ? { repositories } : {}),
    };
  }

  private resolvePlainCommands(config: AiLoopConfigDto): RepoCommandsPlain {
    return config.commands instanceof RepoCommandsVo
      ? config.commands.toPlain()
      : (config.commands as unknown as RepoCommandsPlain);
  }

  private resolvePlainGuardrails(config: AiLoopConfigDto): GuardrailsPlain {
    const g = config.guardrails;
    return g?.gate1 instanceof Gate1ConfigVo
      ? guardrailsToPlain(g)
      : (g as unknown as GuardrailsPlain);
  }

  private resolvePlainRepositories(
    config: AiLoopConfigDto,
  ): PromptRepoConfigPlain["repositories"] {
    const r = config.repositories;
    if (!r || (!r.role && r.children.length === 0 && r.parents.length === 0))
      return undefined;
    const plain = (l: RepositoryLinkDto): PromptRepositoryLinkPlain => ({
      slug: l.slug.getValue(),
      ...(l.role ? { role: l.role.getValue() } : {}),
      ...(l.description ? { description: l.description.getValue() } : {}),
    });
    return {
      ...(r.role ? { role: r.role.getValue() } : {}),
      children: r.children.map(plain),
      parents: r.parents.map(plain),
    };
  }

  buildPromptConfig(config: AiLoopConfigDto): PromptRepoConfigPlain {
    const aiLabel =
      typeof config.aiLabel === "string"
        ? config.aiLabel
        : config.aiLabel.getValue();
    const language =
      typeof config.language === "string"
        ? config.language
        : config.language.getValue();
    const repositories = this.resolvePlainRepositories(config);
    return {
      aiLabel,
      language,
      commands: this.resolvePlainCommands(config),
      guardrails: this.resolvePlainGuardrails(config),
      loop: {
        focusAreas: (config.loop?.focusAreas ?? []).map((area) =>
          typeof area === "string" ? area : area.getValue(),
        ),
      },
      ...(repositories ? { repositories } : {}),
    };
  }

  buildPromptRepoConfigJson(config: AiLoopConfigDto): string {
    const aiLabel =
      typeof config.aiLabel === "string"
        ? config.aiLabel
        : config.aiLabel.getValue();
    const language =
      typeof config.language === "string"
        ? config.language
        : config.language.getValue();
    const repositories = this.resolvePlainRepositories(config);
    return JSON.stringify({
      aiLabel,
      language,
      commands: this.resolvePlainCommands(config),
      guardrails: this.resolvePlainGuardrails(config),
      ...(repositories ? { repositories } : {}),
    });
  }
}
