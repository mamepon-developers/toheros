import { inject, injectable } from "inversify";
import type {
  CostDashboardDailyActivityDto,
  CostDashboardDailyDto,
  CostDashboardInputDto,
  CostDashboardIssueDto,
  CostDashboardPeriodSummaryDto,
  CostDashboardProjectDto,
  CostDashboardResultDto,
  CostDashboardTotalsDto,
} from "../../../core/entities/dto/index.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
  TextVo,
  UsdCostVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../interfaces/IBranchLogic.ts";
import type { ICostDashboardLogic } from "../interfaces/ICostDashboardLogic.ts";
import { accumulateStageLeadTimes } from "./CostDashboardLeadTime.ts";
import {
  applyAnthropicDailyCalibration,
  buildPredictedItems,
} from "./CostDashboardPrediction.ts";
import {
  addItemToAcc,
  type CostDashboardStage,
  CostDashboardTargetResolver,
  type DayAct,
  emptyStages,
  expandDateSpan,
  type GitAcc,
  type InternalUsageItem,
  isAiPullRequest,
  isDateInRange,
  isExcludedWorkflow,
  isoDay,
  matchesTargetFilter,
  newDayAct,
  newGitAcc,
  newUsageAcc,
  resolveStageFromRecord,
  runDate,
  toGitFields,
  toStageCostDtos,
  toTotalsDto,
  type UsageAcc,
} from "./CostDashboardShared.ts";

@injectable()
export class CostDashboardLogic implements ICostDashboardLogic {
  constructor(
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
  ) {}

