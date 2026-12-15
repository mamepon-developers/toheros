import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  ClaudeUsageRecordDto,
  CostDashboardRunDto,
} from "../../core/entities/dto/index.ts";
import { parseClaudeUsageLine } from "../../core/entities/utility/ClaudeUsageLine.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
  TextVo,
} from "../../core/entities/vo/index.ts";
import { BranchLogic } from "../../src/logic/implement/BranchLogic.ts";
import { CostDashboardLogic } from "../../src/logic/implement/CostDashboardLogic.ts";
import { CostDashboardRenderLogic } from "../../src/logic/implement/CostDashboardRenderLogic.ts";
import {
  isDateInRange,
  runDate,
} from "../../src/logic/implement/CostDashboardShared.ts";
import {
  buildDateWindows,
  type CachedRunEntry,
  extractBranchTarget,
  extractUsageLinesFromJobLog,
  fetchAnthropicDaily,
  fetchIssueMetadata,
  listCandidateRuns,
  loadJsonlByKey,
  loadRepoConfig,
  mapLimit,
  openInBrowser,
  resolveJobsForRuns,
  runGh,
  saveJsonlByKey,
  shiftDays,
  syncPullRequests,
  toPullRequestDto,
} from "./io.ts";

const die = (msg: string): never => {
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(1);
};

const isDateStr = (s: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

const parsePosInt = (raw: string, flag: string): number | undefined => {
  if (!raw) return undefined;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n <= 0) {
    die(`${flag} must be a positive integer (got: ${raw})`);
  }
  return n;
};

const formatUsd = (v: number): string => `$${v.toFixed(2)}`;

