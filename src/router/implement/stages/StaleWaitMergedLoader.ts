import {
  LABEL_STATUS_WAIT,
  RELEASE_ISSUES_QUERY_LIMIT,
} from "../../../../core/entities/constants/index.ts";
import type {
  IssueContextDto,
  StaleWaitMergedIssueDto,
} from "../../../../core/entities/dto/index.ts";
import { extractLinkedPullRequestNumbersFromIssueBody } from "../../../../core/entities/utility/index.ts";
import {
  CountVo,
  FlagVo,
  IssueStateFilterVo,
  LabelName,
  PullRequestNumber,
  type RepositorySlug,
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
