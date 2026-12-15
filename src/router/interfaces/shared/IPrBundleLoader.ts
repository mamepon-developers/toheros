import type {
  ClientEventPayloadDto,
  ClientIssueCommentDto,
  ClientItemStateDto,
  IssueContextDto,
  PullRequestContextDto,
} from "../../../../core/entities/dto/index.ts";
import type {
  RepositorySlug,
  TextVo,
} from "../../../../core/entities/vo/index.ts";

/** PR 解決結果（PR コンテキスト・状態・紐付き Issue・信頼済みコメント）。 */
export interface PrBundle {
  readonly pr: PullRequestContextDto;
  readonly prState: ClientItemStateDto;
  readonly mergeable: boolean | null;
  readonly mergeableState: string | null;
  readonly prMerged: boolean | null;
  readonly linkedIssue: IssueContextDto | null;
  readonly linkedIssueComments: ClientIssueCommentDto[];
}

export interface PrBundleOptions {
  /** true の場合、イベントに mergeable / merged が無ければ API 取得する。 */
  readonly requireMergeable?: boolean;
  /** true の場合、古いイベントスナップショットを使わず常に API から最新 PR を取得する。 */
  readonly forceLivePr?: boolean;
  /** false の場合、紐付き Issue のコメントを取得しない。 */
  readonly includeLinkedComments?: boolean;
}

/** イベント優先で PR と紐付き Issue を解決するローダー。 */
export interface IPrBundleLoader {
  resolvePrBundle(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
    issueKeyPrefix: TextVo,
    opts?: PrBundleOptions,
  ): Promise<PrBundle>;
}
