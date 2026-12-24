import { toLabelNameList } from "../../../core/entities/utility/index.ts";
import type {
  BranchName,
  LabelName,
  RepositorySlug,
  TagBranchPatternVo,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";

export type TagBaseBranchResolution = {
  readonly baseBranch: BranchName;
  readonly bump: VersionBumpVo;
};

/**
 * 単体 Issue / 親統合 PR の base となる feature/tag-<x.y.z> を決定する（未作成なら defaultBranch から作成）。
 * VersionLogic 未バインドのコンテナでは defaultBranch へフォールバックする（従来挙動）。
 */
export async function resolveTagBaseBranch(deps: {
  readonly versionLogic?: IVersionLogic;
  readonly prPresenter: IPullRequestPresenter;
  readonly repository: RepositorySlug;
  readonly labels: readonly (LabelName | string)[];
  readonly defaultBranch: BranchName;
  readonly tagPattern?: TagBranchPatternVo;
}): Promise<TagBaseBranchResolution | null> {
  const { versionLogic: v, prPresenter: p, repository } = deps;
  if (!v) return null;
  const bump = v.resolveVersionBumpFromLabels(toLabelNameList(deps.labels)),
    tags = await p.listTags(repository),
    probe = v.resolveTagBranch({
      tags,
      bump,
      pattern: deps.tagPattern,
      targetBranchExists: true,
    }),
    exists = await p.remoteBranchExists(repository, probe.branch);
  if (!exists)
    await p.createRemoteBranchFromBase(
      repository,
      probe.branch,
      deps.defaultBranch,
    );
  return { baseBranch: probe.branch, bump };
}
