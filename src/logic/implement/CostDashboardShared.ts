import type {
  ClaudeUsageRecordDto,
  CostDashboardInputDto,
  CostDashboardPullRequestDto,
  CostDashboardStageCostDto,
  CostDashboardTotalsDto,
} from "../../../core/entities/dto/index.ts";
import {
  CountVo,
  RateVo,
  TextVo,
  UsdCostVo,
} from "../../../core/entities/vo/index.ts";
import type { IBranchLogic } from "../interfaces/IBranchLogic.ts";

export type CostDashboardStage =
  | "Decompose"
  | "Spec"
  | "Implement"
  | "Review"
  | "Revise"
  | "Other";

export const STAGES: readonly CostDashboardStage[] = [
  "Decompose",
  "Spec",
  "Implement",
  "Review",
  "Revise",
  "Other",
];

/** 集計対象外のワークフロー名（部分一致・小文字）。 */
const EXCLUDED_WORKFLOWS = [
  "deploy-and-discover",
  "deploy-and-loop",
  "release deploy",
  "approve-release",
  "human approve",
  "translate-readme",
  "translate readme",
];

/** ワークフロー名から工程を推定するルール（先頭一致優先）。 */
const STAGE_BY_WORKFLOW: readonly (readonly [RegExp, CostDashboardStage])[] = [
  [/decompos/i, "Decompose"],
  [/spec/i, "Spec"],
  [/revis/i, "Revise"],
  [/implement/i, "Implement"],
  [/review/i, "Review"],
];

const LEGACY_PROJECT_BRANCH_RE =
  /^(?:feature\/base-issue|ai\/project|chore\/sync-base-issue)-(\d+)(?:[-/].*)?$/;
const LEGACY_ISSUE_BRANCH_RE =
  /^(?:ai|feature|feat|fix|chore|refactor|docs|test|perf|ci|build|security)\/issue-(\d+)(?:[-/].*)?$/;

export interface ResolvedTarget {
  readonly issue: number;
  /** Project 番号（単体 Issue は null）。 */
  readonly project: number | null;
  /** Project 自身への統合コスト（issue === project）。 */
  readonly isProjectLevel: boolean;
}

export interface UsageAcc {
  cost: number;
  runs: Set<number>;
  turns: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheCreate: number;
}

export interface StageBaseline {
  readonly cost: number;
  readonly turns: number;
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheCreate: number;
}

export interface InternalUsageItem {
  readonly runId: number;
  readonly createdAt: string;
  readonly date: string;
  readonly resolved: ResolvedTarget;
  readonly stage: CostDashboardStage;
  readonly cost: number;
  readonly turns: number;
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheCreate: number;
  readonly predicted: boolean;
}

export interface GitAcc {
  commits: Set<string>;
  fallbackCommitCount: number;
  projCommits: Set<string>;
  projFallbackCommitCount: number;
  leafAdditions: number;
  leafDeletions: number;
  leafPrCount: number;
  projAdditions: number;
  projDeletions: number;
}

export interface DayAct {
  cost: number;
  runs: Set<number>;
  input: number;
  output: number;
  cacheRead: number;
  cacheCreate: number;
  stages: Record<CostDashboardStage, number>;
  stageLeadSec: Record<CostDashboardStage, number>;
  measuredCost: number;
  measuredRuns: Set<number>;
  measuredInput: number;
  measuredOutput: number;
  measuredCacheRead: number;
  measuredCacheCreate: number;
  measuredStages: Record<CostDashboardStage, number>;
  measuredStageLeadSec: Record<CostDashboardStage, number>;
  prs: number;
  prsLeaf: number;
  prsProj: number;
  commits: number;
  additions: number;
  deletions: number;
  prAiOnly: number;
  prAiDevHumanReview: number;
  prAiAndHumanDev: number;
  prHumanOnly: number;
}

