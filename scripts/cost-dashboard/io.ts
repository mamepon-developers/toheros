import { spawn } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type {
  CostDashboardAnthropicDayDto,
  CostDashboardIssueRelationDto,
  CostDashboardIssueStateDto,
  CostDashboardPullRequestDto,
} from "../../core/entities/dto/index.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
  PullRequestNumber,
  TextVo,
  UsdCostVo,
} from "../../core/entities/vo/index.ts";
import {
  isExcludedWorkflow,
  runDate,
} from "../../src/logic/implement/CostDashboardShared.ts";
import type { IBranchLogic } from "../../src/logic/interfaces/IBranchLogic.ts";

const PLACEHOLDER = "{{ISSUE_NUMBER}}";
const PREFIX = "[claude-usage]";
const PULLS_SCHEMA_VERSION = 4;

const LEGACY_PROJECT_BRANCH_RE =
  /^(?:feature\/base-issue|ai\/project|chore\/sync-base-issue)-(\d+)(?:[-/].*)?$/;
const LEGACY_ISSUE_BRANCH_RE =
  /^(?:ai|feature|feat|fix|chore|refactor|docs|test|perf|ci|build|security)\/issue-(\d+)(?:[-/].*)?$/;

const NON_CLAUDE_WORKFLOW_FILES = new Set([
  "board-sync.yml",
  "pr-auto-merge.yml",
  "auto-merge-gate3.yml",
  "kanban-sync.yml",
  "lint.yml",
  "typecheck.yml",
  "test.yml",
]);

export interface RepoBranchPatternsPlain {
  readonly projectBase: string;
  readonly issue: string;
  readonly childIssue: string;
}

export interface LoadedRepoConfig {
  readonly aiLabel: string;
  readonly branchPatterns: RepoBranchPatternsPlain;
}

export interface CachedRunEntry {
  readonly repo: string;
  readonly runId: number;
  readonly createdAt: string;
  readonly headBranch: string;
  readonly workflowName: string;
  readonly lines: readonly string[];
  readonly prChecked?: boolean;
}

export interface RemoteWorkflowRunSummary {
  readonly runId: number;
  readonly nodeId: string;
  readonly createdAt: string;
  readonly headBranch: string;
  readonly workflowName: string;
}

interface CachedCommitEntry {
  readonly oid: string;
  readonly committedAt: string;
  readonly isAiAuthor: boolean;
}

export interface CachedPullRequestEntry {
  readonly repo: string;
  readonly number: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly mergedAt: string | null;
  readonly headBranch: string;
  readonly additions: number;
  readonly deletions: number;
  readonly isAiAuthor: boolean;
  readonly hasAiCommit: boolean;
  readonly hasHumanCommit: boolean;
  readonly hasHumanReview: boolean;
  readonly linkedIssueNumber?: number;
  readonly commits: readonly CachedCommitEntry[];
}

interface PullsRepoMeta {
  readonly schemaVersion?: number;
  readonly coveredFrom?: string;
  readonly maxUpdatedAt?: string;
}

interface CachedAnthropicDayEntry {
  date: string;
  totalCostUsd: number;
  uncachedInputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
}

interface RawActorNode {
  readonly login?: string | null;
  readonly __typename?: string | null;
  readonly type?: string | null;
}

interface RawCommitAuthorNode {
  readonly name?: string | null;
  readonly email?: string | null;
  readonly user?: RawActorNode | null;
}

export const shiftDays = (isoDate: string, deltaDays: number): string =>
  new Date(Date.parse(`${isoDate}T00:00:00Z`) + deltaDays * 86_400_000)
    .toISOString()
    .slice(0, 10);

export function buildDateWindows(
  startIso: string,
  endIso: string,
  chunkDays = 14,
): string[] {
  const windows: string[] = [];
  let cur = startIso;
  while (cur <= endIso) {
    const next = shiftDays(cur, chunkDays - 1);
    const winEnd = next < endIso ? next : endIso;
    windows.push(`${cur}..${winEnd}`);
    cur = shiftDays(winEnd, 1);
  }
  return windows;
}

