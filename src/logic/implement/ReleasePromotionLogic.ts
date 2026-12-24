import { inject, injectable } from "inversify";
import {
  BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER,
  DEFAULT_AI_LABEL,
  DEFAULT_AUTO_REBASE_ON_CONFLICT,
  DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_STATUS_WAIT,
} from "../../../core/entities/constants/index.ts";
import type {
  ClientPullRequestReviewDto,
  Gate3AutoMergeDecisionDto,
  MergeConflictActionDto,
  ReleasePromotionDecisionDto,
} from "../../../core/entities/dto/index.ts";
import {
  DEFAULT_LOCALE,
  getMessages,
} from "../../../core/entities/i18n/index.ts";
import {
  type BranchName,
  type CommitSha,
  DEFAULT_GATE3_RISK_MATRIX_DTO,
  FlagVo,
  type Gate3ReasonCodeValue,
  Gate3ReasonCodeVo,
  IssueKeyVo,
  IssueNumber,
  LabelName,
  MergeConflictActionVo,
  type PositiveIntVo,
  PullRequestReviewStateVo,
  TagBranchPatternVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../interfaces/IDiffGuardrailLogic.ts";
import type {
  Gate3AutoMergeInputDto,
  IReleasePromotionLogic,
  LoopMergeTriggerKind,
} from "../interfaces/IReleasePromotionLogic.ts";
import type { IRiskLogic } from "../interfaces/IRiskLogic.ts";

const DEFAULT_AI_LABEL_VO = new LabelName(DEFAULT_AI_LABEL);
const LABEL_AUTO_RELEASE_BLOCKED_VO = new LabelName(LABEL_AUTO_RELEASE_BLOCKED);
const LABEL_AUTO_RELEASE_ELIGIBLE_VO = new LabelName(
  LABEL_AUTO_RELEASE_ELIGIBLE,
);
const LABEL_STATUS_WAIT_VO = new LabelName(LABEL_STATUS_WAIT);
const DEFAULT_AUTO_REBASE_VO = new FlagVo(DEFAULT_AUTO_REBASE_ON_CONFLICT);

@injectable()
export class ReleasePromotionLogic implements IReleasePromotionLogic {
  constructor(
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
  ) {}
  resolveLatestApprovedCommitId(
    reviews: readonly ClientPullRequestReviewDto[],
  ): CommitSha | null {
    let approved: CommitSha | null = null;
    for (const r of reviews) {
      const st = r.state;
      if (st?.equals(PullRequestReviewStateVo.Approved))
        approved = r.commitId ?? null;
      else if (
        st?.equals(PullRequestReviewStateVo.ChangesRequested) ||
        st?.equals(PullRequestReviewStateVo.Dismissed)
      )
        approved = null;
    }
    return approved;
  }
  extractLinkedIssueNumber(
    text?: string | null,
    issueKeyPrefix?: string,
  ): IssueNumber | null {
    for (const m of String(text ?? "").matchAll(
      IssueKeyVo.linkedReferencePattern(issueKeyPrefix),
    )) {
      const vo = new IssueNumber(Number(m[1]));
      if (vo.isValid()) return vo;
    }
    return null;
  }
  evaluateReleasePromotion({
    issueNumber,
    prState,
    prLabels,
    linkedIssueLabels = [],
    aiLabel = DEFAULT_AI_LABEL_VO,
    headCiState,
    headBranch,
    tagPattern,
    isProjectIntegrationPr,
    isDraft,
    locale = DEFAULT_LOCALE,
  }: Parameters<
    IReleasePromotionLogic["evaluateReleasePromotion"]
  >[0]): ReleasePromotionDecisionDto {
    const isProjectIntegration = isProjectIntegrationPr?.getValue() === true,
      draftFlag = isDraft?.getValue() === true;
    if (
      draftFlag ||
      prState.getValue().toLowerCase() !== "open" ||
      this.isReleaseCandidatePr({ headBranch, tagPattern }) ||
      (!this.riskLogic.hasLabel(prLabels, aiLabel) &&
        !this.riskLogic.hasLabel(linkedIssueLabels, aiLabel))
    )
      return {
        issueNumber,
        shouldPromote: new FlagVo(false),
        escalateToWait: new FlagVo(false),
        reason: new TextVo("Skipped."),
      };
    const msg = getMessages(locale),
      blocked = this.riskLogic.hasLabel(
        prLabels,
        LABEL_AUTO_RELEASE_BLOCKED_VO,
      ),
      eligible = this.riskLogic.hasLabel(
        prLabels,
        LABEL_AUTO_RELEASE_ELIGIBLE_VO,
      ),
      ciState = headCiState?.getValue() ?? null;
    if (!blocked && eligible)
      return {
        issueNumber,
        shouldPromote: new FlagVo(true),
        escalateToWait: new FlagVo(false),
        reason: new TextVo("Eligible for auto-release."),
      };
    // 案 A: 信頼済みコラボレータの APPROVED は人間のリリース判断とみなし、純粋 CI 成功時は blocked / eligible 未付与でも昇格を許可する。
    if (ciState === "succeeded")
      return {
        issueNumber,
        shouldPromote: new FlagVo(true),
        escalateToWait: new FlagVo(false),
        reason: new TextVo("Approved by trusted reviewer with passing CI."),
      };
    const baseReason = blocked
      ? `Label \`${LABEL_AUTO_RELEASE_BLOCKED}\` is set on the PR.`
      : `Label \`${LABEL_AUTO_RELEASE_ELIGIBLE}\` is missing on the PR (Gate 2 may not have completed or re-run after the latest push).`;
    // Gate 2 / CI 実行中（blocked 未付与かつ CI pending）の早期 Approve では Wait 退避せず InReview を維持する。
    if (!blocked && ciState === "pending")
      return {
        issueNumber,
        shouldPromote: new FlagVo(false),
        escalateToWait: new FlagVo(false),
        reason: new TextVo(`${baseReason} (${msg.gate3ReasonCiNotSuccess})`),
      };
    return {
      issueNumber,
      shouldPromote: new FlagVo(false),
      escalateToWait: new FlagVo(!isProjectIntegration),
      reason: new TextVo(
        ciState === "failed" || ciState === "pending"
          ? `${baseReason} (${msg.gate3ReasonCiNotSuccess})`
          : baseReason,
      ),
    };
  }
  private isReleaseCandidatePr(input: {
    readonly headBranch?: BranchName | null;
    readonly tagPattern?: TagBranchPatternVo | null;
  }): boolean {
    const head = input.headBranch?.getValue().trim() ?? "";
    if (!head) return false;
    const pattern = input.tagPattern ?? TagBranchPatternVo.default();
    return pattern.isValid()
      ? pattern.extractVersion(head) !== null
      : TagBranchPatternVo.default().extractVersion(head) !== null;
  }
  evaluateGate3AutoMerge(
    input: Gate3AutoMergeInputDto,
  ): Gate3AutoMergeDecisionDto {
    const { gate3, prLabels } = input,
      issueLabels = input.linkedIssueLabels ?? [],
      no = (reasonCode: Gate3ReasonCodeValue): Gate3AutoMergeDecisionDto => ({
        shouldMerge: new FlagVo(false),
        reasonCode: new Gate3ReasonCodeVo(reasonCode),
      }),
      has = (l: LabelName): boolean => this.riskLogic.hasLabel(prLabels, l),
      hasInIssue = (l: LabelName): boolean =>
        this.riskLogic.hasLabel(issueLabels, l),
      exceeds = (value: number, max?: PositiveIntVo | null): boolean =>
        Boolean(max?.isValid() && value > max.getValue()),
      gate3Enabled = gate3?.enabled?.getValue();
    // リリース候補 PR（tag ブランチ head）は gate3 設定に関わらず自動マージ禁止（develop へのマージは人間が判断する）。
    if (this.isReleaseCandidatePr(input)) return no("release_candidate_pr");
    if (gate3Enabled !== true) return no("disabled");
    const aiLabel = input.aiLabel ?? DEFAULT_AI_LABEL_VO;
    if (!has(aiLabel) && !hasInIssue(aiLabel)) return no("missing_ai_label");
    if (!has(LABEL_AUTO_RELEASE_ELIGIBLE_VO))
      return no("missing_eligible_label");
    if (has(LABEL_AUTO_RELEASE_BLOCKED_VO)) return no("blocked_label");
    if (has(LABEL_STATUS_WAIT_VO) || hasInIssue(LABEL_STATUS_WAIT_VO))
      return no("wait_label");
    if (input.isDraft?.getValue() === true) return no("not_mergeable");
    const { impact, severity } =
      this.riskLogic.extractRiskFromLabels(issueLabels);
    if (!impact || !severity) return no("missing_risk_labels");
    // riskFloors 有効時は変更パス（testDirs 除外前の全 filename）の下限とラベル値の最大値で判定する。
    const riskFloors = input.riskFloors ?? [];
    let effImpact = impact,
      effSeverity = severity;
    if (riskFloors.length > 0) {
      if (!Array.isArray(input.changedFileStats)) return no("risk_not_allowed");
      const changedPaths = input.changedFileStats.map((f) => f.filename);
      effImpact = this.riskLogic.maxImpact(
        impact,
        this.riskLogic.deriveMinimumImpact({
          guardrailResult: { passed: new FlagVo(true) },
          changedPaths,
          riskFloors,
        }),
      );
      effSeverity = this.riskLogic.maxSeverity(
        severity,
        this.riskLogic.deriveMinimumSeverity({ changedPaths, riskFloors }),
      );
    }
    if (
      !this.riskLogic.isAllowedInMatrix(
        effImpact,
        effSeverity,
        gate3.riskMatrix ?? DEFAULT_GATE3_RISK_MATRIX_DTO,
      )
    )
      return no("risk_not_allowed");
    const testDirs = Array.isArray(input.testDirs) ? input.testDirs : [],
      countedStats = Array.isArray(input.changedFileStats)
        ? testDirs.length > 0
          ? input.changedFileStats.filter(
              (f) =>
                !this.diffGuardrailLogic.isTestPath(
                  f.filename.getValue(),
                  testDirs,
                ),
            )
          : input.changedFileStats
        : null,
      effectiveChangedFiles =
        countedStats !== null ? countedStats.length : input.changedFiles,
      effectiveChangedLines =
        countedStats !== null
          ? countedStats.reduce(
              (s, f) => s + f.additions.getValue() + f.deletions.getValue(),
              0,
            )
          : input.changedLines;
    if (exceeds(effectiveChangedFiles, gate3.maxChangedFiles))
      return no("too_many_files");
    if (exceeds(effectiveChangedLines, gate3.maxChangedLines))
      return no("too_many_lines");
    if (input.protectedPathChanged) return no("protected_path_changed");
    if (!input.ciSucceeded) return no("ci_not_success");
    if (input.mergeable !== true) return no("not_mergeable");
    if (
      String(input.mergeableState ?? "")
        .trim()
        .toLowerCase() === "dirty"
    )
      return no("dirty");
    if (input.unresolvedReviewComments > 0)
      return no("unresolved_review_comments");
    if (input.isParentProjectPr) return no("parent_project_pr");
    if (
      input.gate3.excludeProjectChildPr?.getValue() === true &&
      input.isProjectChildPr === true
    )
      return no("project_child_pr");
    return { shouldMerge: new FlagVo(true), reasonCode: Gate3ReasonCodeVo.Ok };
  }
  evaluateMergeConflictAction(
    {
      mergeable,
      mergeableState = "",
      autoRebaseOnConflict = DEFAULT_AUTO_REBASE_VO,
      locale = DEFAULT_LOCALE,
    }: Parameters<IReleasePromotionLogic["evaluateMergeConflictAction"]>[0],
    localeOverride?: Parameters<
      IReleasePromotionLogic["evaluateMergeConflictAction"]
    >[1],
  ): MergeConflictActionDto {
    const state = String(mergeableState ?? "")
        .trim()
        .toLowerCase(),
      allowRebase = autoRebaseOnConflict.getValue();
    return mergeable === false || state === "dirty" || state === "behind"
      ? allowRebase
        ? {
            action: MergeConflictActionVo.RebaseAndMerge,
            reason: new TextVo("Rebase required."),
          }
        : {
            action: MergeConflictActionVo.EscalateWait,
            reason: new TextVo(
              getMessages(localeOverride ?? locale)
                .autoRebaseDisabledWaitReason,
            ),
          }
      : {
          action: MergeConflictActionVo.MergeDirect,
          reason: new TextVo("Mergeable."),
        };
  }
  canAttemptAiConflictResolution(
    {
      conflictedFiles,
      protectedGlobs = [],
      hasAnthropicAuth,
      locale = DEFAULT_LOCALE,
    }: Parameters<IReleasePromotionLogic["canAttemptAiConflictResolution"]>[0],
    localeOverride?: Parameters<
      IReleasePromotionLogic["canAttemptAiConflictResolution"]
    >[1],
  ): {
    readonly allowed: boolean;
    readonly reason: string;
  } {
    const msg = getMessages(localeOverride ?? locale);
    if (conflictedFiles.length === 0)
      return { allowed: false, reason: "No conflicted files." };
    for (const f of conflictedFiles)
      if (this.diffGuardrailLogic.matchesAnyGlob(f, protectedGlobs).length > 0)
        return {
          allowed: false,
          reason: msg.protectedPathConflictReason(f),
        };
    return hasAnthropicAuth
      ? { allowed: true, reason: "Safe." }
      : { allowed: false, reason: msg.anthropicAuthMissingReason };
  }
  hasUnresolvedConflictMarkers(content: string): boolean {
    return /^(?:<{7}|={7}|>{7})(?:\s|$)/m.test(String(content ?? ""));
  }
  shouldExplicitlyCloseLinkedIssueAfterMerge({
    baseBranch,
    defaultBranch,
  }: Parameters<
    IReleasePromotionLogic["shouldExplicitlyCloseLinkedIssueAfterMerge"]
  >[0]): boolean {
    const b = baseBranch.getValue().trim(),
      d = defaultBranch.getValue().trim();
    return Boolean(b && d && b !== d);
  }
  private matchesProjectBasePattern(
    branch: string,
    rawPattern?: Parameters<
      IReleasePromotionLogic["classifyLoopMergeTrigger"]
    >[0]["projectBasePattern"],
  ): boolean {
    if (!branch) return false;
    const pat = (rawPattern?.getValue() ?? "").trim();
    const effective = pat.includes(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER)
      ? pat
      : DEFAULT_PROJECT_BASE_BRANCH_PATTERN;
    const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(
      `^${effective.split(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER).map(esc).join("\\d+")}$`,
    ).test(branch);
  }
  classifyLoopMergeTrigger({
    headBranch,
    baseBranch,
    defaultBranch,
    projectBasePattern,
    tagPattern,
  }: Parameters<
    IReleasePromotionLogic["classifyLoopMergeTrigger"]
  >[0]): LoopMergeTriggerKind | null {
    const head = headBranch?.getValue().trim() ?? "",
      base = baseBranch?.getValue().trim() ?? "",
      def = defaultBranch?.getValue().trim() ?? "";
    if (!head || !base || (def && base === def)) return null;
    if (this.isReleaseCandidatePr({ headBranch, tagPattern })) return null;
    const isBaseProject = this.matchesProjectBasePattern(
      base,
      projectBasePattern,
    );
    const isHeadProject = this.matchesProjectBasePattern(
      head,
      projectBasePattern,
    );
    if (isBaseProject && !isHeadProject) return "child_to_project_base";
    const isBaseTag = this.isReleaseCandidatePr({
      headBranch: baseBranch,
      tagPattern,
    });
    if (!isBaseTag) return null;
    return isHeadProject ? "project_to_tag" : "single_to_tag";
  }
}
