import { inject, injectable } from "inversify";
import {
  DEFAULT_AI_LABEL,
  DEFAULT_ISSUE_BRANCH_PATTERN,
  DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
  LABEL_PREFIX_STATUS,
  LABEL_PREFIX_VERSION,
  LABEL_STATUS_SYNC,
  PROJECT_DECOMPOSED_MARKER,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
  PROJECT_SYNCED_MARKER,
} from "../../../core/entities/constants/index.ts";
import type {
  ClientIssueEventDto,
  ParentSplitPlanDto,
  ParentSplitRecordDto,
  ParentSplitUnitDto,
  ParentStatusAggregationDto,
  ProjectChildTaskDto,
  ProjectIntegrationActionDto,
  RiskMatrixDto,
  SyncParentAssessmentDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  BranchPatternVo,
  IssueNumber,
  LabelName,
  RiskMatrixPlain,
} from "../../../core/entities/vo/index.ts";
import {
  BodyVo,
  DEFAULT_RISK_MATRIX_DTO,
  FlagVo,
  IssueEventTypeVo,
  KANBAN_STATUS_VALUES,
  KanbanStatus,
  ProjectIntegrationActionVo,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TitleVo,
  VERSION_BUMP_VALUES,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../interfaces/IBranchLogic.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type {
  ChildTaskDependencyGraphDto,
  DecompositionMode,
  ExistingSyncedIssue,
  ImplementationBaseBranchDecisionDto,
  IProjectLogic,
  ParentProjectCompletionDecisionDto,
  PlannedSyncTarget,
  ProjectDecompositionEligibilityDto,
  RawChildTaskInputDto,
  ResolvedTargetRepositoryDto,
  SyncTargetPlan,
} from "../interfaces/IProjectLogic.ts";
import type { IRiskLogic } from "../interfaces/IRiskLogic.ts";
import { parseParentSplitUnits } from "./ParentSplitParsing.ts";
import {
  planParentSplit,
  readParentSplitRecords,
  writeParentSplitRecords,
} from "./ParentSplitPlanning.ts";
import { parseRiskTable } from "./SyncParentAssessmentParsing.ts";

const SYNC_AWARE_STATUS_SET: ReadonlySet<string> = new Set<string>(
  KANBAN_STATUS_VALUES,
);
const BUMP_RANK: Readonly<Record<"patch" | "minor" | "major", number>> = {
  patch: 0,
  minor: 1,
  major: 2,
};
const maxBump = (a: VersionBumpVo, b: VersionBumpVo): VersionBumpVo =>
  BUMP_RANK[b.getValue()] > BUMP_RANK[a.getValue()] ? b : a;
const SYNC_CHILD_MARKER_RE =
  /<!--\s*ai-sync-child:\s*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)\s*-->/gi;
