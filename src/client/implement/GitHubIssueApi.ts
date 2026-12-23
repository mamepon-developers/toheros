import { inject, injectable } from "inversify";
import {
  GITHUB_MAX_PER_PAGE,
  PROJECT_V2_ISSUE_LABELS_LIMIT,
  SUB_ISSUES_QUERY_LIMIT,
} from "../../../core/entities/constants/index.ts";
import type {
  ClientCreatedIssueDto,
  ClientCreateIssueInputDto,
  ClientIssueCommentDto,
  ClientIssueDto,
  ClientIssueEventDto,
  ClientIssueHierarchyDto,
  ClientLinkSubIssueInputDto,
  ClientListIssuesOptionsDto,
} from "../../../core/entities/dto/index.ts";
import { AppError, ErrorCode } from "../../../core/entities/errors/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
} from "../../../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  ClientActorVo,
  CollaboratorPermissionVo,
  CountVo,
  FlagVo,
  IssueEventTypeVo,
  IssueNumber,
  IssueStateFilterVo,
  ItemStateVo,
  LabelName,
  RepositorySlug,
  TextVo,
  type TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientIssueApi } from "../interfaces/IClientIssueApi.ts";

type RawGitHubIssue = {
  number?: number;
  node_id?: string;
  title?: string;
  body?: string | null;
  state?: string;
  pull_request?: unknown;
  parent_issue_url?: string | null;
  sub_issues_summary?: { total?: number };
  author_association?: string | null;
  user?: { login?: string | null; type?: string | null } | null;
  labels?: ReadonlyArray<{ readonly name?: string } | string>;
};

type RawGitHubIssueEvent = {
  id?: number;
  event?: string;
  created_at?: string;
  label?: { readonly name?: string } | null;
};

type RawGitHubIssueComment = {
  body?: string | null;
  created_at?: string;
  author_association?: string | null;
  user?: { login?: string | null; type?: string | null } | null;
};

type GqlIssueNode = {
  id?: string;
  number?: number;
  title?: string;
  body?: string | null;
  state?: string;
  labels?: { nodes?: Array<{ name?: string } | null> };
  repository?: { nameWithOwner?: string | null } | null;
};

const toNonNegInt = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined;

/** 応答のリポジトリ名を RepositorySlug 化する。欠落・不正時は fallback を返す。 */
const toRepositorySlug = (
  nameWithOwner: string | null | undefined,
  fallback: RepositorySlug,
): RepositorySlug => {
  if (!nameWithOwner) return fallback;
  try {
    return new RepositorySlug(nameWithOwner);
  } catch {
    return fallback;
  }
};

const toClientIssueDto = (
  issue: RawGitHubIssue,
  fallbackNumber?: number,
): ClientIssueDto => {
  const subTotal = toNonNegInt(issue.sub_issues_summary?.total);
  return {
    issueNumber: new IssueNumber(issue.number ?? fallbackNumber ?? 1),
    nodeId: new TextVo(issue.node_id ?? ""),
    state: ItemStateVo.from(issue.state),
    title: new TextVo(issue.title ?? ""),
    body: new BodyVo(issue.body ?? ""),
    labels: (issue.labels ?? [])
      .map((l) => (typeof l === "string" ? l : (l?.name ?? "")))
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => new LabelName(name)),
    isPullRequest: new FlagVo(Boolean(issue.pull_request)),
    ...(issue.parent_issue_url !== undefined
      ? { hasParent: new FlagVo(Boolean(issue.parent_issue_url)) }
      : {}),
    ...(subTotal !== undefined ? { subIssueCount: new CountVo(subTotal) } : {}),
    ...(issue.author_association !== undefined
      ? {
          authorAssociation: AuthorAssociationVo.fromNullable(
            issue.author_association,
          ),
        }
      : {}),
    ...(issue.user !== undefined
      ? { user: ClientActorVo.fromPlain(issue.user) }
      : {}),
  };
};

const toClientIssueEventDto = (
  raw: RawGitHubIssueEvent,
): ClientIssueEventDto => ({
  id: new CountVo(toNonNegInt(raw.id) ?? 0),
  event: IssueEventTypeVo.from(raw.event),
  ...(raw.created_at !== undefined
    ? { createdAt: new TextVo(String(raw.created_at)) }
    : {}),
  ...(raw.label !== undefined
    ? {
        label: raw.label?.name?.trim()
          ? new LabelName(raw.label.name.trim())
          : null,
      }
    : {}),
});

export const toClientIssueCommentDto = (
  raw: RawGitHubIssueComment,
): ClientIssueCommentDto => ({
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
});

