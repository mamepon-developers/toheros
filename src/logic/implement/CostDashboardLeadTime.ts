import type { CostDashboardInputDto } from "../../../core/entities/dto/index.ts";
import { TextVo } from "../../../core/entities/vo/index.ts";
import {
  type CostDashboardStage,
  type CostDashboardTargetResolver,
  isAiPullRequest,
  isDateInRange,
  isExcludedWorkflow,
  matchesTargetFilter,
  type ResolvedTarget,
  resolveStageFromRecord,
  runDate,
  STAGES,
} from "./CostDashboardShared.ts";

const DEFAULT_STAGE_DURATION_SEC: Readonly<Record<CostDashboardStage, number>> =
  {
    Decompose: 120,
    Spec: 75,
    Implement: 180,
    Review: 60,
    Revise: 150,
    Other: 60,
  };

const ACTIVE_PREP_TRANSITION_CAP_SEC = 900;
const SINGLE_STAGE_CAP_SEC = 86_400;

interface LeadEvent {
  readonly startMs: number;
  readonly date: string;
  readonly resolved: ResolvedTarget;
  readonly stage: CostDashboardStage;
  readonly fallbackSec: number;
}

interface PrLeadInfo {
  readonly resolved: ResolvedTarget;
  readonly createdMs: number;
  readonly createdDate: string;
  readonly mergedMs: number | null;
  readonly firstCommitMs: number | null;
  readonly hasAi: boolean;
  readonly lines: number;
}

function deriveMeanStageDurations(
  input: CostDashboardInputDto,
): Record<CostDashboardStage, number> {
  const durSamples: Record<CostDashboardStage, number[]> = {
    Decompose: [],
    Spec: [],
    Implement: [],
    Review: [],
    Revise: [],
    Other: [],
  };
  for (const run of input.runs) {
    if (isExcludedWorkflow(run.workflowName.getValue())) continue;
    const runStageTotals = new Map<CostDashboardStage, number>();
    for (const rec of run.records) {
      const ms = rec.durationMs?.getValue();
      if (ms === undefined || ms <= 0) continue;
      const st = resolveStageFromRecord(rec, run.workflowName.getValue());
      runStageTotals.set(st, (runStageTotals.get(st) ?? 0) + ms / 1000);
    }
    for (const [st, sec] of runStageTotals) {
      if (sec > 0) durSamples[st].push(sec);
    }
  }
  const mean: Record<CostDashboardStage, number> = {
    ...DEFAULT_STAGE_DURATION_SEC,
  };
  for (const st of STAGES) {
    const xs = durSamples[st];
    if (xs.length > 0) {
      mean[st] = Math.max(
        1,
        Math.round(xs.reduce((a, b) => a + b, 0) / xs.length),
      );
    }
  }
  return mean;
}

