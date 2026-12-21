import {
  LABEL_STATUS_PROJECTGROUP,
  LABEL_STATUS_TASKGROUP,
  LABEL_STATUS_WAIT,
  RELEASE_ISSUES_QUERY_LIMIT,
} from "../../../../core/entities/constants/index.ts";
import type {
  IssueContextDto,
  StaleWaitMergedIssueDto,
} from "../../../../core/entities/dto/index.ts";
import { extractLinkedPullRequestNumbersFromIssueBody } from "../../../../core/entities/utility/index.ts";
import {
  type BranchName,
  CountVo,
  FlagVo,
  type IssueNumber,
  IssueStateFilterVo,
  LabelName,
  PullRequestNumber,
  type RepositorySlug,
  type TagBranchPatternVo,
  TrackerScopeVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../../client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";

/** 指定 Issue 本文に記載された関連 PR のいずれかがマージ済みか判定する。 */
export async function hasMergedLinkedPullRequest(
  repo: RepositorySlug,
  body: string,
  prApi?: IClientPullRequestApi,
): Promise<boolean> {
  if (!prApi?.get) return false;
  for (const prNum of extractLinkedPullRequestNumbersFromIssueBody(body)) {
    const pr = await prApi
      .get(repo, new PullRequestNumber(prNum))
      .catch(() => null);
    if (pr?.merged?.getValue()) return true;
  }
  return false;
}

/**
 * `feature/tag-*` / デフォルトブランチへマージ済みの関連 PR を持つ Open Issue（親 TaskGroup / ProjectGroup および Wait 回収）を抽出する。
 * まだ未マージの親統合ブランチ（`feature/base-issue-*` 等）宛ての子 PR は除外する。
 */
export async function collectMergedLinkedReleaseIssueNumbers(params: {
  readonly repo: RepositorySlug;
  readonly issueApi: IClientIssueApi;
  readonly prApi?: IClientPullRequestApi;
  readonly defaultBranch: BranchName | null;
  readonly tagPattern?: TagBranchPatternVo;
  readonly alreadySelected: ReadonlySet<number>;
}): Promise<readonly IssueNumber[]> {
  const { repo, issueApi, prApi, defaultBranch, tagPattern, alreadySelected } =
    params;
  if (!prApi?.get) return [];
  const tracker = TrackerScopeVo.fromRepository(repo),
    query = (label: string) =>
      issueApi
        .listByLabels(tracker, {
          state: IssueStateFilterVo.Open,
          labels: [new LabelName(label)],
          limit: new CountVo(RELEASE_ISSUES_QUERY_LIMIT),
        })
        .catch(() => []);
  const [taskGroups, projectGroups, waits] = await Promise.all([
    query(LABEL_STATUS_TASKGROUP),
    query(LABEL_STATUS_PROJECTGROUP),
    query(LABEL_STATUS_WAIT),
  ]);
  const seen = new Set(alreadySelected),
    matched: IssueNumber[] = [];
  for (const cand of [...taskGroups, ...projectGroups, ...waits]) {
    if (seen.has(cand.issueNumber.getValue())) continue;
    const prNums = extractLinkedPullRequestNumbersFromIssueBody(
      cand.body?.getValue() ?? "",
    );
    for (const prNum of prNums) {
      const pr = await prApi
        .get(repo, new PullRequestNumber(prNum))
        .catch(() => null);
      if (!pr?.merged?.getValue()) continue;
      const isTagBase =
        tagPattern?.extractVersion(pr.baseBranch.getValue()) !== null &&
        tagPattern !== undefined;
      const baseStillOpen =
        defaultBranch &&
        !pr.baseBranch.equals(defaultBranch) &&
        !isTagBase &&
        prApi.branchExists
          ? await prApi.branchExists(repo, pr.baseBranch).catch(() => false)
          : false;
      if (!baseStillOpen) {
        seen.add(cand.issueNumber.getValue());
        matched.push(cand.issueNumber);
        break;
      }
    }
  }
  return matched;
}

/** 関連 PR がマージ済みなのに `status:wait` のまま残っている Open Issue 一覧を取得する。 */
export async function fetchStaleWaitMergedIssues(params: {
  readonly repo: RepositorySlug;
  readonly issueApi?: IClientIssueApi;
  readonly prApi?: IClientPullRequestApi;
  readonly issueResolver: IIssueContextResolver;
  readonly parentLoader: IParentProjectContextLoader;
}): Promise<readonly StaleWaitMergedIssueDto[]> {
  const { repo, issueApi, prApi, issueResolver, parentLoader } = params;
  if (!issueApi?.listByLabels || !prApi?.get) return [];
  const waitIssues = await issueApi
    .listByLabels(TrackerScopeVo.fromRepository(repo), {
      state: IssueStateFilterVo.Open,
      labels: [new LabelName(LABEL_STATUS_WAIT)],
      limit: new CountVo(RELEASE_ISSUES_QUERY_LIMIT),
    })
    .catch(() => []);
  const results: StaleWaitMergedIssueDto[] = [];
  for (const w of waitIssues) {
    const bodyStr = w.body?.getValue() ?? "";
    if (!(await hasMergedLinkedPullRequest(repo, bodyStr, prApi))) continue;
    let wHasParent = Boolean(w.hasParent?.getValue()),
      wSubCount = w.subIssueCount?.getValue() ?? 0,
      wDiffRepo = false;
    if (wHasParent || wSubCount === 0) {
      try {
        const h = await parentLoader.fetchHierarchy(repo, w.issueNumber);
        if (h.parent) {
          wHasParent = true;
          wDiffRepo = !h.parent.repository.equals(repo);
        }
        if (h.subIssues.length > wSubCount) wSubCount = h.subIssues.length;
      } catch {
        /* ignore */
      }
    }
    const issueDto: IssueContextDto = {
      ...issueResolver.toIssueDto(repo, {
        number: w.issueNumber.getValue(),
        title: w.title?.getValue(),
        body: bodyStr,
        state: w.state,
        labels: w.labels,
      }),
      parentInDifferentRepository: new FlagVo(wDiffRepo),
    };
    results.push({
      issue: issueDto,
      hasParent: new FlagVo(wHasParent),
      subIssueCount: new CountVo(wSubCount),
    });
  }
  return results;
}
