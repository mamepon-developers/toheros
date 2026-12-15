import type {
  CostDashboardAnthropicDayDto,
  CostDashboardInputDto,
} from "../../../core/entities/dto/index.ts";
import {
  type CostDashboardStage,
  type CostDashboardTargetResolver,
  type DayAct,
  type InternalUsageItem,
  isAiPullRequest,
  isDateInRange,
  isExcludedWorkflow,
  isoDay,
  type ResolvedTarget,
  runDate,
  STAGES,
  type StageBaseline,
  type UsageAcc,
} from "./CostDashboardShared.ts";

type BaselineKey =
  | "implementAgent"
  | "reviseAgent"
  | "Spec"
  | "Decompose"
  | "Review";

const DEFAULT_BASELINES: Readonly<Record<BaselineKey, StageBaseline>> = {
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

export function deriveBaselines(
  input: CostDashboardInputDto,
): Readonly<Record<BaselineKey, StageBaseline>> {
  const buckets: Record<BaselineKey, StageBaseline[]> = {
    implementAgent: [],
    reviseAgent: [],
    Spec: [],
    Decompose: [],
    Review: [],
  };
  for (const run of input.runs) {
    if (isExcludedWorkflow(run.workflowName.getValue())) continue;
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
      if (p.includes("implementer")) buckets.implementAgent.push(sample);
      else if (p.includes("pr-reviser") || p.includes("conflict-resolver"))
        buckets.reviseAgent.push(sample);
      else if (p.includes("spec-writer")) buckets.Spec.push(sample);
      else if (p.includes("project-decomposer")) buckets.Decompose.push(sample);
      else if (p.includes("review-judge")) buckets.Review.push(sample);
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
    buckets.implementAgent,
    DEFAULT_BASELINES.implementAgent,
  );
  const revFallback =
    buckets.implementAgent.length > 0
      ? scaleBaseline(implBase, 0.75)
      : DEFAULT_BASELINES.reviseAgent;
  return {
    implementAgent: implBase,
    reviseAgent: meanOf(buckets.reviseAgent, revFallback),
    Spec: meanOf(buckets.Spec, DEFAULT_BASELINES.Spec),
    Decompose: meanOf(buckets.Decompose, DEFAULT_BASELINES.Decompose),
    Review: meanOf(buckets.Review, DEFAULT_BASELINES.Review),
  };
}

export function buildPredictedItems(
  input: CostDashboardInputDto,
  resolver: CostDashboardTargetResolver,
  measuredItems: readonly InternalUsageItem[],
): InternalUsageItem[] {
  const baselines = deriveBaselines(input);
  const { leafPrLinesByIssue, lineFactor } = resolver.buildLeafPrLineScaler();
  const out: InternalUsageItem[] = [];
  const coveredIssues = new Set<number>();
  const decomposedProjects = new Set<number>();

  for (const item of measuredItems) {
    coveredIssues.add(item.resolved.issue);
    if (item.stage === "Decompose" && item.resolved.project !== null) {
      decomposedProjects.add(item.resolved.project);
    }
  }

  for (const run of input.runs) {
    if (isExcludedWorkflow(run.workflowName.getValue())) continue;
    const date = runDate(run.createdAt.getValue());
    if (!date) continue;
    const anchorRec = run.records[0];
    if (!anchorRec) continue;
    const resolved = resolver.resolveRecord(
      anchorRec,
      run.headBranch.getValue(),
    );
    if (!resolved) continue;

    const prompts = run.records.map((r) => r.prompt.getValue().toLowerCase());
    const hasAccept = prompts.some((p) => p.includes("acceptance-checker"));
    const hasImplAgent = prompts.some((p) => p.includes("implementer"));
    const hasRevSum = prompts.some((p) => p.includes("revision-summarizer"));
    const hasRevAgent = prompts.some(
      (p) => p.includes("pr-reviser") || p.includes("conflict-resolver"),
    );
    const factor = lineFactor(leafPrLinesByIssue.get(resolved.issue));

    if (hasAccept && !hasImplAgent) {
      out.push({
        runId: run.runId.getValue(),
        createdAt: run.createdAt.getValue(),
        date,
        resolved,
        stage: "Implement",
        ...scaleBaseline(baselines.implementAgent, factor),
        predicted: true,
      });
    }
    if (hasRevSum && !hasRevAgent) {
      out.push({
        runId: run.runId.getValue(),
        createdAt: run.createdAt.getValue(),
        date,
        resolved,
        stage: "Revise",
        ...scaleBaseline(baselines.reviseAgent, factor),
        predicted: true,
      });
    }
  }

  let synthRunId = -1;
  const sortedPrs = [...(input.pullRequests ?? [])].sort((a, b) =>
    a.createdAt.getValue() < b.createdAt.getValue() ? -1 : 1,
  );
  for (const pr of sortedPrs) {
    const aiPr = isAiPullRequest(pr);
    const botAuthored = pr.isAiAuthor.getValue();
    if (!aiPr && !botAuthored) continue;
    const date = runDate(pr.createdAt.getValue());
    if (!date) continue;
    const resolved = resolver.resolvePrTarget(pr);
    if (!resolved) continue;

    if (
      resolved.project !== null &&
      !decomposedProjects.has(resolved.project)
    ) {
      decomposedProjects.add(resolved.project);
      const projResolved: ResolvedTarget = {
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

    if (!aiPr) continue;
    if (coveredIssues.has(resolved.issue)) continue;
    coveredIssues.add(resolved.issue);

    const factor = lineFactor(
      pr.additions.getValue() + pr.deletions.getValue(),
    );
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
        ...scaleBaseline(baselines.implementAgent, factor),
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
    const aiCommits = pr.commits.filter((c) => c.isAiAuthor.getValue()).length;
    const revCycles = Math.min(3, Math.max(0, aiCommits - 1));
    for (let k = 0; k < revCycles; k++) {
      out.push({
        runId: synthRunId--,
        createdAt: pr.createdAt.getValue(),
        date,
        resolved,
        stage: "Revise",
        ...scaleBaseline(baselines.reviseAgent, factor),
        predicted: true,
      });
    }
  }
  return out;
}

export function applyAnthropicDailyCalibration(
  anthropicDaily: readonly CostDashboardAnthropicDayDto[],
  from: string | undefined,
  to: string | undefined,
  total: UsageAcc,
  stages: Record<CostDashboardStage, number>,
  dailyMap: Map<string, { cost: number; runs: Set<number> }>,
  getAct: (date: string) => DayAct,
): boolean {
  let usedAnthropicApi = false;
  for (const apiDay of anthropicDaily) {
    const d = isoDay(apiDay.date.getValue());
    if (!d || !isDateInRange(d, false, from, to)) continue;
    usedAnthropicApi = true;
    const da = getAct(d);
    const apiCost = apiDay.totalCostUsd.getValue();
    const apiIn = apiDay.uncachedInputTokens.getValue();
    const apiOut = apiDay.outputTokens.getValue();
    const apiCr = apiDay.cacheReadInputTokens.getValue();
    const apiCc = apiDay.cacheCreationInputTokens.getValue();

    const prevCost = da.cost;
    total.cost += apiCost - prevCost;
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
  return usedAnthropicApi;
}
