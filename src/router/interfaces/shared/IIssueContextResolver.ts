import type {
  ClientEventPayloadDto,
  ClientIssueCommentDto,
  ClientIssueDto,
  ClientIssueEventDto,
  IssueContextDto,
} from "../../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  ItemStateVo,
  LabelName,
  RepositorySlug,
} from "../../../../core/entities/vo/index.ts";

/** Issue DTO 変換の入力（未信頼作成者は title / body をプレースホルダーへ置換する）。 */
export interface IssueContextSource {
  number: number;
  title?: string;
  body?: string | null;
  state?: string | ItemStateVo;
  labels: readonly (LabelName | string)[];
  /** true の場合（作成者が未信頼）、title / body をプレースホルダーへ置換する。 */
  untrusted?: boolean;
}

/** `fetchIssue` の解決結果。 */
export interface FetchedIssue {
  dto: IssueContextDto;
  raw: ClientIssueDto;
}

/** `resolveTriggerIssue` の解決結果。 */
export interface ResolvedTriggerIssue extends FetchedIssue {
  events: ClientIssueEventDto[];
  fromEvent: boolean;
}

/** イベント優先の Issue コンテキスト解決を担う。 */
export interface IIssueContextResolver {
  toIssueDto(
    repo: RepositorySlug,
    raw: IssueContextSource,
    events?: readonly ClientIssueEventDto[],
    triggerLabel?: string,
  ): IssueContextDto;
  fetchIssue(
    repo: RepositorySlug,
    num: IssueNumber,
    events?: readonly ClientIssueEventDto[],
    triggerLabel?: string,
    screenAuthor?: boolean,
  ): Promise<FetchedIssue>;
  fetchIssueEvents(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<ClientIssueEventDto[]>;
  /** 信頼済み投稿者（ITrustPolicy 判定）のコメントのみ返す。 */
  fetchTrustedIssueComments(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<ClientIssueCommentDto[]>;
  /** イベントペイロード優先で Issue を解決する。複数ラベル競合時のみイベント履歴を取得する。 */
  resolveTriggerIssue(
    repo: RepositorySlug,
    num: IssueNumber,
    ev: ClientEventPayloadDto | null,
    triggerLabel?: string,
  ): Promise<ResolvedTriggerIssue>;
}
