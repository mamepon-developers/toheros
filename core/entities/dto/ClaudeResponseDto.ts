import {
  AppError,
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../errors/index.ts";
import {
  CountVo,
  DECISION_ITEM_CATEGORY_VALUES,
  DecisionItemCategoryVo,
  FlagVo,
  RepositorySlug,
  TextVo,
} from "../vo/index.ts";
import type { RevisionReplyDto } from "./PrMergeDto.ts";

/** 判断項目の選択肢（追加で実装してもよい内容）。 */
export interface DecisionOptionDto {
  readonly label: TextVo;
  readonly description: TextVo | null;
}

/** 仕様策定が提示する判断項目 1 件。 */
export interface DecisionItemDto {
  readonly category: DecisionItemCategoryVo;
  readonly question: TextVo;
  readonly options: readonly DecisionOptionDto[];
  /** 推奨する選択肢の 0 始まり index。推奨なし・範囲外は null。 */
  readonly recommendedIndex: CountVo | null;
  readonly recommendationReason: TextVo | null;
}

/** spec-writer の応答。欠落した任意フィールドは null。 */
export interface SpecWriterOutputDto {
  readonly impact: TextVo | null;
  readonly severity: TextVo | null;
  readonly versionBump: TextVo | null;
  readonly needsHumanDecision: FlagVo;
  readonly decisionReason: TextVo | null;
  /** 構造化された判断項目。欠落・不正な要素は除外され、無ければ空配列。 */
  readonly decisionItems: readonly DecisionItemDto[];
  readonly specMarkdown: TextVo | null;
  readonly overview: TextVo | null;
  readonly investigation: TextVo | null;
  readonly acceptanceCriteria: TextVo | null;
  readonly testPlan: TextVo | null;
  readonly riskRationale: TextVo | null;
}

/** project-decomposer が提案する子タスク 1 件。 */
export interface DecomposedTaskDto {
  readonly title: TextVo;
  readonly impact: TextVo | null;
  readonly severity: TextVo | null;
  readonly versionBump: TextVo | null;
  readonly aiEligible: FlagVo | null;
  readonly specMarkdown: TextVo | null;
  /** 起票先リポジトリ（`owner/repo`）。未指定は自リポジトリ。 */
  readonly targetRepository: RepositorySlug | null;
  /** depends_on が配列で指定されたか（未指定は旧形式の直列チェーン扱い）。 */
  readonly hasDependsOn: FlagVo;
  /** 同一バッチ内は 1 始まりの番号、既存の外部 Issue は `owner/repo#123`。 */
  readonly dependsOn: readonly TextVo[];
  readonly overview: TextVo | null;
  readonly investigation: TextVo | null;
  readonly acceptanceCriteria: TextVo | null;
  readonly testPlan: TextVo | null;
  readonly riskRationale: TextVo | null;
}

/** project-decomposer の応答。 */
export interface ProjectDecomposerOutputDto {
  readonly needsHumanDecision: FlagVo;
  readonly decisionReason: TextVo | null;
  readonly decisionItems: readonly DecisionItemDto[];
  readonly decompositionSummary: TextVo | null;
  readonly versionBump: TextVo | null;
  readonly tasks: readonly DecomposedTaskDto[];
}

/** project-sync が提案する子リポジトリ宛て 1Repo1Issue タスク 1 件。 */
export interface SyncTargetIssueDto {
  readonly targetRepository: RepositorySlug;
  readonly title: TextVo;
  readonly impact: TextVo | null;
  readonly severity: TextVo | null;
  readonly versionBump: TextVo | null;
  readonly overview: TextVo | null;
  readonly acceptanceCriteria: TextVo | null;
}

/** project-sync の応答。 */
export interface ProjectSyncOutputDto {
  readonly needsHumanDecision: FlagVo;
  readonly decisionReason: TextVo | null;
  readonly decisionItems: readonly DecisionItemDto[];
  readonly syncSummary: TextVo | null;
  readonly versionBump: TextVo | null;
  readonly targets: readonly SyncTargetIssueDto[];
}

/** acceptance-checker の応答（0 始まりのチェックリスト index）。 */
export interface AcceptanceCheckOutputDto {
  readonly verifiedIndices: readonly CountVo[];
  readonly unmetRequiredIndices: readonly CountVo[];
}

/** revision-summarizer の応答（修正サマリーとインライン返信）。 */
export interface RevisionSummaryDto {
  readonly summary: TextVo;
  readonly replies: readonly RevisionReplyDto[];
}

/** review-judge の応答。 */
export interface ReviewJudgeOutputDto {
  readonly impact: TextVo | null;
  readonly severity: TextVo | null;
  readonly versionBump: TextVo | null;
  readonly specAligned: FlagVo | null;
  readonly reason: TextVo | null;
  readonly decisionItems: readonly DecisionItemDto[];
}

/** issue-discoverer（Haiku 0/1 件起票判断、複数候補 `titles` も許容）の応答。 */
export interface IssueDiscovererOutputDto {
  readonly shouldCreate: FlagVo;
  readonly reason: TextVo | null;
  readonly title: TextVo | null;
  readonly titles: readonly TextVo[];
}

/** パース結果を取り出す。失敗時は AppError を投げる（ワークフローを停止させたい境界用）。 */
export function unwrapParsed<T>(result: LogicResult<T>): T {
  if (!result.success || result.data === undefined)
    throw new AppError(
      result.success ? ErrorCode.ValidationError : result.code,
      result.success ? "empty parse result" : result.message,
    );
  return result.data;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const bad = <T>(label: string, reason: string): LogicResult<T> =>
  fail<T>(ErrorCode.ValidationError, `${label}: ${reason}`);

/** 任意の文字列フィールド。未指定/null は null、型違いは undefined。 */
function optText(
  raw: Record<string, unknown>,
  key: string,
): TextVo | null | undefined {
  const v = raw[key];
  if (v === undefined || v === null) return null;
  return typeof v === "string" ? new TextVo(v) : undefined;
}
function optFlag(
  raw: Record<string, unknown>,
  key: string,
): FlagVo | null | undefined {
  const v = raw[key];
  if (v === undefined || v === null) return null;
  return typeof v === "boolean" ? new FlagVo(v) : undefined;
}
/** 型違いのフィールド名を返す。 */
function firstInvalid(
  raw: Record<string, unknown>,
  keys: readonly string[],
  kind: "text" | "flag",
) {
  return keys.find(
    (k) => (kind === "text" ? optText(raw, k) : optFlag(raw, k)) === undefined,
  );
}
function indices(raw: Record<string, unknown>, key: string): CountVo[] | null {
  const v = raw[key];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return null;
  return v
    .filter((n): n is number => Number.isInteger(n) && (n as number) >= 0)
    .map((n) => new CountVo(n));
}

const SPEC_TEXT_KEYS = [
  "impact",
  "severity",
  "version_bump",
  "decision_reason",
  "spec_markdown",
  "overview",
  "investigation",
  "acceptance_criteria",
  "test_plan",
  "risk_rationale",
] as const;

const DECISION_CATEGORY_LABELS: Readonly<
  Record<string, DecisionItemCategoryVo>
> = {
  仕様の曖昧さ: DecisionItemCategoryVo.SpecAmbiguity,
  設計の選択: DecisionItemCategoryVo.DesignChoice,
  考えうるリスク: DecisionItemCategoryVo.Risk,
  対象となるスコープ: DecisionItemCategoryVo.Scope,
};

function nonEmptyText(v: unknown): TextVo | null {
  return typeof v === "string" && v.trim() ? new TextVo(v.trim()) : null;
}

function parseDecisionCategory(v: unknown): DecisionItemCategoryVo | null {
  if (typeof v !== "string") return null;
  const key = v.trim();
  const byId = DECISION_ITEM_CATEGORY_VALUES.find((c) => c === key);
  return byId
    ? new DecisionItemCategoryVo(byId)
    : (DECISION_CATEGORY_LABELS[key] ?? null);
}

function parseDecisionItem(raw: unknown): DecisionItemDto | null {
  if (!isRecord(raw)) return null;
  const category = parseDecisionCategory(raw.category);
  const question = nonEmptyText(raw.question);
  if (!category || !question || !Array.isArray(raw.options)) return null;
  const options: DecisionOptionDto[] = [];
  for (const o of raw.options) {
    const label = isRecord(o) ? nonEmptyText(o.label) : null;
    if (!isRecord(o) || !label) continue;
    options.push({ label, description: nonEmptyText(o.description) });
  }
  if (options.length === 0) return null;
  const rec = raw.recommendation;
  const recIndex =
    typeof rec === "number" && Number.isInteger(rec) && rec >= 0
      ? rec
      : typeof rec === "string"
        ? options.findIndex((o) => o.label.getValue() === rec.trim())
        : -1;
  const valid = recIndex >= 0 && recIndex < options.length;
  return {
    category,
    question,
    options,
    recommendedIndex: valid ? new CountVo(recIndex) : null,
    recommendationReason: nonEmptyText(raw.recommendation_reason),
  };
}

/** `decision_items` を寛容にパースする。配列でない場合は空、不正な要素は読み飛ばす。 */
export function parseDecisionItems(raw: unknown): DecisionItemDto[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => parseDecisionItem(r) ?? []);
}

/** `parseDecisionItems` がそのまま復元できるプレーン JSON 配列へ変換する。 */
export function serializeDecisionItems(
  items: readonly DecisionItemDto[],
): unknown[] {
  return items.map((item) => ({
    category: item.category.getValue(),
    question: item.question.getValue(),
    options: item.options.map((o) => ({
      label: o.label.getValue(),
      ...(o.description ? { description: o.description.getValue() } : {}),
    })),
    ...(item.recommendedIndex !== null
      ? { recommendation: item.recommendedIndex.getValue() }
      : {}),
    ...(item.recommendationReason
      ? { recommendation_reason: item.recommendationReason.getValue() }
      : {}),
  }));
}

export function parseSpecWriterOutput(
  input: unknown,
): LogicResult<SpecWriterOutputDto> {
  const label = "SpecWriterOutput";
  if (!isRecord(input)) return bad(label, "object expected");
  const badText = firstInvalid(input, SPEC_TEXT_KEYS, "text");
  if (badText) return bad(label, `invalid ${badText}`);
  if (optFlag(input, "needs_human_decision") === undefined)
    return bad(label, "invalid needs_human_decision");
  return ok(ErrorCode.Success, {
    impact: optText(input, "impact") ?? null,
    severity: optText(input, "severity") ?? null,
    versionBump: optText(input, "version_bump") ?? null,
    needsHumanDecision: new FlagVo(input.needs_human_decision === true),
    decisionReason: optText(input, "decision_reason") ?? null,
    decisionItems: parseDecisionItems(input.decision_items),
    specMarkdown: optText(input, "spec_markdown") ?? null,
    overview: optText(input, "overview") ?? null,
    investigation: optText(input, "investigation") ?? null,
    acceptanceCriteria: optText(input, "acceptance_criteria") ?? null,
    testPlan: optText(input, "test_plan") ?? null,
    riskRationale: optText(input, "risk_rationale") ?? null,
  });
}

/** 既存の外部 Issue への参照（`owner/repo#123`）か判定する。 */
export function isExternalIssueRef(value: string): boolean {
  const m = /^([^#\s]+)#([1-9]\d*)$/.exec(value.trim());
  if (!m) return false;
  return new RepositorySlug(m[1] as string).isValid();
}

/**
 * target_repository の解釈。未指定/null は null（自リポジトリ）、
 * 不正な形式（空文字・非文字列・`owner/repo` 以外）は undefined（パース失敗）。
 */
function optRepositorySlug(
  raw: Record<string, unknown>,
  key: string,
): RepositorySlug | null | undefined {
  const v = raw[key];
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") return undefined;
  const slug = new RepositorySlug(v);
  return slug.isValid() ? slug : undefined;
}

export function parseProjectDecomposerOutput(
  input: unknown,
): LogicResult<ProjectDecomposerOutputDto> {
  const label = "ProjectDecomposerOutput";
  if (!isRecord(input)) return bad(label, "object expected");
  const badText = firstInvalid(
    input,
    ["decision_reason", "decomposition_summary", "version_bump"],
    "text",
  );
  if (badText) return bad(label, `invalid ${badText}`);
  if (optFlag(input, "needs_human_decision") === undefined)
    return bad(label, "invalid needs_human_decision");
  const rawTasks = input.tasks ?? [];
  if (!Array.isArray(rawTasks)) return bad(label, "invalid tasks");
  const tasks: DecomposedTaskDto[] = [];
  for (const t of rawTasks) {
    if (!isRecord(t)) return bad(label, "invalid task entry");
    const tBad =
      firstInvalid(t, ["title", ...SPEC_TEXT_KEYS], "text") ??
      firstInvalid(t, ["ai_eligible"], "flag");
    if (tBad) return bad(label, `invalid task.${tBad}`);
    const targetRepository = optRepositorySlug(t, "target_repository");
    if (targetRepository === undefined)
      return bad(label, "invalid task.target_repository");
    let dependsOn: TextVo[] = [],
      hasDependsOn = false;
    if (t.depends_on !== undefined && t.depends_on !== null) {
      if (
        !Array.isArray(t.depends_on) ||
        !t.depends_on.every(
          (d) => typeof d === "number" || typeof d === "string",
        )
      )
        return bad(label, "invalid task.depends_on");
      dependsOn = t.depends_on.map((d) => new TextVo(String(d)));
      hasDependsOn = true;
    }
    tasks.push({
      title: new TextVo(String(t.title ?? "")),
      impact: optText(t, "impact") ?? null,
      severity: optText(t, "severity") ?? null,
      versionBump: optText(t, "version_bump") ?? null,
      aiEligible: optFlag(t, "ai_eligible") ?? null,
      specMarkdown: optText(t, "spec_markdown") ?? null,
      targetRepository,
      hasDependsOn: new FlagVo(hasDependsOn),
      dependsOn,
      overview: optText(t, "overview") ?? null,
      investigation: optText(t, "investigation") ?? null,
      acceptanceCriteria: optText(t, "acceptance_criteria") ?? null,
      testPlan: optText(t, "test_plan") ?? null,
      riskRationale: optText(t, "risk_rationale") ?? null,
    });
  }
  return ok(ErrorCode.Success, {
    needsHumanDecision: new FlagVo(input.needs_human_decision === true),
    decisionReason: optText(input, "decision_reason") ?? null,
    decisionItems: parseDecisionItems(input.decision_items),
    decompositionSummary: optText(input, "decomposition_summary") ?? null,
    versionBump: optText(input, "version_bump") ?? null,
    tasks,
  });
}

const SYNC_TARGET_TEXT_KEYS = [
  "title",
  "impact",
  "severity",
  "version_bump",
  "overview",
  "acceptance_criteria",
] as const;

export function parseProjectSyncOutput(
  input: unknown,
): LogicResult<ProjectSyncOutputDto> {
  const label = "ProjectSyncOutput";
  if (!isRecord(input)) return bad(label, "object expected");
  const badText = firstInvalid(
    input,
    ["decision_reason", "sync_summary", "version_bump"],
    "text",
  );
  if (badText) return bad(label, `invalid ${badText}`);
  if (optFlag(input, "needs_human_decision") === undefined)
    return bad(label, "invalid needs_human_decision");
  const rawTargets = input.targets ?? [];
  if (!Array.isArray(rawTargets)) return bad(label, "invalid targets");
  const targets: SyncTargetIssueDto[] = [];
  for (const t of rawTargets) {
    if (!isRecord(t)) return bad(label, "invalid target entry");
    const tBad = firstInvalid(t, SYNC_TARGET_TEXT_KEYS, "text");
    if (tBad) return bad(label, `invalid target.${tBad}`);
    const targetRepository = optRepositorySlug(t, "target_repository");
    if (!targetRepository)
      return bad(label, "invalid target.target_repository");
    const titleStr = String(t.title ?? "").trim();
    if (!titleStr) return bad(label, "invalid target.title");
    targets.push({
      targetRepository,
      title: new TextVo(titleStr),
      impact: optText(t, "impact") ?? null,
      severity: optText(t, "severity") ?? null,
      versionBump: optText(t, "version_bump") ?? null,
      overview: optText(t, "overview") ?? null,
      acceptanceCriteria: optText(t, "acceptance_criteria") ?? null,
    });
  }
  return ok(ErrorCode.Success, {
    needsHumanDecision: new FlagVo(input.needs_human_decision === true),
    decisionReason: optText(input, "decision_reason") ?? null,
    decisionItems: parseDecisionItems(input.decision_items),
    syncSummary: optText(input, "sync_summary") ?? null,
    versionBump: optText(input, "version_bump") ?? null,
    targets,
  });
}

export function parseAcceptanceCheckOutput(
  input: unknown,
): LogicResult<AcceptanceCheckOutputDto> {
  const label = "AcceptanceCheckOutput";
  if (!isRecord(input)) return bad(label, "object expected");
  const verified = indices(input, "verified_indices");
  if (verified === null) return bad(label, "invalid verified_indices");
  const unmet = indices(input, "unmet_required_indices");
  if (unmet === null) return bad(label, "invalid unmet_required_indices");
  return ok(ErrorCode.Success, {
    verifiedIndices: verified,
    unmetRequiredIndices: unmet,
  });
}

/** 不正な返信エントリ（comment_id が整数でない / 本文が空）は読み飛ばす。 */
export function parseRevisionSummary(
  input: unknown,
): LogicResult<RevisionSummaryDto> {
  const label = "RevisionSummary";
  if (!isRecord(input)) return bad(label, "object expected");
  if (input.summary !== undefined && typeof input.summary !== "string")
    return bad(label, "invalid summary");
  if (
    input.replies !== undefined &&
    input.replies !== null &&
    !Array.isArray(input.replies)
  )
    return bad(label, "invalid replies");
  const replies: RevisionReplyDto[] = [];
  for (const item of (input.replies as unknown[] | undefined) ?? []) {
    if (!isRecord(item)) continue;
    const id = item.comment_id;
    const text = typeof item.reply === "string" ? item.reply.trim() : "";
    if (typeof id === "number" && Number.isInteger(id) && id >= 0 && text)
      replies.push({ commentId: new CountVo(id), reply: new TextVo(text) });
  }
  return ok(ErrorCode.Success, {
    summary: new TextVo(input.summary ?? ""),
    replies,
  });
}

/** 要約生成に失敗した場合のフォールバック（空サマリー・返信なし）。 */
export function emptyRevisionSummary(): RevisionSummaryDto {
  return { summary: new TextVo(""), replies: [] };
}

/** 返信対象コメント ID に絞り込み、重複 ID を除去する。 */
export function filterRevisionReplies(
  dto: RevisionSummaryDto,
  allowedIds: Iterable<number>,
): RevisionSummaryDto {
  const allowed = new Set(allowedIds),
    seen = new Set<number>();
  return {
    summary: dto.summary,
    replies: dto.replies.filter((r) => {
      const id = r.commentId.getValue();
      if (!allowed.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    }),
  };
}

/** `parseRevisionSummary` が読み戻せる JSON 値へ変換する。 */
export function serializeRevisionSummary(dto: RevisionSummaryDto): unknown {
  return {
    summary: dto.summary.getValue(),
    replies: dto.replies.map((r) => ({
      comment_id: r.commentId.getValue(),
      reply: r.reply.getValue(),
    })),
  };
}

export function parseReviewJudgeOutput(
  input: unknown,
): LogicResult<ReviewJudgeOutputDto> {
  const label = "ReviewJudgeOutput";
  if (!isRecord(input)) return bad(label, "object expected");
  const badText = firstInvalid(
    input,
    ["impact", "severity", "version_bump", "reason"],
    "text",
  );
  if (badText) return bad(label, `invalid ${badText}`);
  if (optFlag(input, "spec_aligned") === undefined)
    return bad(label, "invalid spec_aligned");
  return ok(ErrorCode.Success, {
    impact: optText(input, "impact") ?? null,
    severity: optText(input, "severity") ?? null,
    versionBump: optText(input, "version_bump") ?? null,
    specAligned: optFlag(input, "spec_aligned") ?? null,
    reason: optText(input, "reason") ?? null,
    decisionItems: parseDecisionItems(input.decision_items),
  });
}

/**
 * issue-discoverer の応答をパースする。
 * `should_create` が明示 `false` の場合は起票しない（0 件）。省略時は後方互換として非空 `title` の有無に従う。
 */
export function parseIssueDiscovererOutput(
  input: unknown,
): LogicResult<IssueDiscovererOutputDto> {
  const label = "IssueDiscovererOutput";
  if (!isRecord(input)) return bad(label, "object expected");
  const badText = firstInvalid(input, ["title", "reason"], "text");
  if (badText) return bad(label, `invalid ${badText}`);
  if (input.titles !== undefined && input.titles !== null) {
    if (
      !Array.isArray(input.titles) ||
      input.titles.some((t) => typeof t !== "string")
    )
      return bad(label, "invalid titles");
  }
  const shouldCreateOpt = optFlag(input, "should_create");
  if (shouldCreateOpt === undefined) return bad(label, "invalid should_create");
  const candidates: TextVo[] = [];
  if (typeof input.title === "string" && input.title.trim())
    candidates.push(new TextVo(input.title.trim()));
  if (Array.isArray(input.titles)) {
    for (const raw of input.titles) {
      const trimmed = (raw as string).trim();
      if (trimmed) candidates.push(new TextVo(trimmed));
    }
  }
  const shouldCreate =
    shouldCreateOpt !== null
      ? shouldCreateOpt.getValue() && candidates.length > 0
      : candidates.length > 0;
  const activeTitles = shouldCreate ? candidates : [];
  return ok(ErrorCode.Success, {
    shouldCreate: new FlagVo(shouldCreate),
    reason: nonEmptyText(input.reason),
    title: activeTitles[0] ?? null,
    titles: activeTitles,
  });
}
