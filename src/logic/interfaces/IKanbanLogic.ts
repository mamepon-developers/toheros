import type {
  ClientIssueCommentDto,
  ClientIssueEventDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  AuthorAssociationVo,
  ClientActorTypeVo,
  ClientActorVo,
  KanbanStatus,
  LabelName,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../../../core/entities/vo/index.ts";
export type KanbanSyncDecisionDto = {
  readonly shouldSync: boolean;
  readonly status: KanbanStatus | null;
  readonly impact: RiskImpact | null;
  readonly severity: RiskSeverity | null;
  readonly reason: string;
};
export interface IKanbanLogic {
  /** 追跡プレフィックス（status/impact/severity/version）のラベルが複数あり、イベント履歴で競合解決が必要か。 */
  needsEventsForDisambiguation(
    labels: readonly (LabelName | string)[],
    triggerLabel?: string,
  ): boolean;
  pickLatestPrefixedValue(
    labels: readonly (LabelName | string)[],
    prefix: "status:" | "impact:" | "severity:",
    validSuffixes: ReadonlySet<string>,
    issueEvents?: readonly ClientIssueEventDto[],
    triggerLabel?: string,
  ): string;
  resolveLatestStatus(
    labels: readonly (LabelName | string)[],
    issueEvents?: readonly ClientIssueEventDto[],
    triggerLabel?: string,
  ): KanbanStatus | null;
  isBotLogin(
    login?: TextVo | string | null,
    userType?: ClientActorTypeVo | string | null,
  ): boolean;
  /** `author_association` が信頼済み（既定: OWNER / MEMBER / COLLABORATOR）かを判定する。 */
  isTrustedAuthorAssociation(
    association?: AuthorAssociationVo | string | null,
    trusted?: readonly string[],
  ): boolean;
  /**
   * 信頼済み作成者（または bot）の項目のみを残す。外部ユーザーのコメント／レビューを
   * AI プロンプトやレビュー起動判定から除外するために使う。
   */
  filterTrustedAuthors<
    T extends {
      readonly authorAssociation?: AuthorAssociationVo | null;
      readonly user?: ClientActorVo | null;
    },
  >(items: readonly T[], trusted?: readonly string[]): T[];
  isAutomatedSystemComment(body?: string | null): boolean;
  formatHumanIssueComments(
    comments: readonly ClientIssueCommentDto[],
    maxTotalChars?: number,
    locale?: SupportedLocale,
  ): string;
  resolveKanbanSyncIntent(input: {
    readonly eventAction: string;
    readonly triggerLabel?: string;
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
  }): KanbanSyncDecisionDto;
}