function collectLeadEvents(
  input: CostDashboardInputDto,
  resolver: CostDashboardTargetResolver,
  meanStageDurSec: Readonly<Record<CostDashboardStage, number>>,
  includePredicted: boolean,
): LeadEvent[] {
  const events: LeadEvent[] = [];
  for (const run of input.runs) {
    if (isExcludedWorkflow(run.workflowName.getValue())) continue;
    const startMs = Date.parse(run.createdAt.getValue());
    const date = runDate(run.createdAt.getValue());
    if (Number.isNaN(startMs) || date === null) continue;
    if (run.records.length > 0) {
      const grouped = new Map<
        string,
        { resolved: ResolvedTarget; stage: CostDashboardStage; durMs: number }
      >();
      for (const rec of run.records) {
        const resolved = resolver.resolveRecord(rec, run.headBranch.getValue());
        if (!resolved) continue;
        const stage = resolveStageFromRecord(rec, run.workflowName.getValue());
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
      const placeholder = { prompt: new TextVo("run") };
      const resolved = resolver.resolveRecord(
        placeholder,
        run.headBranch.getValue(),
      );
      if (!resolved) continue;
      const stage = resolveStageFromRecord(
        placeholder,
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
  return events;
}

function collectPrLeadInfos(
  input: CostDashboardInputDto,
  resolver: CostDashboardTargetResolver,
): Map<number, PrLeadInfo[]> {
  const prsByIssue = new Map<number, PrLeadInfo[]>();
  for (const pr of input.pullRequests ?? []) {
    const createdMs = Date.parse(pr.createdAt.getValue());
    const createdDate = runDate(pr.createdAt.getValue());
    if (Number.isNaN(createdMs) || createdDate === null) continue;
    const resolved = resolver.resolvePrTarget(pr);
    if (!resolved) continue;
    const mergedRaw = pr.mergedAt
      ? Date.parse(pr.mergedAt.getValue())
      : Number.NaN;
    const mergedMs = Number.isNaN(mergedRaw) ? null : mergedRaw;
    let firstCommitMs: number | null = null;
    for (const c of pr.commits) {
      const cm = Date.parse(c.committedAt.getValue());
      if (!Number.isNaN(cm) && (firstCommitMs === null || cm < firstCommitMs)) {
        firstCommitMs = cm;
      }
    }
    const arr = prsByIssue.get(resolved.issue) ?? [];
    arr.push({
      resolved,
      createdMs,
      createdDate,
      mergedMs,
      firstCommitMs,
      hasAi:
        isAiPullRequest(pr) ||
        (resolver.isProjectPrBranch(pr.headBranch.getValue()) &&
          pr.isAiAuthor.getValue()),
      lines: pr.additions.getValue() + pr.deletions.getValue(),
    });
    prsByIssue.set(resolved.issue, arr);
  }
  return prsByIssue;
}

export function accumulateStageLeadTimes(params: {
  readonly input: CostDashboardInputDto;
  readonly resolver: CostDashboardTargetResolver;
  readonly includePredicted: boolean;
  readonly lifecycle: boolean;
  readonly from: string | undefined;
  readonly to: string | undefined;
  readonly fProject: number | undefined;
  readonly fIssue: number | undefined;
  readonly emit: (date: string, stage: CostDashboardStage, sec: number) => void;
}): void {
  const {
    input,
    resolver,
    includePredicted,
    lifecycle,
    from,
    to,
    fProject,
    fIssue,
    emit,
  } = params;

  const meanStageDurSec = deriveMeanStageDurations(input);
  const events = collectLeadEvents(
    input,
    resolver,
    meanStageDurSec,
    includePredicted,
  );
  const prsByIssue = collectPrLeadInfos(input, resolver);
  const { lineFactor } = resolver.buildLeafPrLineScaler();

  const record = (
    date: string,
    resolved: ResolvedTarget,
    stage: CostDashboardStage,
    sec: number,
  ): void => {
    if (!(sec > 0)) return;
    if (!isDateInRange(date, lifecycle, from, to)) return;
    if (!matchesTargetFilter(resolved, fProject, fIssue)) return;
    emit(date, stage, Math.min(SINGLE_STAGE_CAP_SEC, sec));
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
      if (!p.hasAi) continue;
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
      const sec =
        rawSec <= ACTIVE_PREP_TRANSITION_CAP_SEC
          ? rawSec
          : cur.fallbackSec + 30;
      record(cur.date, cur.resolved, "Decompose", sec);
    }
  }

  if (includePredicted) {
    const earliestAiProjPr = new Map<number, PrLeadInfo>();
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
          next.startMs - cur.startMs <= SINGLE_STAGE_CAP_SEC * 1000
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
          endMs > cur.startMs ? (endMs - cur.startMs) / 1000 : cur.fallbackSec;
        const sec =
          cur.stage === "Spec" && rawSec > ACTIVE_PREP_TRANSITION_CAP_SEC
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
        (hasAiPr || resolved.isProjectLevel) &&
        (evts.length > 0 ||
          decomposeByProj.has(iss) ||
          (includePredicted && hasAiPr))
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