export function loadRepoConfig(
  configPath = ".github/toheros.config.json",
): LoadedRepoConfig {
  const defaults: LoadedRepoConfig = {
    aiLabel: "AI",
    branchPatterns: {
      projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
      issue: "feature/issue-{{ISSUE_NUMBER}}",
      childIssue: "feature/issue-{{ISSUE_NUMBER}}",
    },
  };
  const isValidPattern = (p: unknown): p is string =>
    typeof p === "string" &&
    p.trim().length > 0 &&
    p.split(PLACEHOLDER).length === 2 &&
    !/[\s~^:?*[\\"';&|<>`$]/.test(p);
  try {
    const cfg = JSON.parse(readFileSync(configPath, "utf8")) as {
      aiLabel?: unknown;
      branches?: Record<string, unknown>;
    };
    const b = cfg?.branches ?? {};
    return {
      aiLabel:
        typeof cfg?.aiLabel === "string" && cfg.aiLabel.trim()
          ? cfg.aiLabel.trim()
          : defaults.aiLabel,
      branchPatterns: {
        projectBase: isValidPattern(b.projectBase)
          ? b.projectBase.trim()
          : defaults.branchPatterns.projectBase,
        issue: isValidPattern(b.issue)
          ? b.issue.trim()
          : defaults.branchPatterns.issue,
        childIssue: isValidPattern(b.childIssue)
          ? b.childIssue.trim()
          : defaults.branchPatterns.childIssue,
      },
    };
  } catch {
    return defaults;
  }
}

export function extractBranchTarget(
  branchLogic: IBranchLogic,
  headBranch: string,
  branchPatterns: RepoBranchPatternsPlain,
): { readonly issue: number; readonly isProject: boolean } | null {
  if (
    branchLogic.isProjectIntegrationBranch(
      branchPatterns.projectBase,
      headBranch,
    )
  ) {
    const base = branchLogic.extractIssueNumberFromBranch(headBranch, [
      branchPatterns.projectBase,
    ]);
    if (base) return { issue: base.getValue(), isProject: true };
  }
  const configured = branchLogic.extractIssueNumberFromBranch(
    headBranch,
    [branchPatterns.issue, branchPatterns.childIssue].filter(Boolean),
  );
  if (configured) return { issue: configured.getValue(), isProject: false };

  const legacyProj = LEGACY_PROJECT_BRANCH_RE.exec(headBranch);
  if (legacyProj?.[1]) {
    const n = Number(legacyProj[1]);
    if (Number.isSafeInteger(n) && n > 0) return { issue: n, isProject: true };
  }
  const legacyIss = LEGACY_ISSUE_BRANCH_RE.exec(headBranch);
  if (legacyIss?.[1]) {
    const n = Number(legacyIss[1]);
    if (Number.isSafeInteger(n) && n > 0) return { issue: n, isProject: false };
  }
  return null;
}

export function runGh(
  args: readonly string[],
  inputStr?: string,
): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("gh", args, {
      stdio: [inputStr !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout?.on("data", (c: Buffer) => out.push(c));
    child.stderr?.on("data", (c: Buffer) => err.push(c));
    child.on("error", rejectPromise);
    child.on("close", (code) => {
      const stdout = Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8");
      if (code === 0) resolvePromise(stdout);
      else
        rejectPromise(
          new Error(`gh ${args.join(" ")} exited ${code}: ${stderr.trim()}`),
        );
    });
    if (inputStr !== undefined && child.stdin) {
      child.stdin.write(inputStr);
      child.stdin.end();
    }
  });
}

const ghJson = async <T>(endpoint: string): Promise<T> =>
  JSON.parse(await runGh(["api", endpoint])) as T;

async function ghGraphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
  extraHeaders: readonly string[] = [],
): Promise<T> {
  const headerArgs = extraHeaders.flatMap((h) => ["-H", h]);
  const out = await runGh(
    ["api", "graphql", ...headerArgs, "--input", "-"],
    JSON.stringify({ query, variables }),
  );
  const parsed = JSON.parse(out) as { data?: T; errors?: unknown[] };
  if (parsed.errors?.length) throw new Error(JSON.stringify(parsed.errors));
  return parsed.data as T;
}

export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let idx = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (idx < items.length) {
        const cur = idx++;
        const item = items[cur];
        if (item !== undefined) {
          results[cur] = await fn(item, cur);
        }
      }
    },
  );
  await Promise.all(workers);
  return results;
}

const shouldSkipWorkflowDef = (wf: {
  readonly path?: string;
  readonly name?: string;
}): boolean => {
  const p = String(wf.path ?? "");
  const base = p.split("/").pop() ?? "";
  if (p.startsWith("dynamic/") || base.startsWith("reusable-")) return true;
  if (NON_CLAUDE_WORKFLOW_FILES.has(base)) return true;
  return isExcludedWorkflow(String(wf.name ?? "")) || isExcludedWorkflow(base);
};

const isNonClaudeJobName = (name: string | undefined): boolean => {
  const seg = (
    String(name ?? "")
      .split("/")
      .pop() ?? ""
  )
    .trim()
    .toLowerCase();
  return (
    seg === "resolve-config" ||
    seg.startsWith("prepare") ||
    seg.startsWith("apply") ||
    seg.startsWith("resolve lock") ||
    seg.startsWith("resolve concurrency lock") ||
    seg.startsWith("advance parent") ||
    seg.startsWith("gate 3") ||
    seg.includes("kanban sync")
  );
};

const isAiActor = (actor: RawActorNode | null | undefined): boolean => {
  if (!actor) return false;
  const t = String(actor.__typename ?? actor.type ?? "").toLowerCase();
  const login = String(actor.login ?? "").toLowerCase();
  if (
    login === "dependabot" ||
    login.startsWith("dependabot[") ||
    login === "github-actions" ||
    login.startsWith("github-actions[")
  ) {
    return false;
  }
  return (
    t === "bot" ||
    login.endsWith("[bot]") ||
    login === "toheros" ||
    login === "toheros-bot" ||
    login.startsWith("claude")
  );
};

const isAiCommitAuthor = (
  ca: RawCommitAuthorNode | null | undefined,
): boolean => {
  if (!ca) return false;
  if (isAiActor(ca.user)) return true;
  const name = String(ca.name ?? "").toLowerCase();
  const email = String(ca.email ?? "").toLowerCase();
  if (
    name === "dependabot" ||
    name.startsWith("dependabot[") ||
    email.includes("dependabot[bot]@") ||
    name === "github-actions" ||
    name.startsWith("github-actions[") ||
    email.includes("github-actions[bot]@")
  ) {
    return false;
  }
  return (
    name.endsWith("[bot]") ||
    name === "toheros" ||
    name === "toheros-bot" ||
    name.includes("claude") ||
    email.includes("[bot]@") ||
    email.startsWith("toheros-bot@") ||
    email.endsWith("@anthropic.com")
  );
};