export async function runCostDashboardCli(
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const repoSlug = (env.OPT_REPO ?? "").trim();
  const slashIdx = repoSlug.indexOf("/");
  if (slashIdx <= 0 || slashIdx === repoSlug.length - 1) {
    die(`Invalid repository "${repoSlug}". Expected <owner>/<repo>.`);
  }
  const repoOwner = repoSlug.slice(0, slashIdx);
  const repoName = repoSlug.slice(slashIdx + 1);

  const rawFrom = (env.OPT_FROM ?? "").trim();
  const rawTo = (env.OPT_TO ?? "").trim();
  if (rawFrom && !isDateStr(rawFrom)) {
    die(`--from must be YYYY-MM-DD (got: ${rawFrom})`);
  }
  if (rawTo && !isDateStr(rawTo)) {
    die(`--to must be YYYY-MM-DD (got: ${rawTo})`);
  }
  const daysOpt = parsePosInt((env.OPT_DAYS ?? "").trim(), "--days");
  const projectOpt = parsePosInt((env.OPT_PROJECT ?? "").trim(), "--project");
  const issueOpt = parsePosInt((env.OPT_ISSUE ?? "").trim(), "--issue");
  const adminKey = (env.OPT_ADMIN_KEY ?? "").trim();
  const enablePrediction = env.OPT_NO_PREDICT !== "1";
  const noOpen = env.OPT_NO_OPEN === "1";
  const cacheDir = resolve(env.OPT_CACHE_DIR || ".cache/toheros-cost");

  const today = new Date().toISOString().slice(0, 10);
  const lifecycle = projectOpt !== undefined || issueOpt !== undefined;
  let filterFrom: string | undefined = rawFrom || undefined;
  let filterTo: string | undefined = rawTo || undefined;
  if (!lifecycle && !filterFrom) {
    if (daysOpt !== undefined || !filterTo) {
      const anchor = filterTo || today;
      const span = daysOpt ?? 30;
      filterFrom = shiftDays(anchor, -(span - 1));
      if (!filterTo) filterTo = anchor;
    }
  }
  if (filterFrom && filterTo && filterFrom > filterTo) {
    die(`--from (${filterFrom}) must not be after --to (${filterTo})`);
  }

  const branchLogic = new BranchLogic();
  const logic = new CostDashboardLogic(branchLogic);
  const renderLogic = new CostDashboardRenderLogic();

  mkdirSync(cacheDir, { recursive: true });
  const cacheFile = join(cacheDir, "runs.jsonl");
  const pullsFile = join(cacheDir, "pulls.jsonl");
  const pullsMetaFile = join(cacheDir, "pulls-meta.json");
  const anthropicCacheFile = join(cacheDir, "anthropic-daily.json");
  const { map: cachedRuns, otherLines: otherRepoLines } =
    loadJsonlByKey<CachedRunEntry>(cacheFile, repoSlug, "runId");
  const { aiLabel, branchPatterns } = loadRepoConfig();

  const fetchStart = lifecycle
    ? shiftDays(today, -89)
    : (filterFrom ?? shiftDays(filterTo || today, -89));
  const fetchEnd = lifecycle ? today : filterTo || today;
  const windows = buildDateWindows(fetchStart, fetchEnd, 15);

  const [remoteRuns, cachedPullRequests, anthropicDaily] = await Promise.all([
    listCandidateRuns(repoOwner, repoName, windows),
    syncPullRequests({
      repoSlug,
      repoOwner,
      repoName,
      pullsPath: pullsFile,
      metaPath: pullsMetaFile,
      minDate: fetchStart,
      aiLabel,
    }),
    fetchAnthropicDaily({
      repoSlug,
      startIso: fetchStart,
      endIso: fetchEnd,
      apiKey: adminKey,
      cacheFilePath: anthropicCacheFile,
      envWorkspaceId: env.ANTHROPIC_WORKSPACE_ID ?? "",
    }),
  ]);

  const needsRunLogFetch = (r: { readonly runId: number }): boolean => {
    const cached = cachedRuns.get(r.runId);
    if (!cached) return true;
    if (cached.prChecked) return false;
    const lines = cached.lines ?? [];
    if (lines.length === 0) return false;
    if (
      extractBranchTarget(
        branchLogic,
        cached.headBranch ?? "",
        branchPatterns,
      ) !== null
    ) {
      return false;
    }
    return lines.some((l) => !/(?:^|\s)(?:issue|pr)=\d+(?:\s|$)/.test(l));
  };
  const uncached = remoteRuns.filter(needsRunLogFetch);

  if (uncached.length > 0) {
    const jobsByRunId = await resolveJobsForRuns(repoOwner, repoName, uncached);
    const jobTasks: Array<{ readonly runId: number; readonly jobId: number }> =
      [];
    for (const run of uncached) {
      for (const job of jobsByRunId.get(run.runId) ?? []) {
        jobTasks.push({ runId: run.runId, jobId: job.id });
      }
    }
    const linesByRunId = new Map<number, string[]>(
      uncached.map((r) => [r.runId, []]),
    );
    const transientFailedRuns = new Set<number>();
    const fetchJobLog = async (jobId: number): Promise<string | null> => {
      try {
        return await runGh([
          "api",
          `repos/${repoOwner}/${repoName}/actions/jobs/${jobId}/logs`,
        ]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err ?? "");
        if (/\b(?:404|410)\b/.test(msg)) return null;
        await new Promise((res) => setTimeout(res, 500));
        return await runGh([
          "api",
          `repos/${repoOwner}/${repoName}/actions/jobs/${jobId}/logs`,
        ]);
      }
    };
    await mapLimit(jobTasks, 12, async ({ runId, jobId }) => {
      try {
        const log = await fetchJobLog(jobId);
        if (log !== null) {
          const extracted = extractUsageLinesFromJobLog(log);
          if (extracted.length > 0) {
            linesByRunId.get(runId)?.push(...extracted);
          }
        }
      } catch {
        transientFailedRuns.add(runId);
      }
    });
    for (const run of uncached) {
      if (
        transientFailedRuns.has(run.runId) &&
        (linesByRunId.get(run.runId)?.length ?? 0) === 0
      ) {
        continue;
      }
      cachedRuns.set(run.runId, {
        repo: repoSlug,
        runId: run.runId,
        createdAt: run.createdAt,
        headBranch: run.headBranch,
        workflowName: run.workflowName,
        lines: linesByRunId.get(run.runId) ?? [],
        prChecked: true,
      });
    }
    saveJsonlByKey(cacheFile, otherRepoLines, cachedRuns, (e) => e.runId);
  }

  const prMapForCandidates = new Map(
    cachedPullRequests.map((pr) => [pr.number, pr]),
  );
  const allParsedRuns: CostDashboardRunDto[] = [];
  const candidateIssues = new Set<number>();
  if (projectOpt !== undefined) candidateIssues.add(projectOpt);
  if (issueOpt !== undefined) candidateIssues.add(issueOpt);

  for (const entry of cachedRuns.values()) {
    const records: ClaudeUsageRecordDto[] = (entry.lines ?? [])
      .map((l) => parseClaudeUsageLine(l))
      .filter((r): r is ClaudeUsageRecordDto => r !== null);
    allParsedRuns.push({
      runId: new CountVo(entry.runId),
      createdAt: new TextVo(entry.createdAt),
      headBranch: new TextVo(entry.headBranch),
      workflowName: new TextVo(entry.workflowName),
      records,
    });
    const d = runDate(entry.createdAt);
    if (d !== null && isDateInRange(d, lifecycle, filterFrom, filterTo)) {
      for (const rec of records) {
        if (rec.issueNumber) candidateIssues.add(rec.issueNumber.getValue());
        if (rec.parentIssueNumber) {
          candidateIssues.add(rec.parentIssueNumber.getValue());
        }
        if (rec.pullRequestNumber) {
          const pr = prMapForCandidates.get(rec.pullRequestNumber.getValue());
          if (pr?.linkedIssueNumber) candidateIssues.add(pr.linkedIssueNumber);
          const prBt = pr
            ? extractBranchTarget(branchLogic, pr.headBranch, branchPatterns)
            : null;
          if (prBt) candidateIssues.add(prBt.issue);
        }
      }
      const branchTarget = extractBranchTarget(
        branchLogic,
        entry.headBranch,
        branchPatterns,
      );
      if (branchTarget) candidateIssues.add(branchTarget.issue);
    }
  }

  for (const pr of cachedPullRequests) {
    const d = runDate(pr.createdAt);
    if (d === null || !isDateInRange(d, lifecycle, filterFrom, filterTo)) {
      continue;
    }
    if (pr.linkedIssueNumber) candidateIssues.add(pr.linkedIssueNumber);
    const prBt = extractBranchTarget(
      branchLogic,
      pr.headBranch,
      branchPatterns,
    );
    if (prBt) candidateIssues.add(prBt.issue);
  }

  const { titles, relations, issueStates } = await fetchIssueMetadata({
    repoOwner,
    repoName,
    issueNumbers: [...candidateIssues],
    minDate: fetchStart,
  });

  const result = logic.aggregate({
    runs: allParsedRuns,
    relations,
    branchPatterns: {
      projectBase: new TextVo(branchPatterns.projectBase),
      issue: new TextVo(branchPatterns.issue),
      childIssue: new TextVo(branchPatterns.childIssue),
    },
    filter: {
      ...(filterFrom ? { from: new TextVo(filterFrom) } : {}),
      ...(filterTo ? { to: new TextVo(filterTo) } : {}),
      ...(projectOpt !== undefined
        ? { project: new IssueNumber(projectOpt) }
        : {}),
      ...(issueOpt !== undefined ? { issue: new IssueNumber(issueOpt) } : {}),
    },
    pullRequests: cachedPullRequests.map(toPullRequestDto),
    issueStates,
    anthropicDaily,
    enablePrediction: new FlagVo(enablePrediction),
  });

  const htmlPath = join(cacheDir, "cost-dashboard.html");
  const csvPath = join(cacheDir, "cost-dashboard.csv");
  const jsonPath = join(cacheDir, "cost-dashboard.json");

  const prettyJson = `${JSON.stringify(
    JSON.parse(renderLogic.renderJson(result)),
    null,
    2,
  )}\n`;
  writeFileSync(
    htmlPath,
    renderLogic.renderHtml(result, titles, repoSlug),
    "utf8",
  );
  writeFileSync(csvPath, renderLogic.renderCsv(result, titles), "utf8");
  writeFileSync(jsonPath, prettyJson, "utf8");

  const scopeLabel =
    projectOpt !== undefined
      ? `project=#${projectOpt} (lifecycle)`
      : issueOpt !== undefined
        ? `issue=#${issueOpt} (lifecycle)`
        : `${filterFrom ?? "*"}..${filterTo ?? "*"}`;
  const summary = result.summary;
  const totalUsd = result.totals.totalCostUsd.getValue();
  const measuredUsd =
    summary?.measuredTotals.totalCostUsd.getValue() ?? totalUsd;
  const predictedRecords = summary?.predictedRecordCount.getValue() ?? 0;
  const projectsDone = summary?.completedProjectCount.getValue() ?? 0;
  const issuesDone = summary?.completedIssueCount.getValue() ?? 0;

  console.log(
    `[cost-dashboard] repo=${repoSlug} scope=${scopeLabel} fetched_runs=${uncached.length} cached_runs=${cachedRuns.size - uncached.length}`,
  );
  console.log(
    `[cost-dashboard] total_usd=${formatUsd(totalUsd)} measured_usd=${formatUsd(measuredUsd)} predicted_records=${predictedRecords} projects_done=${projectsDone} issues_done=${issuesDone}`,
  );
  console.log(`[cost-dashboard] html=${htmlPath}`);
  console.log(`[cost-dashboard] csv=${csvPath}`);
  console.log(`[cost-dashboard] json=${jsonPath}`);

  if (!noOpen) {
    await openInBrowser(htmlPath, env);
  }
}
