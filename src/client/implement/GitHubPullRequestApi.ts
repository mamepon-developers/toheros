import { inject, injectable, optional } from "inversify";
import { GITHUB_MAX_PER_PAGE } from "../../../core/entities/constants/index.ts";
import type {
  ClientAppIdentityDto,
  ClientBranchCreateResultDto,
  ClientCreatePullRequestInputDto,
  ClientCreatePullRequestResultDto,
  ClientFailedCheckRunDto,
  ClientIssueCommentDto,
  ClientPullRequestDto,
  ClientPullRequestFileDto,
  ClientPullRequestRefDto,
  ClientPullRequestReviewDto,
  ClientReviewCommentDto,
  ClientUpdatePullRequestInputDto,
} from "../../../core/entities/dto/index.ts";
import {
  CI_FAILURE_PER_RUN_MAX_CHARS,
  GitHubHttpError,
  type IGitHubHttpClient,
  isFailedCiConclusion,
  isToherosOwnWorkflow,
  sanitizeCiFailureText,
  stripCiPostJobNoise,
} from "../../../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchCreateResultVo,
  BranchName,
  ClientActorVo,
  CollaboratorPermissionVo,
  CommitSha,
  CountVo,
  FlagVo,
  HeadCiStateVo,
  ItemStateVo,
  LabelName,
  type Nullable,
  PullRequestMergeableStateVo,
  PullRequestNumber,
  PullRequestReviewStateVo,
  type RepositorySlug,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientPullRequestApi } from "../interfaces/IClientPullRequestApi.ts";

const encodeRef = (branch: BranchName): string =>
  branch.getValue().split("/").map(encodeURIComponent).join("/");

const toNonNegCount = (v: unknown): CountVo => {
  const n = Number(v ?? 0);
  return new CountVo(Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);
};

const toNullableCount = (v: unknown): Nullable<CountVo> =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0
    ? new CountVo(v)
    : null;

const toNullableCommitSha = (v: unknown): CommitSha | null => {
  if (typeof v !== "string") return null;
  const sha = CommitSha.of(v.trim());
  return sha.isValid() ? sha : null;
};

const toNullableText = (v: unknown): Nullable<TextVo> =>
  v === null || v === undefined ? null : new TextVo(String(v));

type RawPerformedViaApp = { id?: number | null; slug?: string | null } | null;

const toAppIdentity = (
  raw: RawPerformedViaApp | undefined,
): ClientAppIdentityDto | null => {
  if (!raw || typeof raw !== "object") return null;
  const id = toNullableCount(raw.id),
    slug = raw.slug?.trim() ? new TextVo(raw.slug.trim()) : null;
  return id || slug ? { id, slug } : null;
};

const toNullableBody = (v: unknown): Nullable<BodyVo> =>
  v === null || v === undefined ? null : new BodyVo(String(v));