export function loadJsonlByKey<T extends { readonly repo: string }>(
  jsonlPath: string,
  repoSlug: string,
  keyField: keyof T,
): { map: Map<number, T>; otherLines: string[] } {
  const map = new Map<number, T>();
  const otherLines: string[] = [];
  if (!existsSync(jsonlPath)) return { map, otherLines };
  for (const line of readFileSync(jsonlPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed) as T;
      if (obj?.repo !== repoSlug) {
        otherLines.push(trimmed);
      } else {
        const key = obj[keyField];
        if (typeof key === "number" && Number.isSafeInteger(key)) {
          map.set(key, obj);
        }
      }
    } catch {
      // ignore corrupted line
    }
  }
  return { map, otherLines };
}

export function saveJsonlByKey<T>(
  jsonlPath: string,
  otherLines: readonly string[],
  repoMap: ReadonlyMap<number, T>,
  getKey: (entry: T) => number,
): void {
  const sorted = [...repoMap.values()].sort((a, b) => getKey(a) - getKey(b));
  const lines = [
    ...otherLines,
    ...sorted.map((entry) => JSON.stringify(entry)),
  ];
  const tmpPath = `${jsonlPath}.tmp.${process.pid}`;
  writeFileSync(tmpPath, `${lines.join("\n")}\n`, "utf8");
  renameSync(tmpPath, jsonlPath);
}

function loadPullsMeta(metaPath: string): Record<string, PullsRepoMeta> {
  if (!existsSync(metaPath)) return {};
  try {
    return (
      (JSON.parse(readFileSync(metaPath, "utf8")) as Record<
        string,
        PullsRepoMeta
      >) ?? {}
    );
  } catch {
    return {};
  }
}

export function toPullRequestDto(
  pr: CachedPullRequestEntry,
): CostDashboardPullRequestDto {
  return {
    number: new PullRequestNumber(pr.number),
    createdAt: new TextVo(pr.createdAt),
    headBranch: new TextVo(pr.headBranch),
    additions: new CountVo(Math.max(0, pr.additions)),
    deletions: new CountVo(Math.max(0, pr.deletions)),
    isAiAuthor: new FlagVo(pr.isAiAuthor),
    hasAiCommit: new FlagVo(pr.hasAiCommit),
    hasHumanCommit: new FlagVo(pr.hasHumanCommit),
    hasHumanReview: new FlagVo(pr.hasHumanReview),
    ...(pr.linkedIssueNumber !== undefined && pr.linkedIssueNumber > 0
      ? { linkedIssueNumber: new IssueNumber(pr.linkedIssueNumber) }
      : {}),
    mergedAt: pr.mergedAt ? new TextVo(pr.mergedAt) : null,
    commits: pr.commits.map((c) => ({
      oid: new TextVo(c.oid),
      committedAt: new TextVo(c.committedAt),
      isAiAuthor: new FlagVo(c.isAiAuthor),
    })),
  };
}

