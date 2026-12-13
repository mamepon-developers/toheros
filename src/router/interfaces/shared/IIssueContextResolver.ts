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

/** Issue コンテキスト変換の入力（未信頼作成者は title / body をマスクする）。 */
export interface IssueContextSource {
  readonly number: number;
  readonly title?: string;
  readonly body?: string | null;
  readonly state?: string | ItemStateVo;
  readonly labels: readonly (LabelName | string)[];
  readonly untrusted?: boolean;
}

export interface FetchedIssue {
  readonly dto: IssueContextDto;
  readonly raw: ClientIssueDto;
}

export interface ResolvedTriggerIssue extends FetchedIssue {
  readonly events: ClientIssueEventDto[];
  readonly fromEvent: boolean;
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
  fetchTrustedIssueComments(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<ClientIssueCommentDto[]>;
  resolveTriggerIssue(
    repo: RepositorySlug,
    num: IssueNumber,
    ev?: ClientEventPayloadDto | null,
    triggerLabel?: string,
  ): Promise<ResolvedTriggerIssue>;
}
