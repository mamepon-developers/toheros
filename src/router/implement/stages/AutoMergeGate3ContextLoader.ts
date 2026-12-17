import { inject, injectable } from "inversify";
import { CONFIG_PATH_CANDIDATES } from "../../../../core/entities/constants/index.ts";
import {
  EventActionVo,
  HeadCiStateVo,
  ItemStateVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { AutoMergeGate3ContextDto } from "../../../handler/interfaces/IAutoMergeGate3Handler.ts";
import type { IBranchLogic } from "../../../logic/interfaces/IBranchLogic.ts";
import type { IPrMergeLogic } from "../../../logic/interfaces/IPrMergeLogic.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IPrBundleLoader } from "../../interfaces/shared/IPrBundleLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";

/** AutoMergeGate3 ステージのコンテキストを組み立てる。 */
@injectable()
export class AutoMergeGate3ContextLoader
  implements IStageContextLoader<AutoMergeGate3ContextDto>
{
  constructor(
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.PrBundleLoader)
    private readonly prBundleLoader: IPrBundleLoader,
    @inject(DI_TYPES.ParentProjectContextLoader)
    private readonly parentLoader: IParentProjectContextLoader,
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
  ) {}
  async load(): Promise<AutoMergeGate3ContextDto> {
    const repo = this.configSource.repo(),
      ev = this.configSource.readEventPayload(),
      config = await this.configSource.loadPrStageConfig(repo, ev),
      [b, defaultBranch] = await Promise.all([
        this.prBundleLoader.resolvePrBundle(repo, ev, config.issueKeyPrefix, {
          requireMergeable: true,
          forceLivePr: true,
          includeLinkedComments: false,
        }),
        this.configSource.resolveDefaultBranch(repo, ev),
      ]),
      prNum = b.pr.pullRequestNumber,
      isOpen = b.prState.equals(ItemStateVo.Open),
      resolveCi = async (): Promise<{
        readonly ciSucceeded: boolean;
        readonly ciPending: boolean;
      }> => {
        if (!isOpen) return { ciSucceeded: false, ciPending: false };
        if (this.prApi.waitForHeadCiState) {
          const state = await this.prApi.waitForHeadCiState(repo, prNum);
          return {
            ciSucceeded: state.equals(HeadCiStateVo.Succeeded),
            ciPending: state.equals(HeadCiStateVo.Pending),
          };
        }
        const raw: unknown = this.prApi.waitForHeadCiSucceeded
          ? await this.prApi.waitForHeadCiSucceeded(repo, prNum)
          : await this.prApi.isHeadCiSucceeded(repo, prNum);
        return {
          ciSucceeded:
            typeof raw === "object" && raw !== null && "getValue" in raw
              ? Boolean((raw as { getValue(): unknown }).getValue())
              : Boolean(raw),
          ciPending: false,
        };
      },
      [files, ci, unresolvedReviewComments] = isOpen
        ? await Promise.all([
            this.prApi.listChangedFiles(repo, prNum),
            resolveCi(),
            this.prApi.countUnresolvedReviewThreads(repo, prNum),
          ])
        : [[], { ciSucceeded: false, ciPending: false }, 0],
      // 設定ファイル自体は protectedGlobs の内容に関わらず常に保護対象とする。
      protectedChanged = this.prMergeLogic.findProtectedPathChanges(
        files.map((f) => f.filename.getValue()).join("\n"),
        [...config.guardrails.protectedGlobs, ...CONFIG_PATH_CANDIDATES],
      );
    return {
      pullRequest: b.pr,
      prState: b.prState,
      linkedIssue: b.linkedIssue,
      config,
      defaultBranch,
      mergeable: b.mergeable,
      mergeableState: b.mergeableState,
      commitAuthor: this.configSource.commitAuthor(),
      runUrl: this.configSource.runUrl(repo),
      changedFiles: files.length,
      changedLines: files.reduce(
        (s, f) => s + f.additions.getValue() + f.deletions.getValue(),
        0,
      ),
      changedFileStats: files,
      protectedPathChanged: protectedChanged.length > 0,
      ciSucceeded: ci.ciSucceeded,
      ciPending: ci.ciPending,
      isCiCompletionTrigger: Boolean(
        ev?.workflowRun && ev.action?.equals(EventActionVo.Completed),
      ),
      unresolvedReviewComments,
      isParentProjectPr: this.branchLogic.isProjectIntegrationBranch(
        config.branches.projectBase.getValue(),
        b.pr.headBranch.getValue(),
      ),
      isProjectChildPr: this.branchLogic.isProjectIntegrationBranch(
        config.branches.projectBase.getValue(),
        b.pr.baseBranch.getValue(),
      ),
      loadParentAdvanceContext: () =>
        b.linkedIssue
          ? this.parentLoader.buildParentAdvanceContext(
              repo,
              config,
              b.linkedIssue.issueNumber,
              defaultBranch,
              ev,
            )
          : Promise.resolve(null),
      loadCrossRepoParentTarget: () =>
        b.linkedIssue
          ? (this.parentLoader.resolveCrossRepoParentTarget?.(
              repo,
              b.linkedIssue.issueNumber,
            ) ?? Promise.resolve(null))
          : Promise.resolve(null),
    };
  }
}