export async function syncPullRequests(params: {
  readonly repoSlug: string;
  readonly repoOwner: string;
  readonly repoName: string;
  readonly pullsPath: string;
  readonly metaPath: string;
  readonly minDate: string;
  readonly aiLabel: string;
}): Promise<CachedPullRequestEntry[]> {
  const {
    repoSlug,
    repoOwner,
    repoName,
    pullsPath,
    metaPath,
    minDate,
    aiLabel,
  } = params;
  const { map: cachedPrs, otherLines } = loadJsonlByKey<CachedPullRequestEntry>(
    pullsPath,
    repoSlug,
    "number",
  );
  const allMeta = loadPullsMeta(metaPath);
  const repoMeta = allMeta[repoSlug] ?? {};
  const schemaOk = repoMeta.schemaVersion === PULLS_SCHEMA_VERSION;
  const canIncremental =
    schemaOk &&
    cachedPrs.size > 0 &&
    typeof repoMeta.coveredFrom === "string" &&
    repoMeta.coveredFrom <= minDate &&
    typeof repoMeta.maxUpdatedAt === "string";

  const orderField = canIncremental ? "UPDATED_AT" : "CREATED_AT";
  let cursor: string | null = null;
  let dirty = !schemaOk;
  let newestUpdatedAt = schemaOk ? (repoMeta.maxUpdatedAt ?? "") : "";

  interface RawGraphqlPrNode {
    readonly number?: number;
    readonly createdAt?: string;
    readonly updatedAt?: string;
    readonly mergedAt?: string | null;
    readonly headRefName?: string;
    readonly additions?: number;
    readonly deletions?: number;
    readonly author?: RawActorNode | null;
    readonly mergedBy?: RawActorNode | null;
    readonly labels?: {
      readonly nodes?: ReadonlyArray<{ readonly name?: string } | null>;
    } | null;
    readonly closingIssuesReferences?: {
      readonly nodes?: ReadonlyArray<{ readonly number?: number } | null>;
    } | null;
    readonly reviews?: {
      readonly nodes?: ReadonlyArray<{
        readonly author?: RawActorNode | null;
        readonly state?: string;
      } | null>;
    } | null;
    readonly commits?: {
      readonly nodes?: ReadonlyArray<{
        readonly commit?: {
          readonly oid?: string;
          readonly committedDate?: string;
          readonly author?: RawCommitAuthorNode | null;
        } | null;
      } | null>;
    } | null;
  }

  const normalizePrNode = (
    node: RawGraphqlPrNode & { readonly number: number },
  ): CachedPullRequestEntry => {
    const labels = (node.labels?.nodes ?? [])
      .map((l) => l?.name)
      .filter((n): n is string => Boolean(n));
    const commits: CachedCommitEntry[] = (node.commits?.nodes ?? [])
      .map((n) => n?.commit)
      .filter((c): c is NonNullable<typeof c> => Boolean(c))
      .map((c) => ({
        oid: String(c.oid ?? ""),
        committedAt: String(c.committedDate ?? node.createdAt ?? ""),
        isAiAuthor: isAiCommitAuthor(c.author),
      }));
    const prIsAi = isAiActor(node.author) || labels.includes(aiLabel);
    const hasAiCommit =
      commits.some((c) => c.isAiAuthor) || (commits.length === 0 && prIsAi);
    const hasHumanCommit =
      commits.some((c) => !c.isAiAuthor) || (commits.length === 0 && !prIsAi);
    const humanReviewed = (node.reviews?.nodes ?? []).some(
      (r) => r?.author && !isAiActor(r.author),
    );
    const humanMerged = Boolean(node.mergedBy && !isAiActor(node.mergedBy));
    const openNeedsHuman =
      !node.mergedAt && labels.includes("auto-release:blocked");
    const linkedIssueNumber = (node.closingIssuesReferences?.nodes ?? []).find(
      (x): x is { readonly number: number } =>
        Boolean(x) &&
        typeof x?.number === "number" &&
        Number.isSafeInteger(x.number) &&
        x.number > 0,
    )?.number;
    return {
      repo: repoSlug,
      number: node.number,
      createdAt: String(node.createdAt ?? ""),
      updatedAt: String(node.updatedAt ?? node.createdAt ?? ""),
      mergedAt: node.mergedAt ? String(node.mergedAt) : null,
      headBranch: String(node.headRefName ?? ""),
      additions:
        typeof node.additions === "number" &&
        Number.isSafeInteger(node.additions)
          ? node.additions
          : 0,
      deletions:
        typeof node.deletions === "number" &&
        Number.isSafeInteger(node.deletions)
          ? node.deletions
          : 0,
      isAiAuthor: prIsAi,
      hasAiCommit,
      hasHumanCommit,
      hasHumanReview: humanReviewed || humanMerged || openNeedsHuman,
      ...(linkedIssueNumber !== undefined ? { linkedIssueNumber } : {}),
      commits,
    };
  };

  try {
    for (let page = 0; page < 40; page++) {
      interface PullRequestsQueryResult {
        readonly repository?: {
          readonly pullRequests?: {
            readonly pageInfo?: {
              readonly hasNextPage?: boolean;
              readonly endCursor?: string | null;
            };
            readonly nodes?: ReadonlyArray<RawGraphqlPrNode | null>;
          };
        };
      }
      const data: PullRequestsQueryResult =
        await ghGraphql<PullRequestsQueryResult>(
          `query($owner: String!, $name: String!, $after: String) {
          repository(owner: $owner, name: $name) {
            pullRequests(first: 50, orderBy: { field: ${orderField}, direction: DESC }, after: $after) {
              pageInfo { hasNextPage endCursor }
              nodes {
                number
                createdAt
                updatedAt
                mergedAt
                headRefName
                additions
                deletions
                author { login __typename }
                mergedBy { login __typename }
                labels(first: 20) { nodes { name } }
                closingIssuesReferences(first: 5) { nodes { number } }
                reviews(first: 30) { nodes { author { login __typename } state } }
                commits(first: 50) {
                  nodes {
                    commit {
                      oid
                      committedDate
                      author { name email user { login __typename } }
                    }
                  }
                }
              }
            }
          }
        }`,
          { owner: repoOwner, name: repoName, after: cursor },
        );
      const conn = data?.repository?.pullRequests;
      const nodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
      if (nodes.length === 0) break;
      let stop = false;
      for (const node of nodes) {
        if (
          !node ||
          typeof node.number !== "number" ||
          !Number.isSafeInteger(node.number)
        ) {
          continue;
        }
        const norm = normalizePrNode(
          node as RawGraphqlPrNode & { readonly number: number },
        );
        if (norm.updatedAt > newestUpdatedAt) newestUpdatedAt = norm.updatedAt;
        if (
          canIncremental &&
          repoMeta.maxUpdatedAt !== undefined &&
          norm.updatedAt <= repoMeta.maxUpdatedAt
        ) {
          stop = true;
          break;
        }
        cachedPrs.set(norm.number, norm);
        dirty = true;
        if (!canIncremental) {
          const cDay = runDate(norm.createdAt);
          if (cDay && cDay < minDate) stop = true;
        }
      }
      if (stop || !conn?.pageInfo?.hasNextPage) break;
      cursor = conn.pageInfo.endCursor ?? null;
    }
    if (dirty || !allMeta[repoSlug]) {
      saveJsonlByKey(pullsPath, otherLines, cachedPrs, (e) => e.number);
      const prevCovered = schemaOk ? repoMeta.coveredFrom : null;
      allMeta[repoSlug] = {
        schemaVersion: PULLS_SCHEMA_VERSION,
        coveredFrom:
          prevCovered && prevCovered < minDate ? prevCovered : minDate,
        maxUpdatedAt: newestUpdatedAt,
      };
      writeFileSync(metaPath, `${JSON.stringify(allMeta, null, 2)}\n`, "utf8");
    }
  } catch {
    // Proceed with cached PRs (or empty list in minimal mocks)
  }
  return [...cachedPrs.values()];
}

