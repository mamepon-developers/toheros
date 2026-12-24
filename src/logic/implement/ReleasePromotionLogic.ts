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
  BranchName,
  type CommitSha,
  CountVo,
  DEFAULT_GATE3_RISK_MATRIX_DTO,
  DEFAULT_TAG_BRANCH_PATTERN,
  FlagVo,
  type Gate3ReasonCodeValue,
  Gate3ReasonCodeVo,
  HeadCiStateVo,
  IssueKeyVo,
  IssueNumber,
  MergeConflictActionVo,
  PositiveIntVo,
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

const branchStr = (b: BranchName | string): string =>
  (b instanceof BranchName ? b.getValue() : String(b ?? "")).trim();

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
    aiLabel = DEFAULT_AI_LABEL,
    headCiState,
    headBranch,
    tagPattern,
    isProjectIntegrationPr = false,
    isDraft = false,
    locale = DEFAULT_LOCALE,
  }: Parameters<
    IReleasePromotionLogic["evaluateReleasePromotion"]
  >[0]): ReleasePromotionDecisionDto {
    const isProjectIntegration =
        isProjectIntegrationPr instanceof FlagVo
          ? isProjectIntegrationPr.getValue()
          : Boolean(isProjectIntegrationPr),
      draftFlag =
        isDraft instanceof FlagVo ? isDraft.getValue() : isDraft === true;
    if (
      draftFlag ||
      String(prState ?? "").toLowerCase() !== "open" ||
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
      blocked = this.riskLogic.hasLabel(prLabels, LABEL_AUTO_RELEASE_BLOCKED),
      eligible = this.riskLogic.hasLabel(prLabels, LABEL_AUTO_RELEASE_ELIGIBLE),
      ciState =
        headCiState instanceof HeadCiStateVo
          ? headCiState.getValue()
          : (headCiState ?? null);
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
    readonly headBranch?: BranchName | string | null;
    readonly tagPattern?: TagBranchPatternVo | string | null;
  }): boolean {
    const head = branchStr(input.headBranch ?? "");
    if (!head) return false;
    const pattern =
      input.tagPattern instanceof TagBranchPatternVo
        ? input.tagPattern
        : new TagBranchPatternVo(
            input.tagPattern ?? DEFAULT_TAG_BRANCH_PATTERN,
          );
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
      has = (l: string): boolean => this.riskLogic.hasLabel(prLabels, l),
      hasInIssue = (l: string): boolean =>
        this.riskLogic.hasLabel(issueLabels, l),
      exceeds = (
        value: number,
        max?: PositiveIntVo | number | null,
      ): boolean => {
        const n = max instanceof PositiveIntVo ? max.getValue() : max;
        return typeof n === "number" && n > 0 && value > n;
      },
      gate3Enabled =
        gate3?.enabled instanceof FlagVo
          ? gate3.enabled.getValue()
          : gate3?.enabled;
    // リリース候補 PR（tag ブランチ head）は gate3 設定に関わらず自動マージ禁止（develop へのマージは人間が判断する）。
    if (this.isReleaseCandidatePr(input)) return no("release_candidate_pr");
    if (gate3Enabled !== true) return no("disabled");
    const aiLabel = String(input.aiLabel ?? DEFAULT_AI_LABEL);
    if (!has(aiLabel) && !hasInIssue(aiLabel)) return no("missing_ai_label");
    if (!has(LABEL_AUTO_RELEASE_ELIGIBLE)) return no("missing_eligible_label");
    if (has(LABEL_AUTO_RELEASE_BLOCKED)) return no("blocked_label");
    if (has(LABEL_STATUS_WAIT) || hasInIssue(LABEL_STATUS_WAIT))
      return no("wait_label");
    const draftFlag =
      input.isDraft instanceof FlagVo
        ? input.isDraft.getValue()
        : input.isDraft === true;
    if (draftFlag) return no("not_mergeable");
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
                  f.filename instanceof TextVo
                    ? f.filename.getValue()
                    : f.filename,
                  testDirs,
                ),
            )
          : input.changedFileStats
        : null,
      unwrapLines = (v: CountVo | number): number =>
        v instanceof CountVo ? v.getValue() : v,
      effectiveChangedFiles =
        countedStats !== null ? countedStats.length : input.changedFiles,
      effectiveChangedLines =
        countedStats !== null
          ? countedStats.reduce(
              (s, f) => s + unwrapLines(f.additions) + unwrapLines(f.deletions),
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
    const exclChild = input.gate3.excludeProjectChildPr;
    const excludeChild =
      exclChild instanceof FlagVo ? exclChild.getValue() : exclChild === true;
    if (excludeChild && input.isProjectChildPr === true)
      return no("project_child_pr");
    return { shouldMerge: new FlagVo(true), reasonCode: Gate3ReasonCodeVo.Ok };
  }
  evaluateMergeConflictAction(
    {
      mergeable,
      mergeableState = "",
      autoRebaseOnConflict = DEFAULT_AUTO_REBASE_ON_CONFLICT,
      locale = DEFAULT_LOCALE,
    }: Parameters<IReleasePromotionLogic["evaluateMergeConflictAction"]>[0],
    localeOverride?: Parameters<
      IReleasePromotionLogic["evaluateMergeConflictAction"]
    >[1],
  ): MergeConflictActionDto {
    const state = String(mergeableState ?? "")
        .trim()
        .toLowerCase(),
      allowRebase =
        autoRebaseOnConflict instanceof FlagVo
          ? autoRebaseOnConflict.getValue()
          : autoRebaseOnConflict;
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
    const b = branchStr(baseBranch),
      d = branchStr(defaultBranch);
    return Boolean(b && d && b !== d);
  }
  private matchesProjectBasePattern(
    branch: string,
    rawPattern?: Parameters<
      IReleasePromotionLogic["classifyLoopMergeTrigger"]
    >[0]["projectBasePattern"],
  ): boolean {
    if (!branch) return false;
    const pat = (
      rawPattern && typeof rawPattern === "object" && "getValue" in rawPattern
        ? rawPattern.getValue()
        : String(rawPattern ?? "")
    ).trim();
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
    const head = branchStr(headBranch ?? ""),
      base = branchStr(baseBranch ?? ""),
      def = branchStr(defaultBranch ?? "");
    if (!head || !base || (def && base === def)) return null;
    if (this.isReleaseCandidatePr({ headBranch: head, tagPattern }))
      return null;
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
      headBranch: base,
      tagPattern,
    });
    if (!isBaseTag) return null;
    return isHeadProject ? "project_to_tag" : "single_to_tag";
  }
}