@injectable()
export class GitHubPullRequestApi implements IClientPullRequestApi {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
    @inject(DI_TYPES.ProcessEnv)
    @optional()
    private readonly env?: NodeJS.ProcessEnv,
  ) {}

  /** CI 完了ポーリング時の待機関数（テストでは差し替えて待機を省略できる）。 */
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
  ciPollAttempts = 18;
  ciPollIntervalMs = 10_000;

  async branchExists(
    repository: RepositorySlug,
    branch: BranchName,
  ): Promise<boolean> {
    try {
      const r = await this.http.rest<{ object?: { sha?: string } }>(
        `/repos/${repository.getValue()}/git/ref/heads/${encodeRef(branch)}`,
      );
      return Boolean(r?.object?.sha);
    } catch (err) {
      if (err instanceof GitHubHttpError && err.status !== 404) throw err;
      return false;
    }
  }

  async createBranchFromBase(
    repository: RepositorySlug,
    branch: BranchName,
    baseBranch: BranchName,
  ): Promise<ClientBranchCreateResultDto> {
    const slug = repository.getValue(),
      baseRef = await this.http.rest<{ object?: { sha?: string } }>(
        `/repos/${slug}/git/ref/heads/${encodeRef(baseBranch)}`,
      );
    if (!baseRef?.object?.sha)
      throw new Error(
        `Could not resolve SHA of base branch "${baseBranch.getValue()}" in ${slug}.`,
      );
    try {
      await this.http.rest(`/repos/${slug}/git/refs`, {
        method: "POST",
        body: JSON.stringify({
          ref: `refs/heads/${branch.getValue()}`,
          sha: baseRef.object.sha,
        }),
      });
      return BranchCreateResultVo.Created;
    } catch (err) {
      if (
        err instanceof GitHubHttpError &&
        err.status === 422 &&
        /already exists/i.test(err.message)
      )
        return BranchCreateResultVo.Exists;
      throw err;
    }
  }

  async listTags(repository: RepositorySlug): Promise<string[]> {
    const out: string[] = [];
    // 1 ページ最大 100 件・最大 30 ページまで走査する。
    for (let page = 1; page <= 30; page++) {
      const rows = await this.http.rest<Array<{ name?: string }>>(
        `/repos/${repository.getValue()}/tags?per_page=${GITHUB_MAX_PER_PAGE}&page=${page}`,
      );
      for (const r of Array.isArray(rows) ? rows : [])
        if (typeof r?.name === "string" && r.name) out.push(r.name);
      if (!Array.isArray(rows) || rows.length < GITHUB_MAX_PER_PAGE) break;
    }
    return out;
  }

  async findOpenByHead(
    repository: RepositorySlug,
    headBranch: BranchName,
    baseBranch?: BranchName,
  ): Promise<ClientPullRequestRefDto | null> {
    const slug = repository.getValue(),
      q = new URLSearchParams({
        state: "open",
        head: `${slug.split("/")[0]}:${headBranch.getValue()}`,
        ...(baseBranch ? { base: baseBranch.getValue() } : {}),
      }),
      prs = await this.http.rest<
        Array<{
          number: number;
          html_url?: string;
          draft?: boolean;
          head?: { sha?: string };
        }>
      >(`/repos/${slug}/pulls?${q.toString()}`);
    if (!Array.isArray(prs) || !prs[0]?.number) return null;
    return {
      pullRequestNumber: new PullRequestNumber(prs[0].number),
      htmlUrl: new TextVo(prs[0].html_url ?? ""),
      headSha: toNullableCommitSha(prs[0].head?.sha),
      ...(typeof prs[0].draft === "boolean"
        ? { draft: new FlagVo(prs[0].draft) }
        : {}),
    };
  }

  async get(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientPullRequestDto> {
    const raw = await this.http.rest<{
      number?: number;
      state?: string;
      title?: string;
      body?: string | null;
      mergeable?: boolean | null;
      mergeable_state?: string | null;
      merged?: boolean | null;
      draft?: boolean | null;
      head: { ref: string; sha?: string };
      base: { ref: string };
      labels?: ReadonlyArray<{ readonly name?: string } | string>;
    }>(`/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}`);
    return {
      pullRequestNumber: new PullRequestNumber(
        raw.number ?? pullRequestNumber.getValue(),
      ),
      state: ItemStateVo.from(raw.state),
      title: new TextVo(raw.title ?? ""),
      body: new BodyVo(raw.body ?? ""),
      headBranch: new BranchName(raw.head.ref),
      headSha: toNullableCommitSha(raw.head.sha),
      baseBranch: new BranchName(raw.base.ref),
      labels: (raw.labels ?? [])
        .map((l) => (typeof l === "string" ? l : (l?.name ?? "")))
        .map((s) => s.trim())
        .filter(Boolean)
        .map((name) => new LabelName(name)),
      mergeable:
        raw.mergeable === null || raw.mergeable === undefined
          ? null
          : new FlagVo(Boolean(raw.mergeable)),
      mergeableState: PullRequestMergeableStateVo.fromNullable(
        raw.mergeable_state,
      ),
      merged: typeof raw.merged === "boolean" ? new FlagVo(raw.merged) : null,
      ...(typeof raw.draft === "boolean"
        ? { draft: new FlagVo(raw.draft) }
        : {}),
    };
  }

  async listReviews(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientPullRequestReviewDto[]> {
    const rows = await this.http.rest<
      Array<{
        id?: number;
        state?: string | null;
        body?: string | null;
        submitted_at?: string | null;
        html_url?: string | null;
        author_association?: string | null;
        commit_id?: string | null;
        user?: { login?: string | null; type?: string | null } | null;
      }>
    >(
      `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}/reviews?per_page=${GITHUB_MAX_PER_PAGE}`,
    );
    return (Array.isArray(rows) ? rows : []).map((raw) => ({
      id: toNonNegCount(raw.id),
      state: PullRequestReviewStateVo.fromNullable(raw.state),
      body: toNullableBody(raw.body),
      submittedAt: toNullableText(raw.submitted_at),
      htmlUrl: toNullableText(raw.html_url),
      authorAssociation: AuthorAssociationVo.fromNullable(
        raw.author_association,
      ),
      user: ClientActorVo.fromPlain(raw.user),
      commitId: toNullableCommitSha(raw.commit_id),
    }));
  }

  async listReviewComments(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientReviewCommentDto[]> {
    const rows = await this.http.rest<
      Array<{
        id?: number;
        pull_request_review_id?: number | null;
        in_reply_to_id?: number | null;
        path?: string;
        line?: number | null;
        original_line?: number | null;
        diff_hunk?: string | null;
        body?: string | null;
        author_association?: string | null;
        user?: { login?: string | null; type?: string | null } | null;
      }>
    >(
      `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}/comments?per_page=${GITHUB_MAX_PER_PAGE}`,
    );
    return (Array.isArray(rows) ? rows : []).map((raw) => ({
      id: toNonNegCount(raw.id),
      pullRequestReviewId: toNullableCount(raw.pull_request_review_id),
      inReplyToId: toNullableCount(raw.in_reply_to_id),
      path: new TextVo(String(raw.path ?? "")),
      line: toNullableCount(raw.line),
      originalLine: toNullableCount(raw.original_line),
      diffHunk: toNullableText(raw.diff_hunk),
      body: new BodyVo(String(raw.body ?? "")),
      authorAssociation: AuthorAssociationVo.fromNullable(
        raw.author_association,
      ),
      user: ClientActorVo.fromPlain(raw.user),
    }));
  }

  async listComments(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientIssueCommentDto[]> {
    const rows = await this.http.rest<
      Array<{
        body?: string | null;
        created_at?: string;
        author_association?: string | null;
        user?: { login?: string | null; type?: string | null } | null;
        performed_via_github_app?: RawPerformedViaApp;
      }>
    >(
      `/repos/${repository.getValue()}/issues/${pullRequestNumber.getValue()}/comments?per_page=${GITHUB_MAX_PER_PAGE}`,
    );
    return (Array.isArray(rows) ? rows : []).map((raw) => ({
      ...(raw.body !== undefined
        ? { body: raw.body === null ? null : new BodyVo(String(raw.body)) }
        : {}),
      ...(raw.created_at !== undefined
        ? { createdAt: new TextVo(String(raw.created_at)) }
        : {}),
      ...(raw.author_association !== undefined
        ? {
            authorAssociation: AuthorAssociationVo.fromNullable(
              raw.author_association,
            ),
          }
        : {}),
      ...(raw.user !== undefined
        ? { user: ClientActorVo.fromPlain(raw.user) }
        : {}),
      performedViaApp: toAppIdentity(raw.performed_via_github_app),
    }));
  }

  /**
   * 自 App の識別子。`GET /app` は App JWT が必要で installation token では呼べないため、
   * 環境変数 `GH_APP_ID`（任意）/ `GH_APP_SLUG` から取得する。どちらも無ければ null。
   */
  getSelfAppIdentity(): ClientAppIdentityDto | null {
    const idRaw = (this.env?.GH_APP_ID ?? "").trim(),
      slug = (this.env?.GH_APP_SLUG ?? "").trim();
    const id = /^\d+$/.test(idRaw) ? new CountVo(Number(idRaw)) : null;
    return id || slug ? { id, slug: slug ? new TextVo(slug) : null } : null;
  }

  async createComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    body: string,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${pullRequestNumber.getValue()}/comments`,
      { method: "POST", body: JSON.stringify({ body }) },
    );
  }

  async create(
    repository: RepositorySlug,
    {
      headBranch,
      baseBranch,
      title,
      body,
      draft,
    }: ClientCreatePullRequestInputDto,
  ): Promise<ClientCreatePullRequestResultDto> {
    const slug = repository.getValue(),
      isDraft = draft?.getValue() === true;
    try {
      const pr = await this.http.rest<{
        number: number;
        html_url: string;
        draft?: boolean;
      }>(`/repos/${slug}/pulls`, {
        method: "POST",
        body: JSON.stringify({
          head: headBranch.getValue(),
          base: baseBranch.getValue(),
          title: title.getValue(),
          body: body.getValue(),
          ...(isDraft ? { draft: true } : {}),
        }),
      });
      return {
        created: new FlagVo(true),
        pullRequest: {
          pullRequestNumber: new PullRequestNumber(pr.number),
          htmlUrl: new TextVo(pr.html_url),
          ...(typeof pr.draft === "boolean"
            ? { draft: new FlagVo(pr.draft) }
            : isDraft
              ? { draft: new FlagVo(true) }
              : {}),
        },
        conflictReason: null,
      };
    } catch (err) {
      if (
        err instanceof GitHubHttpError &&
        err.status === 422 &&
        /already exists/i.test(err.message)
      ) {
        return {
          created: new FlagVo(false),
          pullRequest: null,
          conflictReason: new TextVo(err.message),
        };
      }
      throw err;
    }
  }

  async update(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    { title, body, baseBranch }: ClientUpdatePullRequestInputDto,
  ): Promise<ClientPullRequestRefDto> {
    const pr = await this.http.rest<{ number: number; html_url: string }>(
      `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          title: title.getValue(),
          body: body.getValue(),
          ...(baseBranch ? { base: baseBranch.getValue() } : {}),
        }),
      },
    );
    return {
      pullRequestNumber: new PullRequestNumber(pr.number),
      htmlUrl: new TextVo(pr.html_url),
    };
  }

  async convertToDraft(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<void> {
    const [owner, name] = repository.getValue().split("/");
    const lookup = await this.http.graphql<{
      repository?: {
        pullRequest?: { id?: string | null; isDraft?: boolean | null } | null;
      } | null;
    }>(
      "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){id isDraft}}}",
      { owner, name, number: pullRequestNumber.getValue() },
    );
    const prNode = lookup?.repository?.pullRequest;
    if (prNode?.isDraft === true) return;
    const pullRequestId = prNode?.id?.trim();
    if (!pullRequestId) {
      throw new Error(
        `Could not resolve node ID of PR #${pullRequestNumber.getValue()} in ${repository.getValue()}.`,
      );
    }
    await this.http.graphql(
      "mutation($pullRequestId:ID!){convertPullRequestToDraft(input:{pullRequestId:$pullRequestId}){pullRequest{isDraft}}}",
      { pullRequestId },
    );
  }

  async requestReviewers(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    reviewers: readonly string[],
  ): Promise<void> {
    const unique = [
      ...new Set(
        reviewers
          .map((r) => r.trim())
          .filter((r) => Boolean(r) && !r.toLowerCase().endsWith("[bot]")),
      ),
    ];
    if (unique.length === 0) return;
    await this.http
      .rest(
        `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}/requested_reviewers`,
        { method: "POST", body: JSON.stringify({ reviewers: unique }) },
      )
      .catch(() => {});
  }

  async replyToReviewComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commentId: number,
    body: string,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}/comments/${commentId}/replies`,
      { method: "POST", body: JSON.stringify({ body }) },
    );
  }

  async listChangedFiles(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientPullRequestFileDto[]> {
    const out: ClientPullRequestFileDto[] = [];
    // GitHub の上限は 3000 ファイル（30 ページ）。
    for (let page = 1; page <= 30; page++) {
      const rows = await this.http.rest<
        Array<{ filename?: string; additions?: number; deletions?: number }>
      >(
        `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}/files?per_page=${GITHUB_MAX_PER_PAGE}&page=${page}`,
      );
      for (const r of rows ?? [])
        out.push({
          filename: new TextVo(String(r.filename ?? "")),
          additions: toNonNegCount(r.additions),
          deletions: toNonNegCount(r.deletions),
        });
      if (!rows || rows.length < GITHUB_MAX_PER_PAGE) break;
    }
    return out;
  }

  private async inspectHeadCi(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    runOwnCache: Map<string, Promise<boolean>> = new Map(),
  ): Promise<"succeeded" | "pending" | "failed"> {
    const slug = repository.getValue(),
      pr = await this.http.rest<{ head?: { sha?: string } }>(
        `/repos/${slug}/pulls/${pullRequestNumber.getValue()}`,
      ),
      sha = pr?.head?.sha;
    if (!sha) return "failed";
    const runs = await this.http.rest<{
        total_count?: number;
        check_runs?: Array<{
          name?: string | null;
          status?: string;
          conclusion?: string | null;
          details_url?: string | null;
          html_url?: string | null;
          app?: RawPerformedViaApp;
        }>;
      }>(
        `/repos/${slug}/commits/${sha}/check-runs?per_page=${GITHUB_MAX_PER_PAGE}`,
      ),
      status = await this.http.rest<{
        state?: string;
        total_count?: number;
      }>(`/repos/${slug}/commits/${sha}/status`),
      allCheckRuns = runs?.check_runs ?? [];
    // ページングで取り切れない場合は成功と断定しない（安全側）。
    if ((runs?.total_count ?? allCheckRuns.length) > allCheckRuns.length)
      return "failed";
    // 実行中の自身および Toheros 自前ワークフロー（review-gate / approve-release / revise-pr 等）の check-run は判定対象から除外する。
    const rawRunId = (this.env ?? process.env).GITHUB_RUN_ID?.trim(),
      selfRunId = rawRunId && /^\d+$/.test(rawRunId) ? rawRunId : "",
      selfRunRe = selfRunId
        ? new RegExp(`/actions/runs/${selfRunId}(?:/|$|\\?)`)
        : null,
      selfApp = this.getSelfAppIdentity(),
      isOwnActionsRun = (runId: string): Promise<boolean> => {
        let cached = runOwnCache.get(runId);
        if (!cached) {
          cached = this.http
            .rest<{
              name?: string | null;
              path?: string | null;
              referenced_workflows?: ReadonlyArray<{
                readonly path?: string | null;
              }> | null;
            }>(`/repos/${slug}/actions/runs/${runId}`)
            .then((run) =>
              isToherosOwnWorkflow({
                name: run?.name,
                path: run?.path,
                referencedWorkflowPaths: (run?.referenced_workflows ?? [])
                  .map((rw) => rw?.path ?? "")
                  .filter(Boolean),
              }),
            )
            .catch(() => false);
          runOwnCache.set(runId, cached);
        }
        return cached;
      };
    const checkRuns: typeof allCheckRuns = [];
    for (const c of allCheckRuns) {
      const name = String(c.name ?? "").trim(),
        url = String(c.details_url ?? c.html_url ?? "").trim();
      if (selfRunRe?.test(url)) continue;
      if (this.matchesSelfApp(c.app, selfApp)) continue;
      if (name && isToherosOwnWorkflow({ name })) continue;
      const runMatch = /\/actions\/runs\/(\d+)(?:\/|$|\?)/.exec(url);
      if (runMatch?.[1] && (await isOwnActionsRun(runMatch[1]))) continue;
      checkRuns.push(c);
    }
    const totalSignals = checkRuns.length + (status?.total_count ?? 0);
    if (totalSignals === 0) return "failed";
    const hasFailedRun = checkRuns.some(
        (c) =>
          c.status === "completed" &&
          !["success", "neutral", "skipped"].includes(String(c.conclusion)),
      ),
      hasFailedStatus =
        (status?.total_count ?? 0) > 0 &&
        status?.state !== "success" &&
        status?.state !== "pending";
    if (hasFailedRun || hasFailedStatus) return "failed";
    const hasPendingRun = checkRuns.some((c) => c.status !== "completed"),
      hasPendingStatus =
        (status?.total_count ?? 0) > 0 && status?.state === "pending";
    return hasPendingRun || hasPendingStatus ? "pending" : "succeeded";
  }

  async isHeadCiSucceeded(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<boolean> {
    return (
      (await this.inspectHeadCi(repository, pullRequestNumber)) === "succeeded"
    );
  }

  async waitForHeadCiState(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<HeadCiStateVo> {
    const inActions =
        (this.env ?? process.env).GITHUB_ACTIONS?.trim() === "true",
      maxAttempts = Math.max(1, inActions ? this.ciPollAttempts : 1),
      runOwnCache = new Map<string, Promise<boolean>>();
    let lastState: "succeeded" | "pending" | "failed" = "failed";
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) await this.sleep(this.ciPollIntervalMs);
      lastState = await this.inspectHeadCi(
        repository,
        pullRequestNumber,
        runOwnCache,
      );
      if (lastState === "succeeded") return HeadCiStateVo.Succeeded;
      if (lastState === "failed") return HeadCiStateVo.Failed;
    }
    return HeadCiStateVo.from(lastState);
  }

  async waitForHeadCiSucceeded(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<boolean> {
    return (
      await this.waitForHeadCiState(repository, pullRequestNumber)
    ).equals(HeadCiStateVo.Succeeded);
  }

  private matchesSelfApp(
    app: RawPerformedViaApp | undefined,
    selfApp: ClientAppIdentityDto | null,
  ): boolean {
    if (!app || !selfApp) return false;
    const appId = typeof app.id === "number" ? app.id : undefined,
      selfId = selfApp.id?.getValue(),
      appSlug = app.slug?.trim().toLowerCase() ?? "",
      selfSlug = selfApp.slug?.getValue().toLowerCase() ?? "";
    return (
      (appId !== undefined && selfId !== undefined && appId === selfId) ||
      (Boolean(appSlug) && Boolean(selfSlug) && appSlug === selfSlug)
    );
  }

  async listFailedCheckRuns(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    headSha?: CommitSha | null,
  ): Promise<ClientFailedCheckRunDto[]> {
    const slug = repository.getValue();
    let sha = headSha?.isValid() ? headSha.getValue() : "";
    if (!sha) {
      const pr = await this.http.rest<{ head?: { sha?: string } }>(
        `/repos/${slug}/pulls/${pullRequestNumber.getValue()}`,
      );
      sha = pr?.head?.sha?.trim() ?? "";
    }
    if (!sha) return [];

    type RawCheckRunDetail = {
      id?: number;
      name?: string;
      status?: string;
      conclusion?: string | null;
      details_url?: string | null;
      html_url?: string | null;
      app?: RawPerformedViaApp;
      output?: {
        title?: string | null;
        summary?: string | null;
        text?: string | null;
        annotations_count?: number | null;
      } | null;
    };

    let allCheckRuns: RawCheckRunDetail[] = [];
    try {
      const res = await this.http.rest<{ check_runs?: RawCheckRunDetail[] }>(
        `/repos/${slug}/commits/${sha}/check-runs?per_page=${GITHUB_MAX_PER_PAGE}`,
      );
      allCheckRuns = Array.isArray(res?.check_runs) ? res.check_runs : [];
    } catch (err) {
      if (
        err instanceof GitHubHttpError &&
        (err.status === 403 || err.status === 404)
      ) {
        return [];
      }
      throw err;
    }

    const rawRunId = (this.env ?? process.env).GITHUB_RUN_ID?.trim(),
      selfRunId = rawRunId && /^\d+$/.test(rawRunId) ? rawRunId : "",
      selfRunRe = selfRunId
        ? new RegExp(`/actions/runs/${selfRunId}(?:/|$|\\?)`)
        : null,
      selfApp = this.getSelfAppIdentity(),
      runOwnCache = new Map<string, Promise<boolean>>(),
      isOwnActionsRun = (runId: string): Promise<boolean> => {
        let cached = runOwnCache.get(runId);
        if (!cached) {
          cached = this.http
            .rest<{
              name?: string | null;
              path?: string | null;
              referenced_workflows?: ReadonlyArray<{
                readonly path?: string | null;
              }> | null;
            }>(`/repos/${slug}/actions/runs/${runId}`)
            .then((run) =>
              isToherosOwnWorkflow({
                name: run?.name,
                path: run?.path,
                referencedWorkflowPaths: (run?.referenced_workflows ?? [])
                  .map((rw) => rw?.path ?? "")
                  .filter(Boolean),
              }),
            )
            .catch(() => false);
          runOwnCache.set(runId, cached);
        }
        return cached;
      };

    const out: ClientFailedCheckRunDto[] = [];
    for (const c of allCheckRuns) {
      if (c.status !== "completed" || !isFailedCiConclusion(c.conclusion))
        continue;
      const name = String(c.name ?? "").trim() || "check",
        url = String(c.details_url ?? c.html_url ?? "").trim();
      if (selfRunRe?.test(url)) continue;
      if (this.matchesSelfApp(c.app, selfApp)) continue;
      if (isToherosOwnWorkflow({ name })) continue;
      const runMatch = /\/actions\/runs\/(\d+)(?:\/|$|\?)/.exec(url);
      if (runMatch?.[1] && (await isOwnActionsRun(runMatch[1]))) continue;

      const parts: string[] = [];
      const outTitle = String(c.output?.title ?? "").trim(),
        outSummary = String(c.output?.summary ?? "").trim(),
        outText = String(c.output?.text ?? "").trim();
      if (outTitle) parts.push(outTitle);
      if (outSummary) parts.push(outSummary);
      if (outText) parts.push(outText);

      if (
        typeof c.id === "number" &&
        Number.isSafeInteger(c.id) &&
        (c.output?.annotations_count ?? 0) > 0
      ) {
        const anns = await this.http
          .rest<
            Array<{
              annotation_level?: string | null;
              path?: string | null;
              start_line?: number | null;
              title?: string | null;
              message?: string | null;
              raw_details?: string | null;
            }>
          >(`/repos/${slug}/check-runs/${c.id}/annotations?per_page=30`)
          .catch(() => []);
        for (const a of Array.isArray(anns) ? anns : []) {
          const level = String(a?.annotation_level ?? "")
            .trim()
            .toLowerCase();
          if (level && level !== "failure") continue;
          const loc = a?.path
              ? a.start_line
                ? `${a.path}:${a.start_line}`
                : a.path
              : "",
            msg = [a?.title, a?.message, a?.raw_details]
              .map((s) => String(s ?? "").trim())
              .filter(Boolean)
              .join(": ");
          if (msg) parts.push(loc ? `${loc} - ${msg}` : msg);
        }
      }

      const jobMatch = /\/actions\/runs\/\d+\/job\/(\d+)(?:\/|$|\?)/.exec(url);
      if (jobMatch?.[1]) {
        const jobId = jobMatch[1];
        const jobMeta = await this.http
          .rest<{
            steps?: ReadonlyArray<{
              readonly name?: string | null;
              readonly conclusion?: string | null;
            }> | null;
          }>(`/repos/${slug}/actions/jobs/${jobId}`)
          .catch(() => null);
        const failedSteps = (jobMeta?.steps ?? [])
          .filter((s) => isFailedCiConclusion(s?.conclusion))
          .map((s) => String(s?.name ?? "").trim())
          .filter(Boolean);
        if (failedSteps.length > 0) {
          parts.push(`Failed step(s): ${failedSteps.join(", ")}`);
        }
        if (typeof this.http.restText === "function") {
          const rawLog = await this.http
            .restText(`/repos/${slug}/actions/jobs/${jobId}/logs`)
            .catch(() => "");
          const trimmedLog = stripCiPostJobNoise(rawLog).trim();
          if (trimmedLog) {
            const rawTail =
              trimmedLog.length > 16_000
                ? trimmedLog.slice(-16_000)
                : trimmedLog;
            parts.push(rawTail);
          }
        }
      }

      const combined =
        parts.join("\n\n").trim() || `${name} (${String(c.conclusion ?? "")})`;
      const sanitized = sanitizeCiFailureText(
        combined,
        CI_FAILURE_PER_RUN_MAX_CHARS,
      );
      out.push({
        name: new TextVo(name),
        conclusion: new TextVo(String(c.conclusion ?? "failure")),
        detailsUrl: url ? new TextVo(url) : null,
        summary: new TextVo(sanitized.text),
      });
    }
    return out;
  }

  async countUnresolvedReviewThreads(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<number> {
    const [owner, name] = repository.getValue().split("/");
    let cursor: string | null = null,
      count = 0;
    for (let i = 0; i < 20; i++) {
      const res: {
        repository?: {
          pullRequest?: {
            reviewThreads?: {
              nodes?: Array<{ isResolved?: boolean; isOutdated?: boolean }>;
              pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
            };
          };
        };
      } = await this.http.graphql(
        `query($owner:String!,$name:String!,$number:Int!,$cursor:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$cursor){nodes{isResolved isOutdated}pageInfo{hasNextPage endCursor}}}}}`,
        { owner, name, number: pullRequestNumber.getValue(), cursor },
      );
      const threads = res?.repository?.pullRequest?.reviewThreads;
      for (const n of threads?.nodes ?? [])
        if (n.isResolved !== true && n.isOutdated !== true) count += 1;
      if (!threads?.pageInfo?.hasNextPage) return count;
      cursor = threads.pageInfo.endCursor ?? null;
    }
    // 取り切れない場合は未解決ありとして扱う（安全側）。
    return count + 1;
  }

  async getCollaboratorPermission(
    repository: RepositorySlug,
    login: string,
  ): Promise<CollaboratorPermissionVo> {
    try {
      const r = await this.http.rest<{ permission?: string }>(
        `/repos/${repository.getValue()}/collaborators/${encodeURIComponent(login)}/permission`,
      );
      return CollaboratorPermissionVo.from(r?.permission ?? "none");
    } catch {
      return CollaboratorPermissionVo.None;
    }
  }

  async squashMerge(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commitTitle?: string,
    expectedHeadSha?: CommitSha,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}/merge`,
      {
        method: "PUT",
        body: JSON.stringify({
          merge_method: "squash",
          ...(commitTitle ? { commit_title: commitTitle } : {}),
          ...(expectedHeadSha ? { sha: expectedHeadSha.getValue() } : {}),
        }),
      },
    );
  }
}