export async function fetchAnthropicDaily(params: {
  readonly repoSlug: string;
  readonly startIso: string;
  readonly endIso: string;
  readonly apiKey: string;
  readonly cacheFilePath: string;
  readonly envWorkspaceId?: string;
}): Promise<CostDashboardAnthropicDayDto[]> {
  const {
    repoSlug,
    startIso,
    endIso,
    apiKey,
    cacheFilePath,
    envWorkspaceId = "",
  } = params;
  if (!apiKey) return [];
  let workspaceId = envWorkspaceId.trim();
  if (!workspaceId) {
    try {
      const out = await runGh([
        "variable",
        "get",
        "ANTHROPIC_WORKSPACE_ID",
        "-R",
        repoSlug,
      ]);
      workspaceId = out.trim();
    } catch {
      workspaceId = "";
    }
  }
  const startingAt = `${startIso}T00:00:00Z`;
  const endingAt = `${shiftDays(endIso, 1)}T00:00:00Z`;
  const headers = {
    "x-api-key": apiKey,
    "anthropic-version": "2023-06-01",
  };
  const byDate = new Map<string, CachedAnthropicDayEntry>();
  const ensureDay = (d: string): CachedAnthropicDayEntry => {
    const cur = byDate.get(d) ?? {
      date: d,
      totalCostUsd: 0,
      uncachedInputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    byDate.set(d, cur);
    return cur;
  };

  const toDtos = (
    entries: readonly CachedAnthropicDayEntry[],
  ): CostDashboardAnthropicDayDto[] =>
    entries.map((d) => ({
      date: new TextVo(d.date),
      totalCostUsd: new UsdCostVo(Math.max(0, d.totalCostUsd)),
      uncachedInputTokens: new CountVo(
        Math.max(0, Math.round(d.uncachedInputTokens)),
      ),
      outputTokens: new CountVo(Math.max(0, Math.round(d.outputTokens))),
      cacheReadInputTokens: new CountVo(
        Math.max(0, Math.round(d.cacheReadInputTokens)),
      ),
      cacheCreationInputTokens: new CountVo(
        Math.max(0, Math.round(d.cacheCreationInputTokens)),
      ),
    }));

  const scanReport = async (
    endpoint: string,
    onResult: (
      day: CachedAnthropicDayEntry,
      row: Record<string, unknown>,
    ) => void,
  ): Promise<void> => {
    let pageToken = "";
    for (let p = 0; p < 15; p++) {
      const qs = new URLSearchParams({
        starting_at: startingAt,
        ending_at: endingAt,
        bucket_width: "1d",
        limit: "31",
      });
      if (workspaceId) qs.append("group_by[]", "workspace_id");
      if (pageToken) qs.set("page", pageToken);
      const res = await fetch(
        `https://api.anthropic.com/v1/organizations/${endpoint}?${qs.toString()}`,
        { headers },
      );
      if (!res.ok) break;
      const body = (await res.json()) as {
        data?: ReadonlyArray<{
          starting_at?: string;
          results?: ReadonlyArray<Record<string, unknown>>;
        }>;
        has_more?: boolean;
        next_page?: string;
      };
      for (const bucket of body?.data ?? []) {
        const d = runDate(bucket?.starting_at ?? "");
        if (!d) continue;
        for (const r of bucket?.results ?? []) {
          if (
            workspaceId &&
            typeof r?.workspace_id === "string" &&
            r.workspace_id !== workspaceId
          ) {
            continue;
          }
          onResult(ensureDay(d), r);
        }
      }
      if (!body?.has_more || !body?.next_page) break;
      pageToken = body.next_page;
    }
  };

  try {
    await scanReport("usage_report/messages", (day, r) => {
      day.uncachedInputTokens += Number(r?.uncached_input_tokens ?? 0) || 0;
      day.outputTokens += Number(r?.output_tokens ?? 0) || 0;
      day.cacheReadInputTokens += Number(r?.cache_read_input_tokens ?? 0) || 0;
      const cc = r?.cache_creation as Record<string, unknown> | undefined;
      day.cacheCreationInputTokens +=
        cc && typeof cc === "object"
          ? (Number(cc.ephemeral_5m_input_tokens ?? 0) || 0) +
            (Number(cc.ephemeral_1h_input_tokens ?? 0) || 0) +
            (Number(cc.input_tokens ?? 0) || 0)
          : Number(r?.cache_creation_input_tokens ?? 0) || 0;
    });
    await scanReport("cost_report", (day, r) => {
      day.totalCostUsd +=
        r?.cost_usd !== undefined
          ? Number(r.cost_usd) || 0
          : (Number(r?.amount ?? 0) || 0) / 100;
    });

    const list = [...byDate.values()].sort((a, b) =>
      a.date < b.date ? -1 : 1,
    );
    if (list.length > 0) {
      writeFileSync(
        cacheFilePath,
        `${JSON.stringify(list, null, 2)}\n`,
        "utf8",
      );
    }
    return toDtos(list);
  } catch {
    if (existsSync(cacheFilePath)) {
      try {
        const cached = JSON.parse(readFileSync(cacheFilePath, "utf8")) as
          | CachedAnthropicDayEntry[]
          | null;
        return toDtos(cached ?? []);
      } catch {
        return [];
      }
    }
    return [];
  }
}

export async function listCandidateRuns(
  repoOwner: string,
  repoName: string,
  windows: readonly string[],
): Promise<RemoteWorkflowRunSummary[]> {
  interface RawWorkflowDef {
    readonly id: number;
    readonly name?: string;
    readonly path?: string;
  }
  let workflows: RawWorkflowDef[] = [];
  try {
    const wfRes = await ghJson<{ workflows?: RawWorkflowDef[] }>(
      `repos/${repoOwner}/${repoName}/actions/workflows?per_page=100`,
    );
    if (Array.isArray(wfRes?.workflows) && wfRes.workflows.length > 0) {
      workflows = wfRes.workflows.filter((w) => !shouldSkipWorkflowDef(w));
    }
  } catch {
    workflows = [];
  }

  const statuses = ["success", "failure", "cancelled", "timed_out"];
  const queries: string[] = [];
  if (workflows.length > 0) {
    for (const wf of workflows) {
      for (const win of windows) {
        for (const st of statuses) {
          queries.push(
            `repos/${repoOwner}/${repoName}/actions/workflows/${wf.id}/runs?status=${st}&created=${win}`,
          );
        }
      }
    }
  } else {
    for (const win of windows) {
      queries.push(
        `repos/${repoOwner}/${repoName}/actions/runs?status=completed&created=${win}`,
      );
    }
  }

  const found = new Map<number, RemoteWorkflowRunSummary>();
  await mapLimit(queries, 8, async (baseQuery) => {
    for (let page = 1; page <= 10; page++) {
      const data = await ghJson<{
        workflow_runs?: ReadonlyArray<{
          readonly id?: number;
          readonly node_id?: string;
          readonly status?: string;
          readonly conclusion?: string | null;
          readonly created_at?: string;
          readonly head_branch?: string;
          readonly name?: string;
          readonly path?: string;
        }>;
      }>(`${baseQuery}&per_page=100&page=${page}`);
      const list = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
      for (const r of list) {
        if (
          r &&
          typeof r.id === "number" &&
          Number.isSafeInteger(r.id) &&
          r.status === "completed" &&
          r.conclusion !== "skipped"
        ) {
          found.set(r.id, {
            runId: r.id,
            nodeId: r.node_id ?? "",
            createdAt: r.created_at ?? "",
            headBranch: r.head_branch ?? "",
            workflowName: r.name ?? r.path ?? "",
          });
        }
      }
      if (list.length < 100) break;
    }
  });
  return [...found.values()];
}

interface FilteredClaudeJob {
  readonly id: number;
  readonly name: string;
}

const filterClaudeJobs = (
  rawJobs: ReadonlyArray<Record<string, unknown> | null> | undefined,
  idKey: string,
): FilteredClaudeJob[] =>
  (rawJobs ?? [])
    .filter(
      (j): j is Record<string, unknown> =>
        Boolean(j) &&
        typeof j?.[idKey] === "number" &&
        Number.isSafeInteger(j[idKey]) &&
        String(j.conclusion ?? "").toLowerCase() !== "skipped" &&
        !isNonClaudeJobName(String(j.name ?? "")),
    )
    .map((j) => ({
      id: j[idKey] as number,
      name: String(j.name ?? ""),
    }));

export async function resolveJobsForRuns(
  repoOwner: string,
  repoName: string,
  uncachedRuns: readonly RemoteWorkflowRunSummary[],
): Promise<Map<number, FilteredClaudeJob[]>> {
  const jobsByRunId = new Map<number, FilteredClaudeJob[]>();
  const withNodeId = uncachedRuns.filter((r) => Boolean(r.nodeId));
  const batches: RemoteWorkflowRunSummary[][] = [];
  for (let i = 0; i < withNodeId.length; i += 50) {
    batches.push(withNodeId.slice(i, i + 50));
  }
  await mapLimit(batches, 6, async (batch) => {
    try {
      const data = await ghGraphql<{
        nodes?: ReadonlyArray<{
          readonly databaseId?: number;
          readonly checkSuite?: {
            readonly checkRuns?: {
              readonly nodes?: ReadonlyArray<Record<string, unknown> | null>;
            };
          };
        } | null>;
      }>(
        `query($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on WorkflowRun {
              databaseId
              checkSuite {
                checkRuns(first: 30) {
                  nodes { databaseId name conclusion }
                }
              }
            }
          }
        }`,
        { ids: batch.map((r) => r.nodeId) },
      );
      for (const node of data?.nodes ?? []) {
        if (
          !node ||
          typeof node.databaseId !== "number" ||
          !Number.isSafeInteger(node.databaseId)
        ) {
          continue;
        }
        const checkNodes = node.checkSuite?.checkRuns?.nodes;
        if (!Array.isArray(checkNodes) || checkNodes.length === 0) continue;
        jobsByRunId.set(
          node.databaseId,
          filterClaudeJobs(checkNodes, "databaseId"),
        );
      }
    } catch {
      // Fall back to REST per-run jobs endpoint below
    }
  });

  const missing = uncachedRuns.filter((r) => !jobsByRunId.has(r.runId));
  await mapLimit(missing, 8, async (run) => {
    try {
      const res = await ghJson<{
        jobs?: ReadonlyArray<Record<string, unknown> | null>;
      }>(
        `repos/${repoOwner}/${repoName}/actions/runs/${run.runId}/jobs?per_page=100`,
      );
      jobsByRunId.set(run.runId, filterClaudeJobs(res?.jobs, "id"));
    } catch {
      jobsByRunId.set(run.runId, []);
    }
  });
  return jobsByRunId;
}

export function extractUsageLinesFromJobLog(rawLog: string): string[] {
  let jobIssue: number | null = null;
  let jobPr: number | null = null;
  for (const line of rawLog.split(/\r?\n/)) {
    if (jobIssue === null) {
      const m = /(?:^|\s)STAGE_ISSUE_NUMBER:\s*(\d+)\s*$/.exec(line);
      if (m) {
        const n = Number(m[1]);
        if (Number.isSafeInteger(n) && n > 0) jobIssue = n;
      }
    }
    if (jobPr === null) {
      const mp = /(?:^|\s)STAGE_PR_NUMBER:\s*(\d+)\s*$/.exec(line);
      if (mp) {
        const n = Number(mp[1]);
        if (Number.isSafeInteger(n) && n > 0) jobPr = n;
      }
    }
    if (jobIssue !== null && jobPr !== null) break;
  }
  const usageLines: string[] = [];
  for (const line of rawLog.split(/\r?\n/)) {
    if (
      !/^(?:\d{4}-\d{2}-\d{2}T\S+\s+)?\[claude-usage\]\s+prompt=/.test(line)
    ) {
      continue;
    }
    const idx = line.indexOf(PREFIX);
    let clean = line.slice(idx).trim();
    if (jobIssue !== null && !/(?:^|\s)issue=\d+(?:\s|$)/.test(clean)) {
      clean = `${clean} issue=${jobIssue}`;
    }
    if (jobPr !== null && !/(?:^|\s)pr=\d+(?:\s|$)/.test(clean)) {
      clean = `${clean} pr=${jobPr}`;
    }
    usageLines.push(clean);
  }
  return usageLines;
}

export async function fetchIssueMetadata(params: {
  readonly repoOwner: string;
  readonly repoName: string;
  readonly issueNumbers: readonly number[];
  readonly minDate: string;
}): Promise<{
  readonly titles: ReadonlyMap<number, string>;
  readonly relations: readonly CostDashboardIssueRelationDto[];
  readonly issueStates: readonly CostDashboardIssueStateDto[];
}> {
  const { repoOwner, repoName, issueNumbers, minDate } = params;
  const titles = new Map<number, string>();
  const parentMap = new Map<number, number | null>();
  const stateMap = new Map<
    number,
    {
      readonly issueNumber: number;
      readonly isClosed: boolean;
      readonly closedAt: string | null;
      readonly isProject: boolean;
    }
  >();

  interface RawIssueNode {
    readonly number?: number;
    readonly title?: string;
    readonly state?: string;
    readonly stateReason?: string | null;
    readonly closedAt?: string | null;
    readonly updatedAt?: string | null;
    readonly parent?: RawIssueNode | null;
    readonly subIssues?: {
      readonly totalCount?: number;
      readonly nodes?: ReadonlyArray<RawIssueNode | null>;
    } | null;
  }

  const recordState = (
    num: number,
    stateStr: string | undefined,
    closedAtStr: string | null | undefined,
    isProj: boolean,
    stateReasonStr: string | null | undefined,
  ) => {
    const prev = stateMap.get(num);
    const reason = String(stateReasonStr ?? "").toUpperCase();
    const completedClose =
      String(stateStr ?? "").toUpperCase() === "CLOSED" &&
      reason !== "NOT_PLANNED";
    stateMap.set(num, {
      issueNumber: num,
      isClosed:
        reason === "NOT_PLANNED"
          ? false
          : completedClose || Boolean(prev?.isClosed),
      closedAt: closedAtStr || prev?.closedAt || null,
      isProject: Boolean(isProj) || Boolean(prev?.isProject),
    });
  };

  const unique = [...new Set(issueNumbers)].filter(
    (n) => Number.isSafeInteger(n) && n > 0,
  );
  for (let i = 0; i < unique.length; i += 40) {
    const batch = unique.slice(i, i + 40);
    const fields = batch
      .map(
        (n) =>
          `i${n}: issueOrPullRequest(number: ${n}) { ... on Issue { number title state stateReason closedAt parent { number title state stateReason closedAt } subIssues(first: 50) { totalCount nodes { number title state stateReason closedAt } } } }`,
      )
      .join("\n");
    try {
      const data = await ghGraphql<{
        repository?: Record<string, RawIssueNode | null>;
      }>(
        `query($owner: String!, $name: String!) {
          repository(owner: $owner, name: $name) {
            ${fields}
          }
        }`,
        { owner: repoOwner, name: repoName },
        ["GraphQL-Features: sub_issues"],
      );
      const repoObj = data?.repository ?? {};
      for (const n of batch) {
        const node = repoObj[`i${n}`];
        if (
          !node ||
          typeof node.number !== "number" ||
          !Number.isSafeInteger(node.number)
        ) {
          continue;
        }
        if (typeof node.title === "string") titles.set(node.number, node.title);
        const subNodes = node.subIssues?.nodes ?? [];
        const hasSubs =
          (node.subIssues?.totalCount ?? 0) > 0 || subNodes.length > 0;
        recordState(
          node.number,
          node.state,
          node.closedAt,
          hasSubs,
          node.stateReason,
        );
        if (
          node.parent &&
          typeof node.parent.number === "number" &&
          Number.isSafeInteger(node.parent.number)
        ) {
          parentMap.set(node.number, node.parent.number);
          if (typeof node.parent.title === "string") {
            titles.set(node.parent.number, node.parent.title);
          }
          recordState(
            node.parent.number,
            node.parent.state,
            node.parent.closedAt,
            true,
            node.parent.stateReason,
          );
        } else if (!parentMap.has(node.number)) {
          parentMap.set(node.number, null);
        }
        for (const sub of subNodes) {
          if (
            sub &&
            typeof sub.number === "number" &&
            Number.isSafeInteger(sub.number)
          ) {
            parentMap.set(sub.number, node.number);
            if (typeof sub.title === "string")
              titles.set(sub.number, sub.title);
            recordState(
              sub.number,
              sub.state,
              sub.closedAt,
              false,
              sub.stateReason,
            );
          }
        }
      }
    } catch {
      // Continue if GraphQL sub_issues fails
    }
  }

  try {
    let cursor: string | null = null;
    for (let page = 0; page < 50; page++) {
      interface ClosedIssuesQueryResult {
        readonly repository?: {
          readonly issues?: {
            readonly pageInfo?: {
              readonly hasNextPage?: boolean;
              readonly endCursor?: string | null;
            };
            readonly nodes?: ReadonlyArray<RawIssueNode | null>;
          };
        };
      }
      const data: ClosedIssuesQueryResult =
        await ghGraphql<ClosedIssuesQueryResult>(
          `query($owner: String!, $name: String!, $after: String) {
          repository(owner: $owner, name: $name) {
            issues(states: [CLOSED], first: 100, orderBy: { field: UPDATED_AT, direction: DESC }, after: $after) {
              pageInfo { hasNextPage endCursor }
              nodes {
                number
                title
                state
                stateReason
                closedAt
                updatedAt
                parent { number title state stateReason closedAt }
                subIssues(first: 1) { totalCount }
              }
            }
          }
        }`,
          { owner: repoOwner, name: repoName, after: cursor },
          ["GraphQL-Features: sub_issues"],
        );
      const conn = data?.repository?.issues;
      const nodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
      if (nodes.length === 0) break;
      let stop = false;
      for (const node of nodes) {
        if (
          !node ||
          typeof node.number !== "number" ||
          !Number.isSafeInteger(node.number)
        ) {
          continue;
        }
        const uDay = runDate(node.updatedAt ?? node.closedAt ?? "");
        if (uDay && uDay < minDate) {
          stop = true;
          break;
        }
        if (typeof node.title === "string") titles.set(node.number, node.title);
        const isProj = (node.subIssues?.totalCount ?? 0) > 0;
        recordState(
          node.number,
          node.state,
          node.closedAt,
          isProj,
          node.stateReason,
        );
        if (
          node.parent &&
          typeof node.parent.number === "number" &&
          Number.isSafeInteger(node.parent.number)
        ) {
          parentMap.set(node.number, node.parent.number);
          if (typeof node.parent.title === "string") {
            titles.set(node.parent.number, node.parent.title);
          }
          recordState(
            node.parent.number,
            node.parent.state,
            node.parent.closedAt,
            true,
            node.parent.stateReason,
          );
        }
      }
      if (stop || !conn?.pageInfo?.hasNextPage) break;
      cursor = conn.pageInfo.endCursor ?? null;
    }
  } catch {
    // Optional query; ignore in minimal mocks
  }

  const relations: CostDashboardIssueRelationDto[] = [
    ...parentMap.entries(),
  ].map(([issueNumber, parentIssueNumber]) => ({
    issueNumber: new IssueNumber(issueNumber),
    parentIssueNumber:
      parentIssueNumber !== null ? new IssueNumber(parentIssueNumber) : null,
  }));
  const issueStates: CostDashboardIssueStateDto[] = [...stateMap.values()].map(
    (s) => ({
      issueNumber: new IssueNumber(s.issueNumber),
      isClosed: new FlagVo(s.isClosed),
      closedAt: s.closedAt ? new TextVo(s.closedAt) : null,
      isProject: new FlagVo(s.isProject),
    }),
  );
  return { titles, relations, issueStates };
}

export function openInBrowser(
  htmlPath: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const customOpener = (env.TOHEROS_BROWSER_OPENER ?? "").trim();
  let cmd = customOpener;
  let args = [htmlPath];
  if (!cmd) {
    if (process.platform === "darwin") {
      cmd = "open";
    } else if (process.platform === "win32") {
      cmd = "cmd";
      args = ["/c", "start", "", htmlPath];
    } else {
      cmd = "xdg-open";
    }
  }
  return new Promise((resolvePromise) => {
    try {
      const child = spawn(cmd, args, {
        stdio: "ignore",
        detached: !customOpener,
      });
      child.on("error", () => resolvePromise(false));
      if (customOpener) {
        child.on("close", (code) => resolvePromise(code === 0));
      } else {
        child.unref();
        resolvePromise(true);
      }
    } catch {
      resolvePromise(false);
    }
  });
}