  aggregate(input: CostDashboardInputDto): CostDashboardResultDto {
    const resolver = new CostDashboardTargetResolver(this.branchLogic, input);
    const f = input.filter;
    const from = f?.from?.getValue();
    const to = f?.to?.getValue();
    const fProject = f?.project?.getValue();
    const fIssue = f?.issue?.getValue();
    const lifecycle = fProject !== undefined || fIssue !== undefined;
    const enablePrediction = input.enablePrediction?.getValue() === true;

    const allItems = this.collectMeasuredItems(input, resolver);
    let predictedRecordCount = 0;
    if (enablePrediction) {
      const imputed = buildPredictedItems(input, resolver, allItems);
      predictedRecordCount = imputed.length;
      allItems.push(...imputed);
    }

    const total = newUsageAcc();
    const measuredTotal = newUsageAcc();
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
      {
        acc: UsageAcc;
        measuredAcc: UsageAcc;
        stages: Record<CostDashboardStage, number>;
      }
    >();
    const issues = new Map<
      number,
      { acc: UsageAcc; measuredAcc: UsageAcc; project: number | null }
    >();

    for (const item of allItems) {
      if (!isDateInRange(item.date, lifecycle, from, to)) continue;
      if (!matchesTargetFilter(item.resolved, fProject, fIssue)) continue;

      addItemToAcc(total, item);
      if (!item.predicted) addItemToAcc(measuredTotal, item);
      stages[item.stage] += item.cost;

      const r = item.resolved;
      if (r.project !== null) {
        const p = projects.get(r.project) ?? {
          acc: newUsageAcc(),
          measuredAcc: newUsageAcc(),
          stages: emptyStages(),
        };
        projects.set(r.project, p);
        addItemToAcc(p.acc, item);
        if (!item.predicted) addItemToAcc(p.measuredAcc, item);
        p.stages[item.stage] += item.cost;
      }
      if (!r.isProjectLevel) {
        const i = issues.get(r.issue) ?? {
          acc: newUsageAcc(),
          measuredAcc: newUsageAcc(),
          project: r.project,
        };
        issues.set(r.issue, i);
        addItemToAcc(i.acc, item);
        if (!item.predicted) addItemToAcc(i.measuredAcc, item);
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

    const usedAnthropicApi =
      enablePrediction && !lifecycle && (input.anthropicDaily?.length ?? 0) > 0
        ? applyAnthropicDailyCalibration(
            input.anthropicDaily ?? [],
            from,
            to,
            total,
            stages,
            dailyMap,
            getAct,
          )
        : false;

    const {
      completedProjects,
      completedIssues,
      humanAdditions,
      humanDeletions,
      projectGit,
      issueGit,
    } = this.collectGitAndCompletions(
      input,
      resolver,
      lifecycle,
      from,
      to,
      fProject,
      fIssue,
      getAct,
    );

    const baseLeadParams = {
      input,
      resolver,
      lifecycle,
      from,
      to,
      fProject,
      fIssue,
    };
    accumulateStageLeadTimes({
      ...baseLeadParams,
      includePredicted: false,
      emit: (date, stage, sec) => {
        const da = getAct(date);
        da.measuredStageLeadSec[stage] += sec;
        if (!enablePrediction) da.stageLeadSec[stage] += sec;
      },
    });
    if (enablePrediction) {
      accumulateStageLeadTimes({
        ...baseLeadParams,
        includePredicted: true,
        emit: (date, stage, sec) => {
          getAct(date).stageLeadSec[stage] += sec;
        },
      });
    }

    for (const issNum of issueGit.keys()) {
      if (issues.has(issNum)) continue;
      const proj = resolver.parentOf.get(issNum);
      if (proj === undefined || !projects.has(proj)) continue;
      if (
        !matchesTargetFilter(
          { issue: issNum, project: proj, isProjectLevel: false },
          fProject,
          fIssue,
        )
      ) {
        continue;
      }
      issues.set(issNum, {
        acc: newUsageAcc(),
        measuredAcc: newUsageAcc(),
        project: proj,
      });
    }

    const issueDto = (
      n: number,
      a: UsageAcc,
      ma: UsageAcc,
    ): CostDashboardIssueDto => ({
      issueNumber: new IssueNumber(n),
      totals: toTotalsDto(a),
      measuredTotals: toTotalsDto(ma),
      ...toGitFields(issueGit.get(n)),
    });
    const projectDtos: CostDashboardProjectDto[] = [...projects.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([n, p]) => ({
        projectNumber: new IssueNumber(n),
        totals: toTotalsDto(p.acc),
        measuredTotals: toTotalsDto(p.measuredAcc),
        stages: toStageCostDtos(p.stages),
        issues: [...issues.entries()]
          .filter(([, i]) => i.project === n)
          .sort((a, b) => a[0] - b[0])
          .map(([num, i]) => issueDto(num, i.acc, i.measuredAcc)),
        ...toGitFields(projectGit.get(n)),
      }));
    const standalone = [...issues.entries()]
      .filter(([, i]) => i.project === null)
      .sort((a, b) => a[0] - b[0])
      .map(([num, i]) => issueDto(num, i.acc, i.measuredAcc));
    const daily: CostDashboardDailyDto[] = [...dailyMap.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, d]) => ({
        date: new TextVo(date),
        totalCostUsd: new UsdCostVo(Math.max(0, d.cost)),
        runCount: new CountVo(d.runs.size),
      }));

    const avgActive = <T>(
      xs: readonly T[],
      pick: (x: T) => CostDashboardTotalsDto | undefined,
    ): UsdCostVo => {
      const active = xs.filter((x) => {
        const t = pick(x);
        return (
          t !== undefined &&
          (t.runCount.getValue() > 0 || t.totalCostUsd.getValue() > 0)
        );
      });
      return new UsdCostVo(
        active.length === 0
          ? 0
          : active.reduce(
              (s, x) => s + (pick(x)?.totalCostUsd.getValue() ?? 0),
              0,
            ) / active.length,
      );
    };
    const allIssues = [...projectDtos.flatMap((p) => p.issues), ...standalone];
    const projectAverageCostUsd = avgActive(projectDtos, (x) => x.totals);
    const issueAverageCostUsd = avgActive(allIssues, (x) => x.totals);
    const measuredProjectAverageCostUsd = avgActive(
      projectDtos,
      (x) => x.measuredTotals,
    );
    const measuredIssueAverageCostUsd = avgActive(
      allIssues,
      (x) => x.measuredTotals,
    );
    const dailyActivity = this.buildDailyActivity(actMap, lifecycle, from, to);
    const summary = this.buildSummary({
      dailyActivity,
      fProject,
      fIssue,
      from,
      to,
      completedProjects: completedProjects.size,
      completedIssues: completedIssues.size,
      humanAdditions,
      humanDeletions,
      predictedRecordCount,
      usedAnthropicApi,
      measuredTotal,
      measuredProjectAverageCostUsd,
      measuredIssueAverageCostUsd,
    });

    return {
      totals: toTotalsDto(total),
      stages: toStageCostDtos(stages),
      daily,
      projects: projectDtos,
      standaloneIssues: standalone,
      projectAverageCostUsd,
      issueAverageCostUsd,
      dailyActivity,
      summary,
    };
  }

