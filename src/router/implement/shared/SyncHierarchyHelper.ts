import type {
  CrossRepoParentTargetDto,
  IssueContextDto,
} from "../../../../core/entities/dto/index.ts";
import {
  IssueNumber,
  RepositorySlug,
} from "../../../../core/entities/vo/index.ts";

const SYNC_PARENT_MARKER_RE =
  /<!--\s*ai-sync-parent:\s*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)\s*-->/i;
const SYNC_CHILD_MARKER_RE =
  /<!--\s*ai-sync-child:\s*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)\s*-->/gi;

/** 子 Issue 本文の `<!-- ai-sync-parent: owner/repo#N -->` から別リポジトリの親ターゲットを抽出する。 */
export function parseSyncParentMarkerTarget(
  body: string,
  selfRepository: RepositorySlug,
): CrossRepoParentTargetDto | null {
  const m = SYNC_PARENT_MARKER_RE.exec(body);
  if (!m) return null;
  const parentRepository = new RepositorySlug((m[1] ?? "").trim()),
    parentIssueNumber = new IssueNumber(Number(m[2] ?? 0));
  if (!parentRepository.isValid() || !parentIssueNumber.isValid()) return null;
  if (
    parentRepository.getValue().toLowerCase() ===
    selfRepository.getValue().toLowerCase()
  )
    return null;
  return { parentRepository, parentIssueNumber };
}

/** GraphQL 親または子 Issue 本文マーカーから Cross-Repo 親ターゲットを解決する。 */
export async function resolveCrossRepoParentOrMarker(input: {
  readonly repo: RepositorySlug;
  readonly childNum: IssueNumber;
  readonly parent: IssueContextDto | null;
  readonly fetchIssue: (
    repo: RepositorySlug,
    num: IssueNumber,
  ) => Promise<{ readonly dto: IssueContextDto }>;
}): Promise<CrossRepoParentTargetDto | null> {
  if (input.parent) {
    return input.parent.repository.equals(input.repo)
      ? null
      : {
          parentRepository: input.parent.repository,
          parentIssueNumber: input.parent.issueNumber,
        };
  }
  const child = await input
    .fetchIssue(input.repo, input.childNum)
    .catch(() => null);
  return child
    ? parseSyncParentMarkerTarget(child.dto.body?.getValue() ?? "", input.repo)
    : null;
}

/** 親 Issue 本文の `<!-- ai-sync-child: owner/repo#N -->` で参照される子 Issue のうち GraphQL `subIssues` に未包含のものを補完取得する。 */
export async function hydrateSyncedSubIssues(input: {
  readonly parentBody: string;
  readonly existingSubIssues: readonly IssueContextDto[];
  readonly fetchIssue: (
    repo: RepositorySlug,
    num: IssueNumber,
  ) => Promise<{ readonly dto: IssueContextDto }>;
}): Promise<IssueContextDto[]> {
  const seen = new Set<string>(
      input.existingSubIssues.map(
        (s) =>
          `${s.repository.getValue().toLowerCase()}#${s.issueNumber.getValue()}`,
      ),
    ),
    out: IssueContextDto[] = [...input.existingSubIssues];
  for (const m of input.parentBody.matchAll(SYNC_CHILD_MARKER_RE)) {
    const childRepo = new RepositorySlug((m[1] ?? "").trim()),
      childNum = new IssueNumber(Number(m[2] ?? 0));
    if (!childRepo.isValid() || !childNum.isValid()) continue;
    const key = `${childRepo.getValue().toLowerCase()}#${childNum.getValue()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const fetched = await input
      .fetchIssue(childRepo, childNum)
      .catch(() => null);
    if (fetched) out.push(fetched.dto);
  }
  return out;
}