export const newUsageAcc = (): UsageAcc => ({
  cost: 0,
  runs: new Set(),
  turns: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheCreate: 0,
});

export const addItemToAcc = (a: UsageAcc, item: InternalUsageItem): void => {
  a.cost += item.cost;
  a.runs.add(item.runId);
  a.turns += item.turns;
  a.input += item.input;
  a.output += item.output;
  a.cacheRead += item.cacheRead;
  a.cacheCreate += item.cacheCreate;
};

export const emptyStages = (): Record<CostDashboardStage, number> => ({
  Decompose: 0,
  Spec: 0,
  Implement: 0,
  Review: 0,
  Revise: 0,
  Other: 0,
});

export const newGitAcc = (): GitAcc => ({
  commits: new Set(),
  fallbackCommitCount: 0,
  projCommits: new Set(),
  projFallbackCommitCount: 0,
  leafAdditions: 0,
  leafDeletions: 0,
  leafPrCount: 0,
  projAdditions: 0,
  projDeletions: 0,
});

export const toGitFields = (g: GitAcc | undefined) => {
  const add = g ? (g.leafPrCount > 0 ? g.leafAdditions : g.projAdditions) : 0;
  const del = g ? (g.leafPrCount > 0 ? g.leafDeletions : g.projDeletions) : 0;
  const cnt = g
    ? g.leafPrCount > 0
      ? g.commits.size + g.fallbackCommitCount
      : g.projCommits.size + g.projFallbackCommitCount
    : 0;
  return {
    commitCount: new CountVo(cnt),
    additions: new CountVo(add),
    deletions: new CountVo(del),
    changedLines: new CountVo(add + del),
  };
};

export const newDayAct = (): DayAct => ({
  cost: 0,
  runs: new Set(),
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheCreate: 0,
  stages: emptyStages(),
  stageLeadSec: emptyStages(),
  measuredCost: 0,
  measuredRuns: new Set(),
  measuredInput: 0,
  measuredOutput: 0,
  measuredCacheRead: 0,
  measuredCacheCreate: 0,
  measuredStages: emptyStages(),
  measuredStageLeadSec: emptyStages(),
  prs: 0,
  prsLeaf: 0,
  prsProj: 0,
  commits: 0,
  additions: 0,
  deletions: 0,
  prAiOnly: 0,
  prAiDevHumanReview: 0,
  prAiAndHumanDev: 0,
  prHumanOnly: 0,
});

export const toTotalsDto = (a: UsageAcc): CostDashboardTotalsDto => {
  const denom = a.input + a.cacheRead + a.cacheCreate;
  return {
    totalCostUsd: new UsdCostVo(Math.max(0, a.cost)),
    runCount: new CountVo(a.runs.size),
    numTurns: new CountVo(Math.max(0, Math.round(a.turns))),
    inputTokens: new CountVo(Math.max(0, Math.round(a.input))),
    outputTokens: new CountVo(Math.max(0, Math.round(a.output))),
    cacheReadInputTokens: new CountVo(Math.max(0, Math.round(a.cacheRead))),
    cacheCreationInputTokens: new CountVo(
      Math.max(0, Math.round(a.cacheCreate)),
    ),
    cacheReadRate: new RateVo(
      denom > 0 ? Math.min(1, Math.max(0, a.cacheRead / denom)) : 0,
    ),
  };
};

export const toStageCostDtos = (
  m: Readonly<Record<CostDashboardStage, number>>,
): readonly CostDashboardStageCostDto[] =>
  STAGES.map((s) => ({
    stage: new TextVo(s),
    totalCostUsd: new UsdCostVo(Math.max(0, m[s])),
  }));

export const runDate = (createdAt: string): string | null => {
  const t = Date.parse(createdAt);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
};

export const isoDay = (s: string | undefined): string | null =>
  s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? runDate(`${s}T00:00:00Z`) : null;