const SYNC_LINE_REF_RE =
  /(?:^|\s)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)(?:\s+([^\r\n<]*))?/gm;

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
    issueBody,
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
        latest?.isGroup() ||
          latest?.isSync() ||
          latest?.equals(KanbanStatus.Done) ||
          subIssueCount > 0 ||
          (issueBody !== undefined &&
            issueBody !== null &&
            (this.isGroupParentIssue(currentLabels, issueEvents, issueBody) ||
              this.isSyncParentIssue({
                parentLabels: currentLabels,
                parentEvents: issueEvents,
                parentBody: issueBody,
              }))),
      )
    );
  }
  resolveTerminalStatus({
    currentLabels,
    issueEvents = [],
    issueBody,
    hasParent = false,
    subIssueCount = 0,
    parentInDifferentRepository = false,
  }: Parameters<IProjectLogic["resolveTerminalStatus"]>[0]): KanbanStatus {
    return this.isProjectIssue({
      currentLabels,
      issueEvents,
      issueBody,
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
        ?.isGroup()
    )
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Latest Kanban status is not ProjectGroup / TaskGroup.",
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
  resolveDecompositionMode({
    currentLabels,
    issueEvents = [],
    triggerLabel = "",
  }: Parameters<
    IProjectLogic["resolveDecompositionMode"]
  >[0]): DecompositionMode | null {
    const trig =
        typeof triggerLabel === "string"
          ? triggerLabel
          : (triggerLabel?.getValue() ?? ""),
      key = this.kanbanLogic.pickLatestPrefixedValue(
        currentLabels,
        LABEL_PREFIX_STATUS,
        SYNC_AWARE_STATUS_SET,
        issueEvents,
        trig,
      );
    if (key === "sync") return "sync";
    if (key === "projectgroup" || key === "taskgroup") return "group";
    return null;
  }
  evaluateSyncEligibility({
    issueState,
    currentLabels,
    issueEvents = [],
    triggerLabel = "",
    hasParent = false,
    parentInDifferentRepository = false,
  }: Parameters<
    IProjectLogic["evaluateSyncEligibility"]
  >[0]): ProjectDecompositionEligibilityDto {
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
    if (
      this.resolveDecompositionMode({
        currentLabels,
        issueEvents,
        triggerLabel,
      }) !== "sync"
    )
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Latest Kanban status is not Sync.",
      };
    if (hasParent && !parentInDifferentRepository)
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Child sub-issue cannot be synced as a parent Project.",
      };
    return {
      eligible: true,
      skipWithoutEscalation: false,
      reason: "Eligible for sync.",
    };
  }
  normalizeSyncChildRepositories(
    parentRepository: string,
    children: readonly string[] = [],
  ): readonly string[] {
    const parent = parentRepository.trim().toLowerCase(),
      seen = new Set<string>(),
      out: string[] = [];
    for (const raw of children) {
      const slugStr = String(raw ?? "")
        .trim()
        .toLowerCase();
      if (!slugStr || slugStr === parent || seen.has(slugStr)) continue;
      if (!new RepositorySlug(slugStr).isValid()) continue;
      seen.add(slugStr);
      out.push(slugStr);
    }
    return out;
  }
  extractExistingSyncedIssues({
    parentRepository,
    parentBody,
    existingSubIssues = [],
    configuredChildren,
  }: Parameters<
    IProjectLogic["extractExistingSyncedIssues"]
  >[0]): readonly ExistingSyncedIssue[] {
    const allowed = new Set(
        this.normalizeSyncChildRepositories(
          parentRepository,
          configuredChildren,
        ),
      ),
      found = new Map<string, ExistingSyncedIssue>();
    for (const sub of existingSubIssues) {
      const rawRepo =
          sub.repository instanceof RepositorySlug
            ? sub.repository.getValue()
            : String(sub.repository ?? ""),
        repoSlug = rawRepo.trim().toLowerCase(),
        num =
          typeof sub.issueNumber === "number"
            ? sub.issueNumber
            : sub.issueNumber.getValue(),
        title =
          sub.title instanceof TextVo
            ? sub.title.getValue().trim()
            : String(sub.title ?? "").trim();
      if (repoSlug && allowed.has(repoSlug) && num > 0 && !found.has(repoSlug))
        found.set(repoSlug, { repository: repoSlug, issueNumber: num, title });
    }
    const bodyStr = String(parentBody ?? "");
    for (const m of bodyStr.matchAll(SYNC_CHILD_MARKER_RE)) {
      const repoSlug = (m[1] ?? "").trim().toLowerCase(),
        num = Number(m[2] ?? 0);
      if (allowed.has(repoSlug) && num > 0 && !found.has(repoSlug))
        found.set(repoSlug, {
          repository: repoSlug,
          issueNumber: num,
          title: "",
        });
    }
    const syncIdx = bodyStr.indexOf(PROJECT_SYNCED_MARKER);
    if (syncIdx >= 0) {
      const section = bodyStr.slice(syncIdx);
      for (const m of section.matchAll(SYNC_LINE_REF_RE)) {
        const repoSlug = (m[1] ?? "").trim().toLowerCase(),
          num = Number(m[2] ?? 0),
          title = (m[3] ?? "").trim();
        if (!allowed.has(repoSlug) || num <= 0) continue;
        const prev = found.get(repoSlug);
        if (!prev) {
          found.set(repoSlug, {
            repository: repoSlug,
            issueNumber: num,
            title,
          });
        } else if (!prev.title && title) {
          found.set(repoSlug, { ...prev, title });
        }
      }
    }
    return [...found.values()];
  }
  planSyncTargetIssues({
    rawTargets,
    parentRepository,
    configuredChildren,
    alreadySyncedRepositories = [],
  }: Parameters<IProjectLogic["planSyncTargetIssues"]>[0]): SyncTargetPlan {
    const allowedList = this.normalizeSyncChildRepositories(
        parentRepository,
        configuredChildren,
      ),
      allowed = new Set(allowedList),
      existingSet = new Set(
        [...alreadySyncedRepositories].map((r) => r.trim().toLowerCase()),
      ),
      mergedByRepo = new Map<
        string,
        {
          title: string;
          impact: ReturnType<IRiskLogic["normalizeImpact"]>;
          severity: ReturnType<IRiskLogic["normalizeSeverity"]>;
          versionBump: VersionBumpVo;
          overviews: string[];
          criteria: string[];
        }
      >(),
      ignoredUnregistered: string[] = [],
      ignoredSeen = new Set<string>();
    for (const raw of rawTargets) {
      const title = String(raw.title ?? "").trim(),
        requested = String(raw.target_repository ?? "")
          .trim()
          .toLowerCase();
      if (!title) continue;
      if (!requested || !allowed.has(requested)) {
        if (requested && !ignoredSeen.has(requested)) {
          ignoredSeen.add(requested);
          ignoredUnregistered.push(requested);
        }
        continue;
      }
      const impact = this.riskLogic.normalizeImpact(raw.impact, "Low"),
        severity = this.riskLogic.normalizeSeverity(raw.severity, "Low"),
        bump = VersionBumpVo.fromValue(raw.version_bump ?? undefined),
        ov = String(raw.overview ?? "").trim(),
        ac = String(raw.acceptance_criteria ?? "").trim(),
        cur = mergedByRepo.get(requested);
      if (!cur) {
        mergedByRepo.set(requested, {
          title,
          impact,
          severity,
          versionBump: bump,
          overviews: ov ? [ov] : [],
          criteria: ac ? [ac] : [],
        });
      } else {
        cur.impact = this.riskLogic.maxImpact(cur.impact, impact);
        cur.severity = this.riskLogic.maxSeverity(cur.severity, severity);
        cur.versionBump = maxBump(cur.versionBump, bump);
        if (ov && !cur.overviews.includes(ov)) cur.overviews.push(ov);
        if (ac && !cur.criteria.includes(ac)) cur.criteria.push(ac);
      }
    }
    const toCreate: PlannedSyncTarget[] = [],
      skippedExisting: string[] = [];
    for (const [repoSlug, item] of mergedByRepo) {
      if (existingSet.has(repoSlug)) {
        skippedExisting.push(repoSlug);
        continue;
      }
      toCreate.push({
        targetRepository: new RepositorySlug(repoSlug),
        title: new TitleVo(item.title),
        impact: item.impact,
        severity: item.severity,
        versionBump: item.versionBump,
        overview: item.overviews.join("\n\n") || item.title,
        acceptanceCriteria: item.criteria.join("\n"),
      });
    }
    return {
      toCreate,
      skippedExistingRepositories: skippedExisting,
      ignoredUnregisteredRepositories: ignoredUnregistered,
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
  resolveGroupDecompositionTargets({
    tasks,
    parentRepository,
    configuredChildren = [],
  }: Parameters<
    IProjectLogic["resolveGroupDecompositionTargets"]
  >[0]): readonly ResolvedTargetRepositoryDto[] {
    const parent = parentRepository.trim().toLowerCase(),
      known = new Set(
        configuredChildren.map((c) => c.trim().toLowerCase()).filter(Boolean),
      );
    return tasks.map((task) => {
      const requested = String(task.target_repository ?? "")
        .trim()
        .toLowerCase();
      if (requested === "" || requested === parent || known.has(requested)) {
        return { repository: parent, unregistered: false, requested: null };
      }
      return { repository: parent, unregistered: true, requested };
    });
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
  // 表示専用の純粋計算。結果はステータス遷移・ブロック判定には使わない。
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
  private isGroupParentIssue(
    labels: readonly (LabelName | string)[],
    events: readonly ClientIssueEventDto[] = [],
    body?: BodyVo | string | null,
  ): boolean {
    const cur = this.kanbanLogic.resolveLatestStatus(labels, events);
    if (cur?.isGroup() || cur?.equals(KanbanStatus.Done)) return true;
    let kind: "group" | "task" | null = null,
      maxId = -1;
    for (const ev of events) {
      if (!ev.event.equals(IssueEventTypeVo.Labeled) || !ev.label) continue;
      const l = ev.label.getValue().trim().toLowerCase(),
        id = ev.id.getValue();
      if (id < maxId) continue;
      const isGrp = l === "status:projectgroup" || l === "status:taskgroup";
      if (isGrp || l === "status:backlog" || l === "status:ready") {
        maxId = id;
        kind = isGrp ? "group" : "task";
      }
    }
    if (kind !== null) return kind === "group";
    const s = body instanceof BodyVo ? body.getValue() : String(body ?? "");
    return [PROJECT_DECOMPOSED_MARKER, PROJECT_INTEGRATION_PR_LINE_MARKER].some(
      (m) => s.includes(m),
    );
  }
  resolveImplementationBaseBranch({
    defaultBranch,
    parentIssueNumber,
    parentLabels = [],
    parentEvents = [],
    parentBody,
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
    const st = this.kanbanLogic.resolveLatestStatus(parentLabels, parentEvents);
    if (
      !parentIssueNumber?.isValid() ||
      !st ||
      st.equals(KanbanStatus.Done) ||
      st.equals(KanbanStatus.Release) ||
      !this.isGroupParentIssue(parentLabels, parentEvents, parentBody)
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
  aggregateParentStatus(
    inp: Parameters<IProjectLogic["aggregateParentStatus"]>[0],
  ): ParentStatusAggregationDto {
    const { parentLabels, parentEvents = [], parentBody, subIssues } = inp,
      S = KanbanStatus,
      cur = this.kanbanLogic.resolveLatestStatus(parentLabels, parentEvents),
      grp = this.isGroupParentIssue(parentLabels, parentEvents, parentBody),
      term = Boolean(cur?.equals(S.Done) || (!grp && cur?.equals(S.Release))),
      prSt =
        cur && !cur.isGroup() && !cur.equals(S.InReview) && !term
          ? S.InReview
          : null,
      res = (status: KanbanStatus | null, reason: string) => ({
        status,
        currentStatus: cur,
        isGroupParent: new FlagVo(grp),
        isTerminalParent: new FlagVo(term),
        integrationPrStatus: prSt,
        reason: new TextVo(reason),
      });
    if (subIssues.length === 0) return res(null, "No sub-issues.");
    const subs = subIssues.map((c) =>
        this.kanbanLogic.resolveLatestStatus(c.labels),
      ),
      has = (t: KanbanStatus) => (s: KanbanStatus | null) =>
        Boolean(s?.equals(t)),
      done = (s: KanbanStatus | null) => has(S.Release)(s) || has(S.Done)(s),
      rev = (s: KanbanStatus | null) => done(s) || has(S.InReview)(s);
    if (subs.some(has(S.Wait))) return res(S.Wait, "Wait.");
    if (subs.every(done)) return res(grp ? S.Done : S.Release, "Completed.");
    if (subs.every(rev)) return res(S.InReview, "InReview.");
    if (subs.some((s) => rev(s) || has(S.InProgress)(s)))
      return res(S.InProgress, "InProgress.");
    return res(null, "Unstarted.");
  }
  evaluateParentProjectCompletion({
    parentState,
    parentLabels,
    parentEvents = [],
    parentBody,
    subIssues,
  }: Parameters<
    IProjectLogic["evaluateParentProjectCompletion"]
  >[0]): ParentProjectCompletionDecisionDto {
    if (subIssues.length === 0)
      return { shouldComplete: false, reason: "No sub-issues." };
    if (
      String(parentState ?? "")
        .trim()
        .toLowerCase() === "closed"
    )
      return { shouldComplete: false, reason: "Parent issue is closed." };
    const agg = this.aggregateParentStatus({
      parentLabels,
      parentEvents,
      parentBody,
      subIssues,
    });
    if (!agg.currentStatus || agg.isTerminalParent.getValue())
      return {
        shouldComplete: false,
        reason: `Parent status is "${agg.currentStatus?.getValue() ?? "unset"}".`,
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
  isSyncParentIssue({
    parentLabels,
    parentEvents = [],
    parentBody,
  }: Parameters<IProjectLogic["isSyncParentIssue"]>[0]): boolean {
    const bodyStr =
      parentBody instanceof BodyVo
        ? parentBody.getValue()
        : String(parentBody ?? "");
    if (
      bodyStr.includes(PROJECT_SYNCED_MARKER) ||
      /<!--\s*ai-sync-child:\s*[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+\s*-->/i.test(
        bodyStr,
      )
    )
      return true;
    if (bodyStr.includes(PROJECT_DECOMPOSED_MARKER)) return false;
    const cur = this.kanbanLogic.resolveLatestStatus(
      parentLabels,
      parentEvents,
    );
    if (cur?.isSync()) return true;
    if (cur?.isGroup()) return false;
    let kind: "sync" | "other" | null = null,
      maxId = -1;
    for (const ev of parentEvents) {
      if (!ev.event.equals(IssueEventTypeVo.Labeled) || !ev.label) continue;
      const l = ev.label.getValue().trim().toLowerCase(),
        id = ev.id.getValue();
      if (id < maxId) continue;
      if (
        l === "status:sync" ||
        l === "status:projectgroup" ||
        l === "status:taskgroup" ||
        l === "status:backlog" ||
        l === "status:ready"
      ) {
        maxId = id;
        kind = l === "status:sync" ? "sync" : "other";
      }
    }
    return kind === "sync";
  }
  evaluateSyncParentCompletion({
    parentRepository,
    parentState,
    parentLabels,
    parentEvents = [],
    parentBody,
    subIssues,
  }: Parameters<
    IProjectLogic["evaluateSyncParentCompletion"]
  >[0]): ParentProjectCompletionDecisionDto {
    if (
      !this.isSyncParentIssue({
        parentLabels,
        parentEvents,
        parentBody,
      })
    )
      return { shouldComplete: false, reason: "Not a Sync parent issue." };
    const parentStateStr = (
      typeof parentState === "string"
        ? parentState
        : String(parentState?.getValue() ?? "")
    )
      .trim()
      .toLowerCase();
    if (parentStateStr === "closed")
      return { shouldComplete: false, reason: "Parent issue is closed." };
    const parentRepoLower = (
        parentRepository instanceof RepositorySlug
          ? parentRepository.getValue()
          : String(parentRepository ?? "")
      )
        .trim()
        .toLowerCase(),
      bodyStr =
        parentBody instanceof BodyVo
          ? parentBody.getValue()
          : String(parentBody ?? ""),
      expectedMarkerKeys = new Set<string>();
    for (const m of bodyStr.matchAll(SYNC_CHILD_MARKER_RE)) {
      const repoSlug = (m[1] ?? "").trim().toLowerCase(),
        num = Number(m[2] ?? 0);
      if (repoSlug && num > 0) expectedMarkerKeys.add(`${repoSlug}#${num}`);
    }
    if (subIssues.length === 0 && expectedMarkerKeys.size === 0)
      return { shouldComplete: false, reason: "No synced child issues." };
    const stateOf = (st: unknown): string =>
      (typeof st === "string"
        ? st
        : st &&
            typeof (st as { getValue?: () => unknown }).getValue === "function"
          ? String((st as { getValue: () => unknown }).getValue())
          : ""
      )
        .trim()
        .toLowerCase();
    const subKeys = new Set<string>();
    for (const sub of subIssues) {
      const repoKey = (sub.repository ?? parentRepoLower).trim().toLowerCase();
      if (repoKey) subKeys.add(`${repoKey}#${sub.issueNumber.getValue()}`);
    }
    const missingMarkers = [...expectedMarkerKeys].filter(
      (k) => !subKeys.has(k),
    );
    if (missingMarkers.length > 0)
      return {
        shouldComplete: false,
        reason: `Unresolved synced child issue(s): ${missingMarkers.join(", ")}.`,
      };
    const openChildren = subIssues.filter((c) => stateOf(c.state) !== "closed");
    if (openChildren.length > 0)
      return {
        shouldComplete: false,
        reason: `Open synced child issue(s): ${openChildren
          .map(
            (c) =>
              `${c.repository ? c.repository : ""}#${c.issueNumber.getValue()}`,
          )
          .join(", ")}.`,
      };
    return {
      shouldComplete: true,
      reason: `All ${subIssues.length} synced child issue(s) are closed.`,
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
  parseParentSplitUnits(
    body: BodyVo | string | null | undefined,
  ): readonly ParentSplitUnitDto[] {
    return parseParentSplitUnits(body);
  }
  evaluateParentSplitEligibility({
    issueState,
    currentLabels,
    issueEvents = [],
    triggerLabel = "",
    aiLabel = DEFAULT_AI_LABEL,
    hasParent = false,
    parentInDifferentRepository = false,
  }: Parameters<
    IProjectLogic["evaluateParentSplitEligibility"]
  >[0]): ProjectDecompositionEligibilityDto {
    const reject = (reason: string): ProjectDecompositionEligibilityDto => ({
      eligible: false,
      skipWithoutEscalation: true,
      reason,
    });
    if (
      String(issueState ?? "")
        .trim()
        .toLowerCase() !== "open"
    )
      return reject("Issue is not open.");
    if (!this.riskLogic.hasLabel(currentLabels, aiLabel))
      return reject("Missing AI label.");
    if (this.riskLogic.hasLabel(currentLabels, LABEL_STATUS_SYNC))
      return reject("Sync parent issue cannot be split.");
    const trig =
      typeof triggerLabel === "string"
        ? triggerLabel
        : (triggerLabel?.getValue() ?? "");
    if (
      !this.kanbanLogic
        .resolveLatestStatus(currentLabels, issueEvents, trig)
        ?.equals(KanbanStatus.ProjectGroup)
    )
      return reject("Latest Kanban status is not ProjectGroup.");
    if (hasParent && !parentInDifferentRepository)
      return reject("Child sub-issue cannot be split as a parent Project.");
    return {
      eligible: true,
      skipWithoutEscalation: false,
      reason: "Eligible for parent split.",
    };
  }
  planParentSplit(
    input: Parameters<IProjectLogic["planParentSplit"]>[0],
  ): ParentSplitPlanDto {
    return planParentSplit(input);
  }
  readParentSplitRecords(
    body: BodyVo | string | null | undefined,
  ): readonly ParentSplitRecordDto[] {
    return readParentSplitRecords(body);
  }
  writeParentSplitRecords(
    body: BodyVo | string | null | undefined,
    records: readonly ParentSplitRecordDto[],
  ): BodyVo {
    return writeParentSplitRecords(body, records);
  }
  resolveSyncParentAssessment({
    parentBody,
    parentLabels = [],
  }: Parameters<
    IProjectLogic["resolveSyncParentAssessment"]
  >[0]): SyncParentAssessmentDto {
    const table = parseRiskTable(
        parentBody instanceof BodyVo
          ? parentBody.getValue()
          : (parentBody ?? ""),
      ),
      fromLabels = this.riskLogic.extractRiskFromLabels(parentLabels),
      labels = new Set(
        parentLabels.map((l) =>
          (typeof l === "string" ? l : l.getValue()).trim().toLowerCase(),
        ),
      ),
      bump = VERSION_BUMP_VALUES.findLast((v) =>
        labels.has(`${LABEL_PREFIX_VERSION}${v}`),
      );
    return {
      impact: table.impact ? new RiskImpact(table.impact) : fromLabels.impact,
      severity: table.severity
        ? new RiskSeverity(table.severity)
        : fromLabels.severity,
      versionBump: bump ? new VersionBumpVo(bump) : null,
    };
  }
}