/** スコープを RepositorySlug へ解決する。Jira スコープは AppError。 */
const resolveRepository = (scope: TrackerScopeVo): RepositorySlug =>
  scope.toRepositorySlug();

const RATE_LIMIT_MESSAGE_RE = /rate limit|abuse detection/i;

/**
 * 401 / 403 / 404 をトラッカー非依存の `AppError` へ変換する。レート制限の 403 と
 * それ以外の失敗は元のエラーを返す。応答本文はメッセージに含めない。
 */
const toIssueApiError = (
  e: unknown,
  operation: string,
  repository: RepositorySlug,
): unknown => {
  if (!(e instanceof GitHubHttpError)) return e;
  const unauthorized =
    e.status === 401 ||
    (e.status === 403 && !RATE_LIMIT_MESSAGE_RE.test(e.message));
  if (!unauthorized && e.status !== 404) return e;
  return new AppError(
    unauthorized ? ErrorCode.Unauthorized : ErrorCode.NotFound,
    `GitHub Issue ${operation} failed (${e.status}): ${repository.getValue()}`,
    { cause: e },
  );
};

@injectable()
export class GitHubIssueApi implements IClientIssueApi {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
  ) {}

  async getIssue(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueDto> {
    const repository = resolveRepository(scope);
    const issue = await this.http.rest<RawGitHubIssue>(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}`,
    );
    return toClientIssueDto(issue, issueNumber.getValue());
  }

  async getHierarchy(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueHierarchyDto> {
    const repository = resolveRepository(scope);
    const [o, n] = repository.getValue().split("/"),
      f = `id number title body state repository { nameWithOwner } labels(first: ${PROJECT_V2_ISSUE_LABELS_LIMIT}) { nodes { name } }`;
    const gql = await this.http
      .graphql<{
        repository?: {
          issue?: GqlIssueNode & {
            parent?:
              | (GqlIssueNode & {
                  subIssues?: { nodes?: Array<GqlIssueNode | null> };
                })
              | null;
            subIssues?: { nodes?: Array<GqlIssueNode | null> };
          };
        };
      }>(
        `query($o: String!, $n: String!, $num: Int!) { repository(owner: $o, name: $n) { issue(number: $num) { parent { ${f} subIssues(first: ${SUB_ISSUES_QUERY_LIMIT}) { nodes { ${f} } } } subIssues(first: ${SUB_ISSUES_QUERY_LIMIT}) { nodes { ${f} } } } } }`,
        { o, n, num: issueNumber.getValue() },
        { "GraphQL-Features": "sub_issues" },
      )
      .catch(() => null);
    const mapNode = (x?: GqlIssueNode | null): ClientIssueDto | null =>
      x?.number
        ? {
            issueNumber: new IssueNumber(x.number),
            nodeId: new TextVo(x.id ?? ""),
            state: ItemStateVo.from(x.state),
            title: new TextVo(x.title ?? ""),
            body: new BodyVo(x.body ?? ""),
            labels: (x.labels?.nodes ?? [])
              .map((l) => (l?.name ?? "").trim())
              .filter(Boolean)
              .map((name) => new LabelName(name)),
            repository: toRepositorySlug(
              x.repository?.nameWithOwner,
              repository,
            ),
          }
        : null;
    return {
      parent: mapNode(gql?.repository?.issue?.parent),
      subIssues: (gql?.repository?.issue?.subIssues?.nodes ?? [])
        .map(mapNode)
        .filter((x): x is ClientIssueDto => Boolean(x)),
      parentSubIssues: (gql?.repository?.issue?.parent?.subIssues?.nodes ?? [])
        .map(mapNode)
        .filter((x): x is ClientIssueDto => Boolean(x)),
    };
  }

  async listEvents(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueEventDto[]> {
    const repository = resolveRepository(scope);
    const rows = await this.http.rest<RawGitHubIssueEvent[]>(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}/events?per_page=${GITHUB_MAX_PER_PAGE}`,
    );
    return (Array.isArray(rows) ? rows : []).map(toClientIssueEventDto);
  }

  async listComments(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueCommentDto[]> {
    const repository = resolveRepository(scope);
    const rows = await this.http.rest<RawGitHubIssueComment[]>(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}/comments?per_page=${GITHUB_MAX_PER_PAGE}`,
    );
    return (Array.isArray(rows) ? rows : []).map(toClientIssueCommentDto);
  }

  async listByLabels(
    scope: TrackerScopeVo,
    {
      state = IssueStateFilterVo.Open,
      labels = [],
      limit,
      allPages,
    }: ClientListIssuesOptionsDto = {},
  ): Promise<ClientIssueDto[]> {
    const repository = resolveRepository(scope);
    const names = labels.map((l) => l.getValue().trim()).filter(Boolean),
      parts = [`state=${encodeURIComponent(state.getValue())}`];
    if (names.length > 0)
      parts.push(`labels=${encodeURIComponent(names.join(","))}`);
    const fetchAll = allPages?.getValue() === true,
      perPage = fetchAll ? GITHUB_MAX_PER_PAGE : limit?.getValue();
    if (perPage) parts.push(`per_page=${perPage}`);
    const path = `/repos/${repository.getValue()}/issues?${parts.join("&")}`,
      rows: RawGitHubIssue[] = [];
    try {
      for (let page = 1; ; page++) {
        const res = await this.http.rest<RawGitHubIssue[]>(
          fetchAll ? `${path}&page=${page}` : path,
        );
        const batch = Array.isArray(res) ? res : [];
        rows.push(...batch);
        // 残ページの有無は PR を除外する前の件数で判定する。
        if (!fetchAll || batch.length < GITHUB_MAX_PER_PAGE) break;
      }
    } catch (e) {
      throw toIssueApiError(e, "list", repository);
    }
    return rows.filter((i) => !i.pull_request).map((i) => toClientIssueDto(i));
  }

  async createComment(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void> {
    const repository = resolveRepository(scope);
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}/comments`,
      { method: "POST", body: JSON.stringify({ body }) },
    );
  }

  async updateBody(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void> {
    const repository = resolveRepository(scope);
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}`,
      { method: "PATCH", body: JSON.stringify({ body }) },
    );
  }

  async close(scope: TrackerScopeVo, issueNumber: IssueNumber): Promise<void> {
    const repository = resolveRepository(scope);
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}`,
      { method: "PATCH", body: JSON.stringify({ state: "closed" }) },
    );
  }

  async create(
    scope: TrackerScopeVo,
    { title, body, labels = [] }: ClientCreateIssueInputDto,
  ): Promise<ClientCreatedIssueDto> {
    const repository = resolveRepository(scope);
    const names = labels.map((l) => l.getValue().trim()).filter(Boolean);
    const created = await this.http
      .rest<{
        id: number;
        node_id: string;
        number: number;
        html_url: string;
      }>(`/repos/${repository.getValue()}/issues`, {
        method: "POST",
        body: JSON.stringify({
          title: title.getValue(),
          body: body?.getValue() ?? "",
          labels: names,
        }),
      })
      .catch((e: unknown) => {
        throw toIssueApiError(e, "create", repository);
      });
    return {
      id: new CountVo(created.id),
      nodeId: new TextVo(created.node_id),
      issueNumber: new IssueNumber(created.number),
      htmlUrl: new TextVo(created.html_url),
    };
  }

  async linkSubIssue(
    scope: TrackerScopeVo,
    {
      parentIssueNumber,
      parentNodeId,
      childIssueNumber,
      childNodeId,
      childDatabaseId,
      childRepository,
    }: ClientLinkSubIssueInputDto,
  ): Promise<void> {
    const repository = resolveRepository(scope);
    const slug = repository.getValue(),
      pNode =
        parentNodeId?.getValue() ||
        (
          await this.http.rest<{ node_id: string }>(
            `/repos/${slug}/issues/${parentIssueNumber.getValue()}`,
          )
        ).node_id;
    let cNode = childNodeId?.getValue(),
      cDb = childDatabaseId?.getValue();
    if (!cNode || typeof cDb !== "number") {
      const c = await this.http.rest<{ id: number; node_id: string }>(
        `/repos/${childRepository?.getValue() ?? slug}/issues/${childIssueNumber.getValue()}`,
      );
      cNode = cNode || c.node_id;
      cDb = cDb ?? c.id;
    }
    try {
      await this.http.graphql(
        `mutation($parentId: ID!, $childId: ID!) { addSubIssue(input: { issueId: $parentId, subIssueId: $childId }) { issue { id } } }`,
        { parentId: pNode, childId: cNode },
        { "GraphQL-Features": "sub_issues" },
      );
    } catch {
      await this.http.rest(
        `/repos/${slug}/issues/${parentIssueNumber.getValue()}/sub_issues`,
        { method: "POST", body: JSON.stringify({ sub_issue_id: cDb }) },
      );
    }
  }

  async getCollaboratorPermission(
    scope: TrackerScopeVo,
    login: string,
  ): Promise<CollaboratorPermissionVo> {
    const repository = resolveRepository(scope);
    try {
      const r = await this.http.rest<{ permission?: string }>(
        `/repos/${repository.getValue()}/collaborators/${encodeURIComponent(login)}/permission`,
      );
      return CollaboratorPermissionVo.from(r?.permission ?? "none");
    } catch {
      return CollaboratorPermissionVo.None;
    }
  }
}
