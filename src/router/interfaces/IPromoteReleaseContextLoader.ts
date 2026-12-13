import type { PromoteReleaseLatestStateDto } from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  PullRequestNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import type {
  PromoteReleaseContextDto,
  PromoteReleaseReloadableContext,
} from "../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { IStageContextLoader } from "./IStageContextLoader.ts";

/** promote-release ステージのコンテキスト読込と、apply 直前の最新状態リローダ生成を担う契約。 */
export interface IPromoteReleaseContextLoader
  extends IStageContextLoader<
    PromoteReleaseContextDto & PromoteReleaseReloadableContext
  > {
  /** apply が書き込み直前に PR・承認 commitId・紐付き Issue の最新状態を取得する関数を作る。 */
  createReloader(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
    linkedIssueNumber: IssueNumber | null | undefined,
  ): () => Promise<PromoteReleaseLatestStateDto>;
}