  private collectMeasuredItems(
    input: CostDashboardInputDto,
    resolver: CostDashboardTargetResolver,
  ): InternalUsageItem[] {
    const out: InternalUsageItem[] = [];
    for (const run of input.runs) {
      const wfName = run.workflowName.getValue();
      if (isExcludedWorkflow(wfName)) continue;
      const date = runDate(run.createdAt.getValue());
      if (date === null) continue;
      for (const rec of run.records) {
        const resolved = resolver.resolveRecord(rec, run.headBranch.getValue());
        if (!resolved) continue;
        out.push({
          runId: run.runId.getValue(),
          createdAt: run.createdAt.getValue(),
          date,
          resolved,
          stage: resolveStageFromRecord(rec, wfName),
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
    return out;
  }

  private collectGitAndCompletions(
    input: CostDashboardInputDto,
    resolver: CostDashboardTargetResolver,
    lifecycle: boolean,
    from: string | undefined,
    to: string | undefined,
    fProject: number | undefined,
    fIssue: number | undefined,
    getAct: (date: string) => DayAct,
  ): {
    readonly completedProjects: ReadonlySet<number>;
    readonly completedIssues: ReadonlySet<number>;
    readonly humanAdditions: number;
    readonly humanDeletions: number;
    readonly projectGit: ReadonlyMap<number, GitAcc>;
    readonly issueGit: ReadonlyMap<number, GitAcc>;
  } {
    const seenCommits = new Set<string>();
    const completedProjects = new Set<number>();
    const completedIssues = new Set<number>();
    let humanAdditions = 0;
    let humanDeletions = 0;
    const projectGit = new Map<number, GitAcc>();
    const issueGit = new Map<number, GitAcc>();
    const ensureGit = (map: Map<number, GitAcc>, key: number): GitAcc => {
      const cur = map.get(key) ?? newGitAcc();
      map.set(key, cur);
      return cur;
    };

    for (const st of input.issueStates ?? []) {
      if (!st.isClosed.getValue()) continue;
      const num = st.issueNumber.getValue();
      const isProj = st.isProject.getValue() || resolver.projectSet.has(num);
      if (lifecycle) {
        const proj = isProj ? num : (resolver.parentOf.get(num) ?? null);
        if (fProject !== undefined && proj !== fProject) continue;
        if (fIssue !== undefined && num !== fIssue) continue;
      } else {
        const cd = st.closedAt ? runDate(st.closedAt.getValue()) : null;
        if (!cd || !isDateInRange(cd, false, from, to)) continue;
      }
      if (isProj) completedProjects.add(num);
      else completedIssues.add(num);
    }

    const recordPrDiff = (
      g: GitAcc,
      isProjPr: boolean,
      add: number,
      del: number,
    ) => {
      if (isProjPr) {
        g.projAdditions += add;
        g.projDeletions += del;
      } else {
        g.leafAdditions += add;
        g.leafDeletions += del;
        g.leafPrCount += 1;
      }
    };
    const recordCommit = (g: GitAcc, isProjPr: boolean, oid: string) => {
      if (isProjPr) {
        if (oid) g.projCommits.add(oid);
        else g.projFallbackCommitCount += 1;
      } else {
        if (oid) g.commits.add(oid);
        else g.fallbackCommitCount += 1;
      }
    };

    for (const pr of input.pullRequests ?? []) {
      const prDate = runDate(pr.createdAt.getValue());
      if (prDate === null) continue;
      const prTarget = resolver.resolvePrTarget(pr);
      if (lifecycle) {
        if (!prTarget || !matchesTargetFilter(prTarget, fProject, fIssue))
          continue;
      }
      if (prTarget && pr.mergedAt) {
        const md = runDate(pr.mergedAt.getValue());
        if (md !== null && isDateInRange(md, lifecycle, from, to)) {
          if (prTarget.isProjectLevel) completedProjects.add(prTarget.issue);
          else completedIssues.add(prTarget.issue);
        }
      }

      const isProjPr = resolver.isProjectPrBranch(pr.headBranch.getValue());
      const countDiff = pr.mergedAt !== null;
      const hasAi = isAiPullRequest(pr);
      const isToherosPr = isProjPr ? hasAi || pr.isAiAuthor.getValue() : hasAi;
      if (isDateInRange(prDate, lifecycle, from, to)) {
        const da = getAct(prDate);
        const prAdd = pr.additions.getValue();
        const prDel = pr.deletions.getValue();
        if (isToherosPr) {
          da.prs += 1;
          if (isProjPr) {
            da.prsProj += 1;
          } else {
            da.prsLeaf += 1;
            if (countDiff) {
              da.additions += prAdd;
              da.deletions += prDel;
            }
          }
        } else if (!isProjPr && countDiff) {
          humanAdditions += prAdd;
          humanDeletions += prDel;
        }
        if (isToherosPr && prTarget && countDiff) {
          if (!prTarget.isProjectLevel) {
            recordPrDiff(
              ensureGit(issueGit, prTarget.issue),
              isProjPr,
              prAdd,
              prDel,
            );
          }
          if (prTarget.project !== null) {
            recordPrDiff(
              ensureGit(projectGit, prTarget.project),
              isProjPr,
              prAdd,
              prDel,
            );
          }
        }
        const hasHuman = pr.hasHumanCommit.getValue() || !hasAi;
        if (hasAi && hasHuman) da.prAiAndHumanDev += 1;
        else if (hasAi) {
          if (pr.hasHumanReview.getValue()) da.prAiDevHumanReview += 1;
          else da.prAiOnly += 1;
        } else da.prHumanOnly += 1;
      }

      if (countDiff && isToherosPr) {
        for (const c of pr.commits) {
          if (!c.isAiAuthor.getValue()) continue;
          const oid = c.oid.getValue();
          const cDate = runDate(c.committedAt.getValue()) ?? prDate;
          const cInRange = isDateInRange(cDate, lifecycle, from, to);
          if (cInRange && prTarget) {
            if (!prTarget.isProjectLevel && !isProjPr) {
              recordCommit(ensureGit(issueGit, prTarget.issue), false, oid);
            }
            if (prTarget.project !== null) {
              recordCommit(
                ensureGit(projectGit, prTarget.project),
                isProjPr,
                oid,
              );
            }
          }
          if (isProjPr) continue;
          if (oid && seenCommits.has(oid)) continue;
          if (oid) seenCommits.add(oid);
          if (!cInRange) continue;
          getAct(cDate).commits += 1;
        }
      }
    }

    return {
      completedProjects,
      completedIssues,
      humanAdditions,
      humanDeletions,
      projectGit,
      issueGit,
    };
  }

  private buildSummary(params: {
    readonly dailyActivity: readonly CostDashboardDailyActivityDto[];
    readonly fProject: number | undefined;
    readonly fIssue: number | undefined;
    readonly from: string | undefined;
    readonly to: string | undefined;
    readonly completedProjects: number;
    readonly completedIssues: number;
    readonly humanAdditions: number;
    readonly humanDeletions: number;
    readonly predictedRecordCount: number;
    readonly usedAnthropicApi: boolean;
    readonly measuredTotal: UsageAcc;
    readonly measuredProjectAverageCostUsd: UsdCostVo;
    readonly measuredIssueAverageCostUsd: UsdCostVo;
  }): CostDashboardPeriodSummaryDto {
    const {
      dailyActivity,
      fProject,
      fIssue,
      from,
      to,
      completedProjects,
      completedIssues,
      humanAdditions,
      humanDeletions,
      predictedRecordCount,
      usedAnthropicApi,
      measuredTotal,
      measuredProjectAverageCostUsd,
      measuredIssueAverageCostUsd,
    } = params;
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
    const aiAdditions = dailyActivity.reduce(
      (s, d) => s + d.additions.getValue(),
      0,
    );
    const aiDeletions = dailyActivity.reduce(
      (s, d) => s + d.deletions.getValue(),
      0,
    );
    const huAdd = Math.max(0, Math.round(humanAdditions));
    const huDel = Math.max(0, Math.round(humanDeletions));
    return {
      periodLabel: new TextVo(periodLabel),
      completedProjectCount: new CountVo(completedProjects),
      completedIssueCount: new CountVo(completedIssues),
      totalAdditions: new CountVo(aiAdditions + huAdd),
      totalDeletions: new CountVo(aiDeletions + huDel),
      humanAdditions: new CountVo(huAdd),
      humanDeletions: new CountVo(huDel),
      aiAdditions: new CountVo(aiAdditions),
      aiDeletions: new CountVo(aiDeletions),
      predictedRecordCount: new CountVo(predictedRecordCount),
      usedAnthropicApi: new FlagVo(usedAnthropicApi),
      measuredTotals: toTotalsDto(measuredTotal),
      measuredProjectAverageCostUsd,
      measuredIssueAverageCostUsd,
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
      const firstObs = observed[0] ?? "";
      const lastObs = observed[observed.length - 1] ?? "";
      const start = fStart && fStart < firstObs ? fStart : firstObs;
      const end = fEnd && fEnd > lastObs ? fEnd : lastObs;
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
}
