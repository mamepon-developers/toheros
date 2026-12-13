import type {
  RevisePrContextDto,
  RevisePrLatestStateDto,
} from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  PullRequestNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import type { RevisePrReloadableContext } from "../../handler/interfaces/IRevisePrHandler.ts";
import type { IStageContextLoader } from "./IStageContextLoader.ts";

/** revise-pr ステージのコンテキスト読込と、apply 直前の最新状態リローダ生成を担う契約。 */
export interface IRevisePrContextLoader
  extends IStageContextLoader<RevisePrContextDto & RevisePrReloadableContext> {
  /** apply が書き込み直前に PR / 紐付き Issue の最新状態を取得する関数を作る。 */
  createReloader(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
    linkedIssueNumber: IssueNumber | null | undefined,
  ): () => Promise<RevisePrLatestStateDto>;
}