export const expandDateSpan = (start: string, end: string): string[] => {
  const sMs = Date.parse(`${start}T00:00:00Z`);
  const eMs = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(sMs) || Number.isNaN(eMs) || eMs < sMs) return [];
  const days = Math.round((eMs - sMs) / 86_400_000);
  if (days > 400) return [];
  const out: string[] = [];
  for (let i = 0; i <= days; i++) {
    out.push(new Date(sMs + i * 86_400_000).toISOString().slice(0, 10));
  }
  return out;
};

export const isDateInRange = (
  date: string,
  lifecycle: boolean,
  from: string | undefined,
  to: string | undefined,
): boolean => {
  if (lifecycle) return true;
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
};

export const matchesTargetFilter = (
  resolved: ResolvedTarget,
  fProject: number | undefined,
  fIssue: number | undefined,
): boolean => {
  if (fProject !== undefined && resolved.project !== fProject) return false;
  if (fIssue !== undefined && resolved.issue !== fIssue) return false;
  return true;
};

export const isExcludedWorkflow = (workflowName: string): boolean => {
  const n = workflowName.toLowerCase();
  return EXCLUDED_WORKFLOWS.some((w) => n.includes(w));
};

export const resolveStageFromRecord = (
  rec: ClaudeUsageRecordDto,
  workflowName: string,
): CostDashboardStage => {
  const s = rec.stage?.getValue();
  const hit = STAGES.find((x) => x.toLowerCase() === s?.toLowerCase());
  if (hit) return hit;
  return (
    STAGE_BY_WORKFLOW.find(([re]) => re.test(workflowName))?.[1] ?? "Other"
  );
};

export const isAiPullRequest = (pr: CostDashboardPullRequestDto): boolean =>
  pr.hasAiCommit.getValue() ||
  (pr.commits.length === 0 && pr.isAiAuthor.getValue());

export class CostDashboardTargetResolver {
  readonly parentOf: ReadonlyMap<number, number>;
  readonly projectSet: ReadonlySet<number>;
  private readonly prByNumber: ReadonlyMap<number, CostDashboardPullRequestDto>;

  constructor(
    private readonly branchLogic: IBranchLogic,
    private readonly input: CostDashboardInputDto,
  ) {
    const parentMap = new Map<number, number>();
    for (const r of input.relations) {
      if (r.parentIssueNumber !== null) {
        parentMap.set(r.issueNumber.getValue(), r.parentIssueNumber.getValue());
      }
    }
    const projects = new Set<number>(parentMap.values());
    for (const s of input.issueStates ?? []) {
      if (s.isProject.getValue()) projects.add(s.issueNumber.getValue());
    }
    const prMap = new Map<number, CostDashboardPullRequestDto>();
    for (const pr of input.pullRequests ?? []) {
      prMap.set(pr.number.getValue(), pr);
    }
    this.parentOf = parentMap;
    this.projectSet = projects;
    this.prByNumber = prMap;
  }

  isProjectPrBranch(headBranch: string): boolean {
    return (
      this.branchLogic.isProjectIntegrationBranch(
        this.input.branchPatterns.projectBase.getValue(),
        headBranch,
      ) ||
      /^feature\/tag-/.test(headBranch) ||
      LEGACY_PROJECT_BRANCH_RE.test(headBranch)
    );
  }

