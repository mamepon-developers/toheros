import { inject, injectable } from "inversify";
import type {
  ClaudeUsageRecordDto,
  CostDashboardDailyDto,
  CostDashboardInputDto,
  CostDashboardIssueDto,
  CostDashboardProjectDto,
  CostDashboardResultDto,
  CostDashboardStageCostDto,
  CostDashboardTotalsDto,
} from "../../../core/entities/dto/index.ts";
import {
  CountVo,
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
  [/review/i, "Review"],
  [/implement/i, "Implement"],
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

const toTotals = (a: Acc): CostDashboardTotalsDto => {
  const denom = a.input + a.cacheRead + a.cacheCreate;
  return {
    totalCostUsd: new UsdCostVo(a.cost),
    runCount: new CountVo(a.runs.size),
    numTurns: new CountVo(a.turns),
    inputTokens: new CountVo(a.input),
    outputTokens: new CountVo(a.output),
    cacheReadInputTokens: new CountVo(a.cacheRead),
    cacheCreationInputTokens: new CountVo(a.cacheCreate),
    cacheReadRate: new RateVo(denom > 0 ? a.cacheRead / denom : 0),
  };
};

const toStageCosts = (
  m: Readonly<Record<CostDashboardStage, number>>,
): readonly CostDashboardStageCostDto[] =>
  STAGES.map((s) => ({
    stage: new TextVo(s),
    totalCostUsd: new UsdCostVo(m[s]),
  }));

const runDate = (createdAt: string): string | null => {
  const t = Date.parse(createdAt);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
};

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
    const projectSet = new Set(parentOf.values());
    const f = input.filter;
    const from = f?.from?.getValue();
    const to = f?.to?.getValue();
    const fProject = f?.project?.getValue();
    const fIssue = f?.issue?.getValue();
    const lifecycle = fProject !== undefined || fIssue !== undefined;

    const total = newAcc();
    const stages = emptyStages();
    const dailyMap = new Map<string, { cost: number; runs: Set<number> }>();
    const projects = new Map<
      number,
      { acc: Acc; stages: Record<CostDashboardStage, number> }
    >();
    const issues = new Map<number, { acc: Acc; project: number | null }>();

    for (const run of input.runs) {
      if (this.isExcluded(run.workflowName.getValue())) continue;
      const date = runDate(run.createdAt.getValue());
      if (date === null) continue;
      if (!lifecycle) {
        if (from && date < from) continue;
        if (to && date > to) continue;
      }
      for (const rec of run.records) {
        const r = this.resolve(
          rec,
          run.headBranch.getValue(),
          input,
          parentOf,
          projectSet,
        );
        if (!r) continue;
        if (fProject !== undefined && r.project !== fProject) continue;
        if (fIssue !== undefined && r.issue !== fIssue) continue;

        const stage = this.resolveStage(rec, run.workflowName.getValue());
        const cost = rec.totalCostUsd?.getValue() ?? 0;
        const targets: Acc[] = [total];
        const add = (a: Acc): void => {
          a.cost += cost;
          a.runs.add(run.runId.getValue());
          a.turns += rec.numTurns?.getValue() ?? 0;
          a.input += rec.inputTokens?.getValue() ?? 0;
          a.output += rec.outputTokens?.getValue() ?? 0;
          a.cacheRead += rec.cacheReadInputTokens?.getValue() ?? 0;
          a.cacheCreate += rec.cacheCreationInputTokens?.getValue() ?? 0;
        };
        stages[stage] += cost;
        if (r.project !== null) {
          const p = projects.get(r.project) ?? {
            acc: newAcc(),
            stages: emptyStages(),
          };
          projects.set(r.project, p);
          targets.push(p.acc);
          p.stages[stage] += cost;
        }
        if (!r.isProjectLevel) {
          const i = issues.get(r.issue) ?? {
            acc: newAcc(),
            project: r.project,
          };
          issues.set(r.issue, i);
          targets.push(i.acc);
        }
        for (const a of targets) add(a);
        const d = dailyMap.get(date) ?? { cost: 0, runs: new Set<number>() };
        d.cost += cost;
        d.runs.add(run.runId.getValue());
        dailyMap.set(date, d);
      }
    }

    const issueDto = (n: number, a: Acc): CostDashboardIssueDto => ({
      issueNumber: new IssueNumber(n),
      totals: toTotals(a),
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
      }));
    const standalone = [...issues.entries()]
      .filter(([, i]) => i.project === null)
      .sort((a, b) => a[0] - b[0])
      .map(([num, i]) => issueDto(num, i.acc));
    const daily: CostDashboardDailyDto[] = [...dailyMap.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, d]) => ({
        date: new TextVo(date),
        totalCostUsd: new UsdCostVo(d.cost),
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

    return {
      totals: toTotals(total),
      stages: toStageCosts(stages),
      daily,
      projects: projectDtos,
      standaloneIssues: standalone,
      projectAverageCostUsd: avg(projectDtos),
      issueAverageCostUsd: avg(allIssues),
    };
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
