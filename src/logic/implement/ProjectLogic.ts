import { inject, injectable } from "inversify";
import {
  DEFAULT_AI_LABEL,
  DEFAULT_ISSUE_BRANCH_PATTERN,
  DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
} from "../../../core/entities/constants/index.ts";
import type {
  ProjectChildTaskDto,
  ProjectIntegrationActionDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  BranchPatternVo,
  IssueNumber,
  RiskMatrixPlain,
} from "../../../core/entities/vo/index.ts";
import {
  BodyVo,
  DEFAULT_RISK_MATRIX_DTO,
  FlagVo,
  KanbanStatus,
  ProjectIntegrationActionVo,
  TextVo,
  TitleVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../interfaces/IBranchLogic.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type {
  ChildTaskDependencyGraphDto,
  ImplementationBaseBranchDecisionDto,
  IProjectLogic,
  ParentProjectCompletionDecisionDto,
  ProjectDecompositionEligibilityDto,
  RawChildTaskInputDto,
  ResolvedTargetRepositoryDto,
} from "../interfaces/IProjectLogic.ts";
import type { IRiskLogic } from "../interfaces/IRiskLogic.ts";

@injectable()
export class ProjectLogic implements IProjectLogic {
  constructor(
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
  ) {}
  isProjectIssue({
    currentLabels,
    issueEvents = [],
    hasParent = false,
    subIssueCount = 0,
    parentInDifferentRepository = false,
  }: Parameters<IProjectLogic["isProjectIssue"]>[0]): boolean {
    const parentExcludes = hasParent && !parentInDifferentRepository;
    const latest = !parentExcludes
      ? this.kanbanLogic.resolveLatestStatus(currentLabels, issueEvents)
      : null;
    return (
      !parentExcludes &&
      Boolean(
        latest?.equals(KanbanStatus.Project) ||
          latest?.equals(KanbanStatus.Done) ||
          subIssueCount > 0,
      )
    );
  }
  resolveTerminalStatus({
    currentLabels,
    issueEvents = [],
    hasParent = false,
    subIssueCount = 0,
    parentInDifferentRepository = false,
  }: Parameters<IProjectLogic["resolveTerminalStatus"]>[0]): KanbanStatus {
    return this.isProjectIssue({
      currentLabels,
      issueEvents,
      hasParent,
      subIssueCount,
      parentInDifferentRepository,
    })
      ? KanbanStatus.Done
      : KanbanStatus.Release;
  }
  evaluateDecompositionEligibility({
    issueState,
    currentLabels,
    issueEvents = [],
    triggerLabel = "",
    aiLabel = DEFAULT_AI_LABEL,
    hasParent = false,
    existingSubIssueCount = 0,
    parentInDifferentRepository = false,
  }: Parameters<
    IProjectLogic["evaluateDecompositionEligibility"]
  >[0]): ProjectDecompositionEligibilityDto {
    const trig =
      typeof triggerLabel === "string"
        ? triggerLabel
        : (triggerLabel?.getValue() ?? "");
    if (
      String(issueState ?? "")
        .trim()
        .toLowerCase() !== "open"
    )
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Issue is not open.",
      };
    if (!this.riskLogic.hasLabel(currentLabels, aiLabel))
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Missing AI label.",
      };
    if (
      !this.kanbanLogic
        .resolveLatestStatus(currentLabels, issueEvents, trig)
        ?.equals(KanbanStatus.Project)
    )
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Latest Kanban status is not Project.",
      };
    if (hasParent && !parentInDifferentRepository)
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Child sub-issue cannot be decomposed as a parent Project.",
      };
    if (existingSubIssueCount !== 0)
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: `Already decomposed (${existingSubIssueCount} sub-issue(s) exist).`,
      };
    return {
      eligible: true,
      skipWithoutEscalation: false,
      reason: "Eligible for decomposition.",
    };
  }
  normalizeDecomposedChildTask(
    task: RawChildTaskInputDto,
    riskMatrix: RiskMatrixDto | RiskMatrixPlain = DEFAULT_RISK_MATRIX_DTO,
  ): ProjectChildTaskDto & { readonly initialStatus: KanbanStatus } {
    const impact = this.riskLogic.normalizeImpact(task.impact, "Low"),
      severity = this.riskLogic.normalizeSeverity(task.severity, "Low");
    return {
      title: new TitleVo(String(task.title ?? "").trim()),
      aiEligible: new FlagVo(
        task.ai_eligible !== false &&
          this.riskLogic.isAllowedInMatrix(impact, severity, riskMatrix),
      ),
      impact,
      severity,
      specMarkdown: new BodyVo(String(task.spec_markdown ?? "")),
      initialStatus: KanbanStatus.Backlog,
    };
  }
  resolveTargetRepository(
    targetRepository: string | null | undefined,
    parentRepository: string,
    children: readonly string[],
  ): ResolvedTargetRepositoryDto {
    const parent = parentRepository.trim().toLowerCase();
    const requested = String(targetRepository ?? "")
      .trim()
      .toLowerCase();
    if (requested === "" || requested === parent) {
      return { repository: parent, unregistered: false, requested: null };
    }
    const allowed = children.some((c) => c.trim().toLowerCase() === requested);
    return allowed
      ? { repository: requested, unregistered: false, requested: null }
      : { repository: parent, unregistered: true, requested };
  }
  formatIssueReference(
    issueNumber: IssueNumber | number,
    repository: string,
    parentRepository: string,
  ): string {
    const num =
      typeof issueNumber === "number" ? issueNumber : issueNumber.getValue();
    const repo = repository.trim().toLowerCase();
    return repo === "" || repo === parentRepository.trim().toLowerCase()
      ? `#${num}`
      : `${repo}#${num}`;
  }
  resolveChildTaskDependencyGraph(
    tasks: readonly RawChildTaskInputDto[],
  ): ChildTaskDependencyGraphDto {
    const n = tasks.length;
    if (n === 0) return { dependencies: [], criticalPath: [] };
    // 旧形式（全タスクで depends_on が配列でない）は推奨順序どおりの直列チェーンとみなす
    const legacy = tasks.every((t) => !Array.isArray(t?.depends_on));
    const dependencies = tasks.map((t, idx): number[] => {
      if (legacy) return idx > 0 ? [idx - 1] : [];
      const deps = new Set<number>();
      for (const v of Array.isArray(t?.depends_on) ? t.depends_on : []) {
        const s = String(v ?? "").trim();
        if (!/^\d+$/.test(s)) continue;
        const d = Number(s) - 1;
        if (d >= 0 && d < idx) deps.add(d);
      }
      return [...deps].sort((a, b) => a - b);
    });
    // インデックス順がトポロジカル順のため、後ろから「i から始まる最長パス長」を DP で求める。
    // 同じ長さでは小さい番号を優先して辞書順最小のパスを選ぶ。
    const length = new Array<number>(n).fill(1),
      next = new Array<number>(n).fill(-1);
    for (let i = n - 1; i >= 0; i--)
      for (let j = i + 1; j < n; j++)
        if (dependencies[j].includes(i) && length[j] + 1 > length[i]) {
          length[i] = length[j] + 1;
          next[i] = j;
        }
    let start = 0;
    for (let i = 1; i < n; i++) if (length[i] > length[start]) start = i;
    const criticalPath: number[] = [];
    for (let i = start; i >= 0; i = next[i]) criticalPath.push(i);
    return { dependencies, criticalPath };
  }
  buildProjectBaseBranch(
    parentIssueNumber: IssueNumber,
    pattern: BranchPatternVo | string = DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
  ): BranchName {
    const raw =
      typeof pattern === "string" ? pattern : (pattern?.getValue() ?? "");
    return this.branchLogic.expandPattern(
      this.branchLogic.normalizePattern(
        raw,
        DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
      ),
      parentIssueNumber,
    );
  }
  buildIssueWorkingBranch({
    issueNumber,
    hasParentProject,
    branches,
  }: Parameters<IProjectLogic["buildIssueWorkingBranch"]>[0]): BranchName {
    const rawIssue =
        typeof branches?.issue === "string"
          ? branches.issue
          : branches?.issue?.getValue(),
      rawChild =
        typeof branches?.childIssue === "string"
          ? branches.childIssue
          : branches?.childIssue?.getValue(),
      issuePat = this.branchLogic.normalizePattern(
        rawIssue,
        DEFAULT_ISSUE_BRANCH_PATTERN,
      );
    return this.branchLogic.expandPattern(
      hasParentProject
        ? this.branchLogic.normalizePattern(rawChild, issuePat)
        : issuePat,
      issueNumber,
    );
  }
  resolveImplementationBaseBranch({
    defaultBranch,
    parentIssueNumber,
    parentLabels = [],
    parentEvents = [],
    projectBranchExists = false,
    projectBranchPattern = DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
    parentInDifferentRepository = false,
  }: Parameters<
    IProjectLogic["resolveImplementationBaseBranch"]
  >[0]): ImplementationBaseBranchDecisionDto {
    if (parentInDifferentRepository)
      return {
        baseBranch: defaultBranch,
        isProjectBranch: false,
        reason:
          "Parent is in a different repository, so no integration branch is used.",
      };
    if (
      !parentIssueNumber?.isValid() ||
      !this.kanbanLogic
        .resolveLatestStatus(parentLabels, parentEvents)
        ?.equals(KanbanStatus.Project)
    )
      return {
        baseBranch: defaultBranch,
        isProjectBranch: false,
        reason: "No active parent Project.",
      };
    const projBranch = this.buildProjectBaseBranch(
      parentIssueNumber,
      projectBranchPattern,
    );
    return projectBranchExists
      ? {
          baseBranch: projBranch,
          isProjectBranch: true,
          reason: `Parent #${parentIssueNumber.getValue()} is a Project with integration branch "${projBranch.getValue()}".`,
        }
      : {
          baseBranch: defaultBranch,
          isProjectBranch: false,
          reason: `Parent #${parentIssueNumber.getValue()} is a Project, but integration branch "${projBranch.getValue()}" is missing.`,
        };
  }
  evaluateParentProjectCompletion({
    parentState,
    parentLabels,
    parentEvents = [],
    subIssues,
  }: Parameters<
    IProjectLogic["evaluateParentProjectCompletion"]
  >[0]): ParentProjectCompletionDecisionDto {
    if (subIssues.length === 0)
      return { shouldComplete: false, reason: "No sub-issues." };
    const effective = this.kanbanLogic.resolveLatestStatus(
      parentLabels,
      parentEvents,
    );
    if (!effective?.equals(KanbanStatus.Project))
      return {
        shouldComplete: false,
        reason: `Parent status is "${effective?.getValue() ?? "unset"}".`,
      };
    const pending = subIssues.filter(
      (c) =>
        ![KanbanStatus.Release, KanbanStatus.Done].some((s) =>
          this.kanbanLogic.resolveLatestStatus(c.labels)?.equals(s),
        ),
    );
    return pending.length > 0
      ? {
          shouldComplete: false,
          reason: `Pending: ${pending.map((c) => `${c.repository ? c.repository : ""}#${c.issueNumber.getValue()}`).join(", ")}.`,
        }
      : {
          shouldComplete: true,
          reason: `All ${subIssues.length} sub-issue(s) released or done (state="${parentState}").`,
        };
  }
  evaluateProjectIntegrationAction({
    projectBranchExists,
    existingIntegrationPrNumber,
    completeWithoutIntegrationBranch = false,
  }: Parameters<
    IProjectLogic["evaluateProjectIntegrationAction"]
  >[0]): ProjectIntegrationActionDto {
    return !projectBranchExists && completeWithoutIntegrationBranch
      ? {
          action: ProjectIntegrationActionVo.CompleteWithoutIntegrationBranch,
          reason: new TextVo(
            "No Project integration branch exists; skip the integration PR and proceed to complete the parent issue.",
          ),
        }
      : !projectBranchExists
        ? {
            action: ProjectIntegrationActionVo.SkipNoIntegrationBranch,
            reason: new TextVo(
              "No Project integration branch exists; parent Project stays open until it is closed manually or an integration PR is merged.",
            ),
          }
        : existingIntegrationPrNumber?.isValid()
          ? {
              action: ProjectIntegrationActionVo.AlreadyOpen,
              reason: new TextVo(
                `PR #${existingIntegrationPrNumber.getValue()} already open.`,
              ),
            }
          : {
              action: ProjectIntegrationActionVo.OpenIntegrationPr,
              reason: new TextVo("Ready to open integration PR."),
            };
  }
}
