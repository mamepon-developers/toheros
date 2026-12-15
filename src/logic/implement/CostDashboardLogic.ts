import { inject, injectable } from "inversify";
import type {
  ClaudeUsageRecordDto,
  CostDashboardDailyActivityDto,
  CostDashboardDailyDto,
  CostDashboardInputDto,
  CostDashboardIssueDto,
  CostDashboardPeriodSummaryDto,
  CostDashboardProjectDto,
  CostDashboardPullRequestDto,
  CostDashboardResultDto,
  CostDashboardStageCostDto,
  CostDashboardTotalsDto,
} from "../../../core/entities/dto/index.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
  RateVo,
  TextVo,
  UsdCostVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../interfaces/IBranchLogic.ts";
import type { ICostDashboardLogic } from "../interfaces/ICostDashboardLogic.ts";

type CostDashboardStage =
  | "Decompose"
  | "Spec"
  | "Implement"
  | "Review"
  | "Revise"
  | "Other";

const STAGES: readonly CostDashboardStage[] = [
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

interface Resolved {
  readonly issue: number;
  /** Project 番号（単体 Issue は null）。 */
  readonly project: number | null;
  /** Project 自身への統合コスト（issue === project）。 */
  readonly isProjectLevel: boolean;
}

interface Acc {
  cost: number;
  runs: Set<number>;
  turns: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheCreate: number;
}

interface StageBaseline {
  cost: number;
  turns: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheCreate: number;
}

interface InternalItem {
  readonly runId: number;
  readonly createdAt: string;
  readonly date: string;
  readonly resolved: Resolved;
  readonly stage: CostDashboardStage;
  readonly cost: number;
  readonly turns: number;
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheCreate: number;
  readonly predicted: boolean;
}

const newAcc = (): Acc => ({
  cost: 0,
  runs: new Set(),
  turns: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheCreate: 0,
});

const emptyStages = (): Record<CostDashboardStage, number> => ({
  Decompose: 0,
  Spec: 0,
  Implement: 0,
  Review: 0,
  Revise: 0,
  Other: 0,
});

interface GitAcc {
  commits: Set<string>;
  fallbackCommitCount: number;
  leafAdditions: number;
  leafDeletions: number;
  leafPrCount: number;
  projAdditions: number;
  projDeletions: number;
}

const newGitAcc = (): GitAcc => ({
  commits: new Set(),
  fallbackCommitCount: 0,
  leafAdditions: 0,
  leafDeletions: 0,
  leafPrCount: 0,
  projAdditions: 0,
  projDeletions: 0,
});

const DEFAULT_STAGE_DURATION_SEC: Readonly<Record<CostDashboardStage, number>> =
  {
    Decompose: 120,
    Spec: 75,
    Implement: 180,
    Review: 60,
    Revise: 150,
    Other: 60,
  };

interface DayAct {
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

const newDayAct = (): DayAct => ({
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

const toTotals = (a: Acc): CostDashboardTotalsDto => {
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

const toStageCosts = (
  m: Readonly<Record<CostDashboardStage, number>>,
): readonly CostDashboardStageCostDto[] =>
  STAGES.map((s) => ({
    stage: new TextVo(s),
    totalCostUsd: new UsdCostVo(Math.max(0, m[s])),
  }));

const runDate = (createdAt: string): string | null => {
  const t = Date.parse(createdAt);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
};

const isoDay = (s: string | undefined): string | null =>
  s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? runDate(`${s}T00:00:00Z`) : null;

const expandDateSpan = (start: string, end: string): string[] => {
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

const DEFAULT_BASELINES: Readonly<
  Record<
    "implementAgent" | "reviseAgent" | "Spec" | "Decompose" | "Review",
    StageBaseline
  >
> = {
  implementAgent: {
    cost: 0.28,
    turns: 12,
    input: 24,
    output: 12500,
    cacheRead: 540000,
    cacheCreate: 42000,
  },
  reviseAgent: {
    cost: 0.21,
    turns: 9,
    input: 18,
    output: 9000,
    cacheRead: 390000,
    cacheCreate: 32000,
  },
  Spec: {
    cost: 0.042,
    turns: 2,
    input: 6,
    output: 2600,
    cacheRead: 42000,
    cacheCreate: 24000,
  },
  Decompose: {
    cost: 0.145,
    turns: 4,
    input: 6,
    output: 8800,
    cacheRead: 34000,
    cacheCreate: 22000,
  },
  Review: {
    cost: 0.024,
    turns: 1,
    input: 4,
    output: 1100,
    cacheRead: 25000,
    cacheCreate: 18000,
  },
};

const scaleBaseline = (b: StageBaseline, factor: number): StageBaseline => ({
  cost: b.cost * factor,
  turns: Math.max(1, Math.round(b.turns * factor)),
  input: Math.max(1, Math.round(b.input * factor)),
  output: Math.max(1, Math.round(b.output * factor)),
  cacheRead: Math.max(0, Math.round(b.cacheRead * factor)),
  cacheCreate: Math.max(0, Math.round(b.cacheCreate * factor)),
});

@injectable()
export class CostDashboardLogic implements ICostDashboardLogic {
  constructor(
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
  ) {}

  aggregate(input: CostDashboardInputDto): CostDashboardResultDto {
    const parentOf = new Map<number, number>();
    for (const r of input.relations)
      if (r.parentIssueNumber !== null)
        parentOf.set(r.issueNumber.getValue(), r.parentIssueNumber.getValue());
    const projectSet = new Set<number>(parentOf.values());
    for (const s of input.issueStates ?? []) {
      if (s.isProject.getValue()) projectSet.add(s.issueNumber.getValue());
    }
    const f = input.filter;
    const from = f?.from?.getValue();
    const to = f?.to?.getValue();
    const fProject = f?.project?.getValue();
    const fIssue = f?.issue?.getValue();
    const lifecycle = fProject !== undefined || fIssue !== undefined;
    const enablePrediction = input.enablePrediction?.getValue() === true;

    const allItems: InternalItem[] = [];
    for (const run of input.runs) {
      if (this.isExcluded(run.workflowName.getValue())) continue;
      const date = runDate(run.createdAt.getValue());
      if (date === null) continue;
      for (const rec of run.records) {
        const r = this.resolve(
          rec,
          run.headBranch.getValue(),
          input,
          parentOf,
          projectSet,
        );
        if (!r) continue;
        allItems.push({
          runId: run.runId.getValue(),
          createdAt: run.createdAt.getValue(),
          date,
          resolved: r,
          stage: this.resolveStage(rec, run.workflowName.getValue()),
          cost: rec.totalCostUsd?.getValue() ?? 0,
          turns: rec.numTurns?.getValue() ?? 0,
          input: rec.inputTokens?.getValue() ?? 0,
          output: rec.outputTokens?.getValue() ?? 0,
          cacheRead: rec.cacheReadInputTokens?.getValue() ?? 0,
          cacheCreate: rec.cacheCreationInputTokens?.getValue() ?? 0,
          predicted: false,
        });
      }
    }

    let predictedRecordCount = 0;
    if (enablePrediction) {
      const imputed = this.buildPredictedItems(
        input,
        parentOf,
        projectSet,
        allItems,
      );
      predictedRecordCount = imputed.length;
      allItems.push(...imputed);
    }

    const total = newAcc();
    const measuredTotal = newAcc();
    const stages = emptyStages();
    const dailyMap = new Map<string, { cost: number; runs: Set<number> }>();
    const actMap = new Map<string, DayAct>();
    const getAct = (d: string): DayAct => {
      const cur = actMap.get(d) ?? newDayAct();
      actMap.set(d, cur);
      return cur;
    };
    const projects = new Map<
      number,
      { acc: Acc; stages: Record<CostDashboardStage, number> }
    >();
    const issues = new Map<number, { acc: Acc; project: number | null }>();

    const addItemToAcc = (a: Acc, item: InternalItem): void => {
      a.cost += item.cost;
      a.runs.add(item.runId);
      a.turns += item.turns;
      a.input += item.input;
      a.output += item.output;
      a.cacheRead += item.cacheRead;
      a.cacheCreate += item.cacheCreate;
    };

    for (const item of allItems) {
      if (!lifecycle) {
        if (from && item.date < from) continue;
        if (to && item.date > to) continue;
      }
      const r = item.resolved;
      if (fProject !== undefined && r.project !== fProject) continue;
      if (fIssue !== undefined && r.issue !== fIssue) continue;

      addItemToAcc(total, item);
      if (!item.predicted) addItemToAcc(measuredTotal, item);
      stages[item.stage] += item.cost;
      if (r.project !== null) {
        const p = projects.get(r.project) ?? {
          acc: newAcc(),
          stages: emptyStages(),
        };
        projects.set(r.project, p);
        addItemToAcc(p.acc, item);
        p.stages[item.stage] += item.cost;
      }
      if (!r.isProjectLevel) {
        const i = issues.get(r.issue) ?? { acc: newAcc(), project: r.project };
        issues.set(r.issue, i);
        addItemToAcc(i.acc, item);
      }
      const d = dailyMap.get(item.date) ?? { cost: 0, runs: new Set<number>() };
      d.cost += item.cost;
      d.runs.add(item.runId);
      dailyMap.set(item.date, d);

      const da = getAct(item.date);
      da.cost += item.cost;
      da.runs.add(item.runId);
      da.input += item.input;
      da.output += item.output;
      da.cacheRead += item.cacheRead;
      da.cacheCreate += item.cacheCreate;
      da.stages[item.stage] += item.cost;
      if (!item.predicted) {
        da.measuredCost += item.cost;
        da.measuredRuns.add(item.runId);
        da.measuredInput += item.input;
        da.measuredOutput += item.output;
        da.measuredCacheRead += item.cacheRead;
        da.measuredCacheCreate += item.cacheCreate;
        da.measuredStages[item.stage] += item.cost;
      }
    }

    let usedAnthropicApi = false;
    if (
      enablePrediction &&
      !lifecycle &&
      (input.anthropicDaily?.length ?? 0) > 0
    ) {
      for (const apiDay of input.anthropicDaily ?? []) {
        const d = isoDay(apiDay.date.getValue());
        if (!d) continue;
        if (from && d < from) continue;
        if (to && d > to) continue;
        usedAnthropicApi = true;
        const da = getAct(d);
        const apiCost = apiDay.totalCostUsd.getValue();
        const apiIn = apiDay.uncachedInputTokens.getValue();
        const apiOut = apiDay.outputTokens.getValue();
        const apiCr = apiDay.cacheReadInputTokens.getValue();
        const apiCc = apiDay.cacheCreationInputTokens.getValue();

        const prevCost = da.cost;
        const deltaCost = apiCost - prevCost;
        total.cost += deltaCost;
        total.input += apiIn - da.input;
        total.output += apiOut - da.output;
        total.cacheRead += apiCr - da.cacheRead;
        total.cacheCreate += apiCc - da.cacheCreate;

        if (prevCost > 0) {
          const ratio = apiCost / prevCost;
          for (const s of STAGES) {
            const nextS = da.stages[s] * ratio;
            stages[s] += nextS - da.stages[s];
            da.stages[s] = nextS;
          }
        } else if (apiCost > 0) {
          da.stages.Other += apiCost;
          stages.Other += apiCost;
        }
        da.cost = apiCost;
        da.input = apiIn;
        da.output = apiOut;
        da.cacheRead = apiCr;
        da.cacheCreate = apiCc;
        const dm = dailyMap.get(d) ?? { cost: 0, runs: new Set<number>() };
        dm.cost = apiCost;
        dailyMap.set(d, dm);
      }
    }

    const seenCommits = new Set<string>();
    const completedProjects = new Set<number>();
    const completedIssues = new Set<number>();
    const projectGit = new Map<number, GitAcc>();
    const issueGit = new Map<number, GitAcc>();
    const getProjectGit = (n: number): GitAcc => {
      const cur = projectGit.get(n) ?? newGitAcc();
      projectGit.set(n, cur);
      return cur;
    };
    const getIssueGit = (n: number): GitAcc => {
      const cur = issueGit.get(n) ?? newGitAcc();
      issueGit.set(n, cur);
      return cur;
    };

    for (const st of input.issueStates ?? []) {
      if (!st.isClosed.getValue()) continue;
      const num = st.issueNumber.getValue();
      const isProj = st.isProject.getValue() || projectSet.has(num);
      if (lifecycle) {
        const proj = isProj ? num : (parentOf.get(num) ?? null);
        if (fProject !== undefined && proj !== fProject) continue;
        if (fIssue !== undefined && num !== fIssue) continue;
      } else {
        const cd = st.closedAt ? runDate(st.closedAt.getValue()) : null;
        if (!cd) continue;
        if (from && cd < from) continue;
        if (to && cd > to) continue;
      }
      if (isProj) completedProjects.add(num);
      else completedIssues.add(num);
    }

    for (const pr of input.pullRequests ?? []) {
      const prDate = runDate(pr.createdAt.getValue());
      if (prDate === null) continue;
      const prTarget = this.resolvePrTarget(pr, input, parentOf, projectSet);
      if (lifecycle) {
        if (!prTarget) continue;
        if (fProject !== undefined && prTarget.project !== fProject) continue;
        if (fIssue !== undefined && prTarget.issue !== fIssue) continue;
      }
      if (prTarget && pr.mergedAt) {
        const md = runDate(pr.mergedAt.getValue());
        const mInRange =
          lifecycle ||
          (md !== null && (!from || md >= from) && (!to || md <= to));
        if (mInRange) {
          if (prTarget.isProjectLevel) completedProjects.add(prTarget.issue);
          else completedIssues.add(prTarget.issue);
        }
      }
      const head = pr.headBranch.getValue();
      const isProj =
        this.branchLogic.isProjectIntegrationBranch(
          input.branchPatterns.projectBase.getValue(),
          head,
        ) || /^feature\/tag-/.test(head);
      const prInRange =
        lifecycle || ((!from || prDate >= from) && (!to || prDate <= to));
      if (prInRange) {
        const da = getAct(prDate);
        const prAdd = pr.additions.getValue();
        const prDel = pr.deletions.getValue();
        da.prs += 1;
        if (isProj) {
          da.prsProj += 1;
        } else {
          da.prsLeaf += 1;
          da.additions += prAdd;
          da.deletions += prDel;
        }
        if (prTarget) {
          if (!prTarget.isProjectLevel) {
            const ig = getIssueGit(prTarget.issue);
            if (isProj) {
              ig.projAdditions += prAdd;
              ig.projDeletions += prDel;
            } else {
              ig.leafAdditions += prAdd;
              ig.leafDeletions += prDel;
              ig.leafPrCount += 1;
            }
          }
          if (prTarget.project !== null) {
            const pg = getProjectGit(prTarget.project);
            if (isProj) {
              pg.projAdditions += prAdd;
              pg.projDeletions += prDel;
            } else {
              pg.leafAdditions += prAdd;
              pg.leafDeletions += prDel;
              pg.leafPrCount += 1;
            }
          }
        }
        const hasAi =
          pr.hasAiCommit.getValue() ||
          (pr.commits.length === 0 && pr.isAiAuthor.getValue());
        const hasHuman = pr.hasHumanCommit.getValue() || !hasAi;
        if (hasAi && hasHuman) {
          da.prAiAndHumanDev += 1;
        } else if (hasAi) {
          if (pr.hasHumanReview.getValue()) da.prAiDevHumanReview += 1;
          else da.prAiOnly += 1;
        } else {
          da.prHumanOnly += 1;
        }
      }
      for (const c of pr.commits) {
        const oid = c.oid.getValue();
        const cDate = runDate(c.committedAt.getValue()) ?? prDate;
        const cInRange =
          lifecycle || ((!from || cDate >= from) && (!to || cDate <= to));
        if (cInRange && prTarget) {
          if (!prTarget.isProjectLevel) {
            const ig = getIssueGit(prTarget.issue);
            if (oid) ig.commits.add(oid);
            else ig.fallbackCommitCount += 1;
          }
          if (prTarget.project !== null) {
            const pg = getProjectGit(prTarget.project);
            if (oid) pg.commits.add(oid);
            else pg.fallbackCommitCount += 1;
          }
        }
        if (oid && seenCommits.has(oid)) continue;
        if (oid) seenCommits.add(oid);
        if (!cInRange) continue;
        getAct(cDate).commits += 1;
      }
    }

    this.accumulateStageLeadTimes(
      input,
      parentOf,
      projectSet,
      false,
      lifecycle,
      from,
      to,
      fProject,
      fIssue,
      (date, stage, sec) => {
        const da = getAct(date);
        da.measuredStageLeadSec[stage] += sec;
        if (!enablePrediction) {
          da.stageLeadSec[stage] += sec;
        }
      },
    );
    if (enablePrediction) {
      this.accumulateStageLeadTimes(
        input,
        parentOf,
        projectSet,
        true,
        lifecycle,
        from,
        to,
        fProject,
        fIssue,
        (date, stage, sec) => {
          getAct(date).stageLeadSec[stage] += sec;
        },
      );
    }

    const toGitFields = (g: GitAcc | undefined) => {
      const add = g
        ? g.leafPrCount > 0
          ? g.leafAdditions
          : g.projAdditions
        : 0;
      const del = g
        ? g.leafPrCount > 0
          ? g.leafDeletions
          : g.projDeletions
        : 0;
      const cnt = g ? g.commits.size + g.fallbackCommitCount : 0;
      return {
        commitCount: new CountVo(cnt),
        additions: new CountVo(add),
        deletions: new CountVo(del),
        changedLines: new CountVo(add + del),
      };
    };

    const issueDto = (n: number, a: Acc): CostDashboardIssueDto => ({
      issueNumber: new IssueNumber(n),
      totals: toTotals(a),
      ...toGitFields(issueGit.get(n)),
    });
    const projectDtos: CostDashboardProjectDto[] = [...projects.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([n, p]) => ({
        projectNumber: new IssueNumber(n),
        totals: toTotals(p.acc),
        stages: toStageCosts(p.stages),
        issues: [...issues.entries()]
          .filter(([, i]) => i.project === n)
          .sort((a, b) => a[0] - b[0])
          .map(([num, i]) => issueDto(num, i.acc)),
        ...toGitFields(projectGit.get(n)),
      }));
    const standalone = [...issues.entries()]
      .filter(([, i]) => i.project === null)
      .sort((a, b) => a[0] - b[0])
      .map(([num, i]) => issueDto(num, i.acc));
    const daily: CostDashboardDailyDto[] = [...dailyMap.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, d]) => ({
        date: new TextVo(date),
        totalCostUsd: new UsdCostVo(Math.max(0, d.cost)),
        runCount: new CountVo(d.runs.size),
      }));

    const avg = (
      xs: readonly { totals: CostDashboardTotalsDto }[],
    ): UsdCostVo => new UsdCostVo(avgNum(xs));
    const avgNum = (
      xs: readonly { totals: CostDashboardTotalsDto }[],
    ): number =>
      xs.length === 0
        ? 0
        : xs.reduce((s, x) => s + x.totals.totalCostUsd.getValue(), 0) /
          xs.length;
    const allIssues = [...projectDtos.flatMap((p) => p.issues), ...standalone];
    const dailyActivity = this.buildDailyActivity(actMap, lifecycle, from, to);
    const summary = this.buildSummary(
      dailyActivity,
      fProject,
      fIssue,
      from,
      to,
      completedProjects.size,
      completedIssues.size,
      predictedRecordCount,
      usedAnthropicApi,
      measuredTotal,
    );

    return {
      totals: toTotals(total),
      stages: toStageCosts(stages),
      daily,
      projects: projectDtos,
      standaloneIssues: standalone,
      projectAverageCostUsd: avg(projectDtos),
      issueAverageCostUsd: avg(allIssues),
      dailyActivity,
      summary,
    };
  }

  private buildPredictedItems(
    input: CostDashboardInputDto,
    parentOf: ReadonlyMap<number, number>,
    projectSet: ReadonlySet<number>,
    measuredItems: readonly InternalItem[],
  ): InternalItem[] {
    const baselines = this.deriveBaselines(input);
    const leafPrLinesByIssue = new Map<number, number>();
    const leafLineSamples: number[] = [];
    for (const pr of input.pullRequests ?? []) {
      const head = pr.headBranch.getValue();
      const isProj =
        this.branchLogic.isProjectIntegrationBranch(
          input.branchPatterns.projectBase.getValue(),
          head,
        ) || /^feature\/tag-/.test(head);
      if (isProj) continue;
      const lines = pr.additions.getValue() + pr.deletions.getValue();
      if (lines > 0) leafLineSamples.push(lines);
      const t = this.resolvePrTarget(pr, input, parentOf, projectSet);
      if (t && !t.isProjectLevel) {
        leafPrLinesByIssue.set(
          t.issue,
          Math.max(leafPrLinesByIssue.get(t.issue) ?? 0, lines),
        );
      }
    }
    leafLineSamples.sort((a, b) => a - b);
    const medianLines =
      leafLineSamples.length > 0
        ? (leafLineSamples[Math.floor(leafLineSamples.length / 2)] ?? 250)
        : 250;
    const lineFactor = (lines: number | undefined): number => {
      if (!lines || lines <= 0 || medianLines <= 0) return 1;
      return Math.min(2.2, Math.max(0.55, Math.sqrt(lines / medianLines)));
    };

    const out: InternalItem[] = [];
    const coveredIssues = new Set<number>();
    const decomposedProjects = new Set<number>();
    for (const item of measuredItems) {
      coveredIssues.add(item.resolved.issue);
      if (item.stage === "Decompose" && item.resolved.project !== null) {
        decomposedProjects.add(item.resolved.project);
      }
    }

    // 1. Pre-v2.11.0 partial runs: logged acceptance-checker / revision-summarizer without runAgent
    for (const run of input.runs) {
      if (this.isExcluded(run.workflowName.getValue())) continue;
      const date = runDate(run.createdAt.getValue());
      if (!date) continue;
      const prompts = run.records.map((r) => r.prompt.getValue().toLowerCase());
      const hasAccept = prompts.some((p) => p.includes("acceptance-checker"));
      const hasImplAgent = prompts.some((p) => p.includes("implementer"));
      const hasRevSum = prompts.some((p) => p.includes("revision-summarizer"));
      const hasRevAgent = prompts.some(
        (p) => p.includes("pr-reviser") || p.includes("conflict-resolver"),
      );
      const anchorRec = run.records[0];
      if (!anchorRec) continue;
      const resolved = this.resolve(
        anchorRec,
        run.headBranch.getValue(),
        input,
        parentOf,
        projectSet,
      );
      if (!resolved) continue;
      const factor = lineFactor(leafPrLinesByIssue.get(resolved.issue));
      if (hasAccept && !hasImplAgent) {
        const b = scaleBaseline(baselines.implementAgent, factor);
        out.push({
          runId: run.runId.getValue(),
          createdAt: run.createdAt.getValue(),
          date,
          resolved,
          stage: "Implement",
          ...b,
          predicted: true,
        });
      }
      if (hasRevSum && !hasRevAgent) {
        const b = scaleBaseline(baselines.reviseAgent, factor);
        out.push({
          runId: run.runId.getValue(),
          createdAt: run.createdAt.getValue(),
          date,
          resolved,
          stage: "Revise",
          ...b,
          predicted: true,
        });
      }
    }

    // 2. Pre-[claude-usage] AI PRs whose Issue / Project has zero measured records
    let synthRunId = -1;
    const sortedPrs = [...(input.pullRequests ?? [])].sort((a, b) =>
      a.createdAt.getValue() < b.createdAt.getValue() ? -1 : 1,
    );
    for (const pr of sortedPrs) {
      const hasAi =
        pr.hasAiCommit.getValue() ||
        (pr.commits.length === 0 && pr.isAiAuthor.getValue());
      if (!hasAi) continue;
      const date = runDate(pr.createdAt.getValue());
      if (!date) continue;
      const resolved = this.resolvePrTarget(pr, input, parentOf, projectSet);
      if (!resolved) continue;

      if (
        resolved.project !== null &&
        !decomposedProjects.has(resolved.project)
      ) {
        decomposedProjects.add(resolved.project);
        const projResolved: Resolved = {
          issue: resolved.project,
          project: resolved.project,
          isProjectLevel: true,
        };
        out.push({
          runId: synthRunId--,
          createdAt: pr.createdAt.getValue(),
          date,
          resolved: projResolved,
          stage: "Decompose",
          ...baselines.Decompose,
          predicted: true,
        });
      }

      if (resolved.isProjectLevel) {
        if (!coveredIssues.has(resolved.issue)) {
          out.push({
            runId: synthRunId--,
            createdAt: pr.createdAt.getValue(),
            date,
            resolved,
            stage: "Review",
            ...baselines.Review,
            predicted: true,
          });
        }
        continue;
      }

      if (coveredIssues.has(resolved.issue)) continue;
      coveredIssues.add(resolved.issue);

      const lines = pr.additions.getValue() + pr.deletions.getValue();
      const factor = lineFactor(lines);
      const implB = scaleBaseline(baselines.implementAgent, factor);
      out.push(
        {
          runId: synthRunId--,
          createdAt: pr.createdAt.getValue(),
          date,
          resolved,
          stage: "Spec",
          ...baselines.Spec,
          predicted: true,
        },
        {
          runId: synthRunId--,
          createdAt: pr.createdAt.getValue(),
          date,
          resolved,
          stage: "Implement",
          ...implB,
          predicted: true,
        },
        {
          runId: synthRunId--,
          createdAt: pr.createdAt.getValue(),
          date,
          resolved,
          stage: "Review",
          ...baselines.Review,
          predicted: true,
        },
      );
      const aiCommits = pr.commits.filter((c) =>
        c.isAiAuthor.getValue(),
      ).length;
      const revCycles = Math.min(3, Math.max(0, aiCommits - 1));
      for (let k = 0; k < revCycles; k++) {
        const revB = scaleBaseline(baselines.reviseAgent, factor);
        out.push({
          runId: synthRunId--,
          createdAt: pr.createdAt.getValue(),
          date,
          resolved,
          stage: "Revise",
          ...revB,
          predicted: true,
        });
      }
    }
    return out;
  }

  private deriveBaselines(input: CostDashboardInputDto): {
    implementAgent: StageBaseline;
    reviseAgent: StageBaseline;
    Spec: StageBaseline;
    Decompose: StageBaseline;
    Review: StageBaseline;
  } {
    const buckets: Record<string, StageBaseline[]> = {
      implementAgent: [],
      reviseAgent: [],
      Spec: [],
      Decompose: [],
      Review: [],
    };
    for (const run of input.runs) {
      if (this.isExcluded(run.workflowName.getValue())) continue;
      for (const rec of run.records) {
        const cost = rec.totalCostUsd?.getValue();
        if (cost === undefined || cost <= 0) continue;
        const sample: StageBaseline = {
          cost,
          turns: rec.numTurns?.getValue() ?? 1,
          input: rec.inputTokens?.getValue() ?? 0,
          output: rec.outputTokens?.getValue() ?? 0,
          cacheRead: rec.cacheReadInputTokens?.getValue() ?? 0,
          cacheCreate: rec.cacheCreationInputTokens?.getValue() ?? 0,
        };
        const p = rec.prompt.getValue().toLowerCase();
        if (p.includes("implementer")) buckets.implementAgent?.push(sample);
        else if (p.includes("pr-reviser") || p.includes("conflict-resolver"))
          buckets.reviseAgent?.push(sample);
        else if (p.includes("spec-writer")) buckets.Spec?.push(sample);
        else if (p.includes("project-decomposer"))
          buckets.Decompose?.push(sample);
        else if (p.includes("review-judge")) buckets.Review?.push(sample);
      }
    }
    const meanOf = (
      samples: readonly StageBaseline[],
      fallback: StageBaseline,
    ): StageBaseline => {
      if (samples.length === 0) return fallback;
      const n = samples.length;
      const sum = samples.reduce(
        (a, s) => ({
          cost: a.cost + s.cost,
          turns: a.turns + s.turns,
          input: a.input + s.input,
          output: a.output + s.output,
          cacheRead: a.cacheRead + s.cacheRead,
          cacheCreate: a.cacheCreate + s.cacheCreate,
        }),
        {
          cost: 0,
          turns: 0,
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheCreate: 0,
        },
      );
      return {
        cost: sum.cost / n,
        turns: Math.max(1, Math.round(sum.turns / n)),
        input: Math.round(sum.input / n),
        output: Math.round(sum.output / n),
        cacheRead: Math.round(sum.cacheRead / n),
        cacheCreate: Math.round(sum.cacheCreate / n),
      };
    };
    const implBase = meanOf(
      buckets.implementAgent ?? [],
      DEFAULT_BASELINES.implementAgent,
    );
    const revFallback =
      (buckets.implementAgent?.length ?? 0) > 0
        ? scaleBaseline(implBase, 0.75)
        : DEFAULT_BASELINES.reviseAgent;
    return {
      implementAgent: implBase,
      reviseAgent: meanOf(buckets.reviseAgent ?? [], revFallback),
      Spec: meanOf(buckets.Spec ?? [], DEFAULT_BASELINES.Spec),
      Decompose: meanOf(buckets.Decompose ?? [], DEFAULT_BASELINES.Decompose),
      Review: meanOf(buckets.Review ?? [], DEFAULT_BASELINES.Review),
    };
  }

  private buildSummary(
    dailyActivity: readonly CostDashboardDailyActivityDto[],
    fProject: number | undefined,
    fIssue: number | undefined,
    from: string | undefined,
    to: string | undefined,
    completedProjects: number,
    completedIssues: number,
    predictedRecordCount: number,
    usedAnthropicApi: boolean,
    measuredTotal: Acc,
  ): CostDashboardPeriodSummaryDto {
    let periodLabel = "全期間";
    if (fProject !== undefined) {
      periodLabel = `Project #${fProject} (全期間)`;
    } else if (fIssue !== undefined) {
      periodLabel = `Issue #${fIssue} (全期間)`;
    } else if (dailyActivity.length > 0) {
      const first = dailyActivity[0]?.date.getValue() ?? "";
      const last =
        dailyActivity[dailyActivity.length - 1]?.date.getValue() ?? "";
      periodLabel =
        first === last
          ? first
          : `${first} 〜 ${last} (${dailyActivity.length}日間)`;
    } else if (from || to) {
      periodLabel = `${from ?? "*"} 〜 ${to ?? "*"}`;
    }
    const totalAdditions = dailyActivity.reduce(
      (s, d) => s + d.additions.getValue(),
      0,
    );
    const totalDeletions = dailyActivity.reduce(
      (s, d) => s + d.deletions.getValue(),
      0,
    );
    return {
      periodLabel: new TextVo(periodLabel),
      completedProjectCount: new CountVo(completedProjects),
      completedIssueCount: new CountVo(completedIssues),
      totalAdditions: new CountVo(totalAdditions),
      totalDeletions: new CountVo(totalDeletions),
      predictedRecordCount: new CountVo(predictedRecordCount),
      usedAnthropicApi: new FlagVo(usedAnthropicApi),
      measuredTotals: toTotals(measuredTotal),
    };
  }

  private buildDailyActivity(
    actMap: ReadonlyMap<string, DayAct>,
    lifecycle: boolean,
    from: string | undefined,
    to: string | undefined,
  ): readonly CostDashboardDailyActivityDto[] {
    const observed = [...actMap.keys()].sort();
    const fStart = !lifecycle ? isoDay(from) : null;
    const fEnd = !lifecycle ? isoDay(to) : null;
    let dates: string[] = [];
    if (fStart && fEnd && fStart <= fEnd) {
      dates = expandDateSpan(fStart, fEnd);
    } else if (observed.length > 0) {
      const start =
        fStart && fStart < observed[0] ? fStart : (observed[0] ?? "");
      const end =
        fEnd && fEnd > observed[observed.length - 1]
          ? fEnd
          : (observed[observed.length - 1] ?? "");
      dates = expandDateSpan(start, end);
    }
    if (dates.length === 0 && observed.length > 0) dates = observed;
    const c = (n: number) => new CountVo(Math.max(0, Math.round(n)));
    const u = (n: number) => new UsdCostVo(Math.max(0, n));
    return dates.map((d) => {
      const a = actMap.get(d) ?? newDayAct();
      return {
        date: new TextVo(d),
        totalCostUsd: u(a.cost),
        runCount: c(a.runs.size),
        uncachedTokens: c(a.input + a.output),
        inputTokens: c(a.input),
        outputTokens: c(a.output),
        cachedTokens: c(a.cacheRead + a.cacheCreate),
        cacheReadInputTokens: c(a.cacheRead),
        cacheCreationInputTokens: c(a.cacheCreate),
        pullRequestCount: c(a.prs),
        leafPullRequestCount: c(a.prsLeaf),
        projectPullRequestCount: c(a.prsProj),
        commitCount: c(a.commits),
        additions: c(a.additions),
        deletions: c(a.deletions),
        changedLines: c(a.additions + a.deletions),
        prAiOnlyCount: c(a.prAiOnly),
        prAiDevHumanReviewCount: c(a.prAiDevHumanReview),
        prAiAndHumanDevCount: c(a.prAiAndHumanDev),
        prHumanOnlyCount: c(a.prHumanOnly),
        stageDecomposeUsd: u(a.stages.Decompose),
        stageSpecUsd: u(a.stages.Spec),
        stageImplementUsd: u(a.stages.Implement),
        stageReviewUsd: u(a.stages.Review),
        stageReviseUsd: u(a.stages.Revise),
        stageOtherUsd: u(a.stages.Other),
        stageDecomposeSec: c(a.stageLeadSec.Decompose),
        stageSpecSec: c(a.stageLeadSec.Spec),
        stageImplementSec: c(a.stageLeadSec.Implement),
        stageReviewSec: c(a.stageLeadSec.Review),
        stageReviseSec: c(a.stageLeadSec.Revise),
        stageOtherSec: c(a.stageLeadSec.Other),
        measuredCostUsd: u(a.measuredCost),
        measuredRunCount: c(a.measuredRuns.size),
        measuredUncachedTokens: c(a.measuredInput + a.measuredOutput),
        measuredInputTokens: c(a.measuredInput),
        measuredOutputTokens: c(a.measuredOutput),
        measuredCachedTokens: c(a.measuredCacheRead + a.measuredCacheCreate),
        measuredCacheReadInputTokens: c(a.measuredCacheRead),
        measuredCacheCreationInputTokens: c(a.measuredCacheCreate),
        measuredStageDecomposeUsd: u(a.measuredStages.Decompose),
        measuredStageSpecUsd: u(a.measuredStages.Spec),
        measuredStageImplementUsd: u(a.measuredStages.Implement),
        measuredStageReviewUsd: u(a.measuredStages.Review),
        measuredStageReviseUsd: u(a.measuredStages.Revise),
        measuredStageOtherUsd: u(a.measuredStages.Other),
        measuredStageDecomposeSec: c(a.measuredStageLeadSec.Decompose),
        measuredStageSpecSec: c(a.measuredStageLeadSec.Spec),
        measuredStageImplementSec: c(a.measuredStageLeadSec.Implement),
        measuredStageReviewSec: c(a.measuredStageLeadSec.Review),
        measuredStageReviseSec: c(a.measuredStageLeadSec.Revise),
        measuredStageOtherSec: c(a.measuredStageLeadSec.Other),
      };
    });
  }

  private accumulateStageLeadTimes(
    input: CostDashboardInputDto,
    parentOf: ReadonlyMap<number, number>,
    projectSet: ReadonlySet<number>,
    includePredicted: boolean,
    lifecycle: boolean,
    from: string | undefined,
    to: string | undefined,
    fProject: number | undefined,
    fIssue: number | undefined,
    emit: (date: string, stage: CostDashboardStage, sec: number) => void,
  ): void {
    const durSamples: Record<CostDashboardStage, number[]> = {
      Decompose: [],
      Spec: [],
      Implement: [],
      Review: [],
      Revise: [],
      Other: [],
    };
    for (const run of input.runs) {
      if (this.isExcluded(run.workflowName.getValue())) continue;
      const runStageTotals = new Map<CostDashboardStage, number>();
      for (const rec of run.records) {
        const ms = rec.durationMs?.getValue();
        if (ms === undefined || ms <= 0) continue;
        const st = this.resolveStage(rec, run.workflowName.getValue());
        runStageTotals.set(st, (runStageTotals.get(st) ?? 0) + ms / 1000);
      }
      for (const [st, sec] of runStageTotals) {
        if (sec > 0) durSamples[st].push(sec);
      }
    }
    const meanStageDurSec: Record<CostDashboardStage, number> = {
      Decompose: DEFAULT_STAGE_DURATION_SEC.Decompose,
      Spec: DEFAULT_STAGE_DURATION_SEC.Spec,
      Implement: DEFAULT_STAGE_DURATION_SEC.Implement,
      Review: DEFAULT_STAGE_DURATION_SEC.Review,
      Revise: DEFAULT_STAGE_DURATION_SEC.Revise,
      Other: DEFAULT_STAGE_DURATION_SEC.Other,
    };
    for (const st of STAGES) {
      const xs = durSamples[st];
      if (xs.length > 0) {
        meanStageDurSec[st] = Math.max(
          1,
          Math.round(xs.reduce((a, b) => a + b, 0) / xs.length),
        );
      }
    }

    interface LeadEvent {
      readonly startMs: number;
      readonly date: string;
      readonly resolved: Resolved;
      readonly stage: CostDashboardStage;
      readonly fallbackSec: number;
    }
    const events: LeadEvent[] = [];
    for (const run of input.runs) {
      if (this.isExcluded(run.workflowName.getValue())) continue;
      const startMs = Date.parse(run.createdAt.getValue());
      const date = runDate(run.createdAt.getValue());
      if (Number.isNaN(startMs) || date === null) continue;
      if (run.records.length > 0) {
        const grouped = new Map<
          string,
          { resolved: Resolved; stage: CostDashboardStage; durMs: number }
        >();
        for (const rec of run.records) {
          const resolved = this.resolve(
            rec,
            run.headBranch.getValue(),
            input,
            parentOf,
            projectSet,
          );
          if (!resolved) continue;
          const stage = this.resolveStage(rec, run.workflowName.getValue());
          const key = `${resolved.issue}:${stage}`;
          const prev = grouped.get(key);
          grouped.set(key, {
            resolved,
            stage,
            durMs: (prev?.durMs ?? 0) + (rec.durationMs?.getValue() ?? 0),
          });
        }
        for (const g of grouped.values()) {
          events.push({
            startMs,
            date,
            resolved: g.resolved,
            stage: g.stage,
            fallbackSec:
              g.durMs > 0
                ? Math.max(1, Math.round(g.durMs / 1000))
                : meanStageDurSec[g.stage],
          });
        }
      } else if (includePredicted) {
        const resolved = this.resolve(
          { prompt: new TextVo("run") },
          run.headBranch.getValue(),
          input,
          parentOf,
          projectSet,
        );
        if (!resolved) continue;
        const stage = this.resolveStage(
          { prompt: new TextVo("run") },
          run.workflowName.getValue(),
        );
        events.push({
          startMs,
          date,
          resolved,
          stage,
          fallbackSec: meanStageDurSec[stage],
        });
      }
    }

    interface PrInfo {
      readonly resolved: Resolved;
      readonly createdMs: number;
      readonly createdDate: string;
      readonly mergedMs: number | null;
      readonly firstCommitMs: number | null;
      readonly hasAi: boolean;
      readonly lines: number;
    }
    const prsByIssue = new Map<number, PrInfo[]>();
    const leafLineSamples: number[] = [];
    for (const pr of input.pullRequests ?? []) {
      const createdMs = Date.parse(pr.createdAt.getValue());
      const createdDate = runDate(pr.createdAt.getValue());
      if (Number.isNaN(createdMs) || createdDate === null) continue;
      const resolved = this.resolvePrTarget(pr, input, parentOf, projectSet);
      if (!resolved) continue;
      const mergedRaw = pr.mergedAt ? Date.parse(pr.mergedAt.getValue()) : NaN;
      const mergedMs = Number.isNaN(mergedRaw) ? null : mergedRaw;
      let firstCommitMs: number | null = null;
      for (const c of pr.commits) {
        const cm = Date.parse(c.committedAt.getValue());
        if (!Number.isNaN(cm) && (firstCommitMs === null || cm < firstCommitMs))
          firstCommitMs = cm;
      }
      const hasAi =
        pr.hasAiCommit.getValue() ||
        (pr.commits.length === 0 && pr.isAiAuthor.getValue());
      const lines = pr.additions.getValue() + pr.deletions.getValue();
      if (!resolved.isProjectLevel && lines > 0) leafLineSamples.push(lines);
      const arr = prsByIssue.get(resolved.issue) ?? [];
      arr.push({
        resolved,
        createdMs,
        createdDate,
        mergedMs,
        firstCommitMs,
        hasAi,
        lines,
      });
      prsByIssue.set(resolved.issue, arr);
    }
    leafLineSamples.sort((a, b) => a - b);
    const medianLines =
      leafLineSamples.length > 0
        ? (leafLineSamples[Math.floor(leafLineSamples.length / 2)] ?? 250)
        : 250;
    const lineFactor = (lines: number): number => {
      if (lines <= 0 || medianLines <= 0) return 1;
      return Math.min(2.2, Math.max(0.55, Math.sqrt(lines / medianLines)));
    };

    const record = (
      date: string,
      resolved: Resolved,
      stage: CostDashboardStage,
      sec: number,
    ): void => {
      if (!(sec > 0)) return;
      if (!lifecycle) {
        if (from && date < from) return;
        if (to && date > to) return;
      }
      if (fProject !== undefined && resolved.project !== fProject) return;
      if (fIssue !== undefined && resolved.issue !== fIssue) return;
      emit(date, stage, Math.min(86_400, sec));
    };

    const decomposeByProj = new Map<number, LeadEvent[]>();
    const nonDecByIssue = new Map<number, LeadEvent[]>();
    const projFollowUps = new Map<number, number[]>();
    const pushFollowUp = (proj: number | null, ms: number | null): void => {
      if (proj === null || ms === null || !Number.isFinite(ms)) return;
      const arr = projFollowUps.get(proj) ?? [];
      arr.push(ms);
      projFollowUps.set(proj, arr);
    };

    for (const e of events) {
      if (e.stage === "Decompose") {
        const key = e.resolved.project ?? e.resolved.issue;
        const arr = decomposeByProj.get(key) ?? [];
        arr.push(e);
        decomposeByProj.set(key, arr);
      } else {
        const arr = nonDecByIssue.get(e.resolved.issue) ?? [];
        arr.push(e);
        nonDecByIssue.set(e.resolved.issue, arr);
        pushFollowUp(e.resolved.project, e.startMs);
      }
    }
    for (const prs of prsByIssue.values()) {
      for (const p of prs) {
        pushFollowUp(p.resolved.project, p.firstCommitMs ?? p.createdMs);
      }
    }
    for (const arr of projFollowUps.values()) arr.sort((a, b) => a - b);

    for (const [proj, decs] of decomposeByProj) {
      decs.sort((a, b) => a.startMs - b.startMs);
      const follows = projFollowUps.get(proj) ?? [];
      for (let k = 0; k < decs.length; k++) {
        const cur = decs[k];
        if (!cur) continue;
        const nextDecMs = decs[k + 1]?.startMs ?? Number.POSITIVE_INFINITY;
        const nextFollowMs =
          follows.find((ms) => ms > cur.startMs) ?? Number.POSITIVE_INFINITY;
        const endMs = Math.min(nextDecMs, nextFollowMs);
        const rawSec =
          Number.isFinite(endMs) && endMs > cur.startMs
            ? (endMs - cur.startMs) / 1000
            : cur.fallbackSec;
        const sec = rawSec <= 900 ? rawSec : cur.fallbackSec + 30;
        record(cur.date, cur.resolved, "Decompose", sec);
      }
    }

    if (includePredicted) {
      const earliestAiProjPr = new Map<number, PrInfo>();
      for (const prs of prsByIssue.values()) {
        for (const p of prs) {
          if (!p.hasAi || p.resolved.project === null) continue;
          const prev = earliestAiProjPr.get(p.resolved.project);
          if (!prev || p.createdMs < prev.createdMs) {
            earliestAiProjPr.set(p.resolved.project, p);
          }
        }
      }
      for (const [proj, firstPr] of earliestAiProjPr) {
        if (decomposeByProj.has(proj)) continue;
        record(
          firstPr.createdDate,
          { issue: proj, project: proj, isProjectLevel: true },
          "Decompose",
          meanStageDurSec.Decompose,
        );
      }
    }

    const allIssueIds = new Set<number>([
      ...nonDecByIssue.keys(),
      ...prsByIssue.keys(),
    ]);
    for (const iss of allIssueIds) {
      const evts = (nonDecByIssue.get(iss) ?? []).sort(
        (a, b) => a.startMs - b.startMs,
      );
      const prs = (prsByIssue.get(iss) ?? []).sort(
        (a, b) => a.createdMs - b.createdMs,
      );
      if (prs.length === 0) {
        for (let k = 0; k < evts.length; k++) {
          const cur = evts[k];
          if (!cur) continue;
          const next = evts[k + 1];
          const sec =
            next &&
            next.startMs > cur.startMs &&
            next.startMs - cur.startMs <= 86_400_000
              ? (next.startMs - cur.startMs) / 1000
              : cur.fallbackSec;
          record(cur.date, cur.resolved, cur.stage, sec);
        }
        continue;
      }

      const pr0 = prs[0];
      if (!pr0) continue;
      const prCreatedMs = pr0.createdMs;
      const prDate = pr0.createdDate;
      const resolved = pr0.resolved;
      let prMergedMs: number | null = null;
      for (const p of prs) {
        if (
          p.mergedMs !== null &&
          p.mergedMs >= prCreatedMs &&
          (prMergedMs === null || p.mergedMs > prMergedMs)
        ) {
          prMergedMs = p.mergedMs;
        }
      }
      const hasAiPr = prs.some((p) => p.hasAi);
      const pre = evts.filter((e) => e.startMs < prCreatedMs);
      const post = evts.filter((e) => e.startMs >= prCreatedMs);

      if (pre.length > 0) {
        for (let k = 0; k < pre.length; k++) {
          const cur = pre[k];
          if (!cur) continue;
          const endMs =
            k + 1 < pre.length
              ? (pre[k + 1]?.startMs ?? prCreatedMs)
              : prCreatedMs;
          const rawSec =
            endMs > cur.startMs
              ? (endMs - cur.startMs) / 1000
              : cur.fallbackSec;
          const sec =
            cur.stage === "Spec" && rawSec > 900
              ? cur.fallbackSec + 30
              : rawSec;
          record(cur.date, cur.resolved, cur.stage, sec);
        }
      } else if (includePredicted && !resolved.isProjectLevel && hasAiPr) {
        const implBase = meanStageDurSec.Implement * lineFactor(pr0.lines);
        const commitSpan =
          pr0.firstCommitMs !== null && pr0.firstCommitMs < prCreatedMs
            ? Math.min(7200, (prCreatedMs - pr0.firstCommitMs) / 1000)
            : 0;
        record(prDate, resolved, "Spec", meanStageDurSec.Spec);
        record(
          prDate,
          resolved,
          "Implement",
          Math.max(implBase, commitSpan + implBase * 0.5),
        );
      }

      if (prMergedMs !== null && prMergedMs > prCreatedMs) {
        const inWin = post.filter((e) => e.startMs <= prMergedMs);
        const afterWin = post.filter((e) => e.startMs > prMergedMs);
        if (inWin.length > 0) {
          const first = inWin[0];
          if (first && first.startMs > prCreatedMs) {
            record(
              prDate,
              resolved,
              first.stage,
              (first.startMs - prCreatedMs) / 1000,
            );
          }
          for (let j = 0; j < inWin.length; j++) {
            const cur = inWin[j];
            if (!cur) continue;
            const endMs =
              j + 1 < inWin.length
                ? (inWin[j + 1]?.startMs ?? prMergedMs)
                : prMergedMs;
            record(
              cur.date,
              cur.resolved,
              cur.stage,
              Math.max(1, (endMs - cur.startMs) / 1000),
            );
          }
        } else if (
          evts.length > 0 ||
          decomposeByProj.has(iss) ||
          (includePredicted && hasAiPr)
        ) {
          record(prDate, resolved, "Review", (prMergedMs - prCreatedMs) / 1000);
        }
        for (const e of afterWin) {
          record(e.date, e.resolved, e.stage, e.fallbackSec);
        }
      } else if (post.length > 0) {
        const first = post[0];
        if (first && first.startMs > prCreatedMs) {
          record(
            prDate,
            resolved,
            first.stage,
            (first.startMs - prCreatedMs) / 1000,
          );
        }
        for (let j = 0; j < post.length; j++) {
          const cur = post[j];
          if (!cur) continue;
          const next = post[j + 1];
          const sec =
            next && next.startMs > cur.startMs
              ? (next.startMs - cur.startMs) / 1000
              : cur.fallbackSec;
          record(cur.date, cur.resolved, cur.stage, sec);
        }
      } else if (includePredicted && !resolved.isProjectLevel && hasAiPr) {
        record(prDate, resolved, "Review", meanStageDurSec.Review);
      }
    }
  }

  private resolvePrTarget(
    pr: CostDashboardPullRequestDto,
    input: CostDashboardInputDto,
    parentOf: ReadonlyMap<number, number>,
    projectSet: ReadonlySet<number>,
  ): Resolved | null {
    const rec: ClaudeUsageRecordDto = {
      prompt: new TextVo("pr"),
      ...(pr.linkedIssueNumber ? { issueNumber: pr.linkedIssueNumber } : {}),
    };
    return this.resolve(
      rec,
      pr.headBranch.getValue(),
      input,
      parentOf,
      projectSet,
    );
  }

  private isExcluded(workflowName: string): boolean {
    const n = workflowName.toLowerCase();
    return EXCLUDED_WORKFLOWS.some((w) => n.includes(w));
  }

  private resolveStage(
    rec: ClaudeUsageRecordDto,
    workflowName: string,
  ): CostDashboardStage {
    const s = rec.stage?.getValue();
    const hit = STAGES.find((x) => x.toLowerCase() === s?.toLowerCase());
    if (hit) return hit;
    return (
      STAGE_BY_WORKFLOW.find(([re]) => re.test(workflowName))?.[1] ?? "Other"
    );
  }

  private resolve(
    rec: ClaudeUsageRecordDto,
    headBranch: string,
    input: CostDashboardInputDto,
    parentOf: ReadonlyMap<number, number>,
    projectSet: ReadonlySet<number>,
  ): Resolved | null {
    let issue = rec.issueNumber?.getValue();
    let project = rec.parentIssueNumber?.getValue();
    if (issue === undefined) {
      // 旧形式: head_branch から補完する
      const p = input.branchPatterns;
      const base = this.branchLogic.isProjectIntegrationBranch(
        p.projectBase.getValue(),
        headBranch,
      )
        ? this.branchLogic.extractIssueNumberFromBranch(headBranch, [
            p.projectBase.getValue(),
          ])
        : null;
      if (base) {
        issue = base.getValue();
        project = issue;
      } else {
        issue = this.branchLogic
          .extractIssueNumberFromBranch(
            headBranch,
            [p.issue.getValue(), p.childIssue?.getValue()].filter(
              (x): x is string => !!x,
            ),
          )
          ?.getValue();
      }
    }
    if (issue === undefined) return null;
    project ??= parentOf.get(issue);
    if (project === undefined && projectSet.has(issue)) project = issue;
    return {
      issue,
      project: project ?? null,
      isProjectLevel: project === issue,
    };
  }
}