  private extractBranchTarget(
    headBranch: string,
  ): { readonly issue: number; readonly isProject: boolean } | null {
    const p = this.input.branchPatterns;
    const base = this.branchLogic.isProjectIntegrationBranch(
      p.projectBase.getValue(),
      headBranch,
    )
      ? this.branchLogic.extractIssueNumberFromBranch(headBranch, [
          p.projectBase.getValue(),
        ])
      : null;
    if (base) {
      return { issue: base.getValue(), isProject: true };
    }
    const configuredIssue = this.branchLogic.extractIssueNumberFromBranch(
      headBranch,
      [p.issue.getValue(), p.childIssue?.getValue()].filter(
        (x): x is string => !!x,
      ),
    );
    if (configuredIssue) {
      return { issue: configuredIssue.getValue(), isProject: false };
    }
    const legacyProj = LEGACY_PROJECT_BRANCH_RE.exec(headBranch);
    if (legacyProj?.[1]) {
      const n = Number(legacyProj[1]);
      if (Number.isSafeInteger(n) && n > 0) {
        return { issue: n, isProject: true };
      }
    }
    const legacyIss = LEGACY_ISSUE_BRANCH_RE.exec(headBranch);
    if (legacyIss?.[1]) {
      const n = Number(legacyIss[1]);
      if (Number.isSafeInteger(n) && n > 0) {
        return { issue: n, isProject: false };
      }
    }
    return null;
  }

  resolveRecord(
    rec: ClaudeUsageRecordDto,
    headBranch: string,
  ): ResolvedTarget | null {
    let issue = rec.issueNumber?.getValue();
    let project = rec.parentIssueNumber?.getValue();
    if (issue === undefined && rec.pullRequestNumber !== undefined) {
      const pr = this.prByNumber.get(rec.pullRequestNumber.getValue());
      if (pr) {
        if (pr.linkedIssueNumber !== undefined) {
          issue = pr.linkedIssueNumber.getValue();
        } else {
          const fromPr = this.extractBranchTarget(pr.headBranch.getValue());
          if (fromPr) {
            issue = fromPr.issue;
            if (fromPr.isProject) project ??= fromPr.issue;
          }
        }
      }
    }
    if (issue === undefined) {
      const fromBranch = this.extractBranchTarget(headBranch);
      if (fromBranch) {
        issue = fromBranch.issue;
        if (fromBranch.isProject) project ??= fromBranch.issue;
      }
    }
    if (issue === undefined) return null;
    project ??= this.parentOf.get(issue);
    if (project === undefined && this.projectSet.has(issue)) project = issue;
    return {
      issue,
      project: project ?? null,
      isProjectLevel: project === issue,
    };
  }

  resolvePrTarget(pr: CostDashboardPullRequestDto): ResolvedTarget | null {
    const rec: ClaudeUsageRecordDto = {
      prompt: new TextVo("pr"),
      ...(pr.linkedIssueNumber ? { issueNumber: pr.linkedIssueNumber } : {}),
    };
    return this.resolveRecord(rec, pr.headBranch.getValue());
  }

  /** 子／単体 PR の変更行数中央値から √(lines / median) スケーリング係数を算出する。 */
  buildLeafPrLineScaler(): {
    readonly leafPrLinesByIssue: ReadonlyMap<number, number>;
    readonly lineFactor: (lines: number | undefined) => number;
  } {
    const leafPrLinesByIssue = new Map<number, number>();
    const samples: number[] = [];
    for (const pr of this.input.pullRequests ?? []) {
      if (this.isProjectPrBranch(pr.headBranch.getValue())) continue;
      if (!isAiPullRequest(pr)) continue;
      const lines = pr.additions.getValue() + pr.deletions.getValue();
      if (lines > 0) samples.push(lines);
      const t = this.resolvePrTarget(pr);
      if (t && !t.isProjectLevel) {
        leafPrLinesByIssue.set(
          t.issue,
          Math.max(leafPrLinesByIssue.get(t.issue) ?? 0, lines),
        );
      }
    }
    samples.sort((a, b) => a - b);
    const median =
      samples.length > 0
        ? (samples[Math.floor(samples.length / 2)] ?? 250)
        : 250;
    const lineFactor = (lines: number | undefined): number => {
      if (!lines || lines <= 0 || median <= 0) return 1;
      return Math.min(2.2, Math.max(0.55, Math.sqrt(lines / median)));
    };
    return { leafPrLinesByIssue, lineFactor };
  }
}
