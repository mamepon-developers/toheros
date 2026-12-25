import type {
  ClientIssueCommentDto,
  ClientIssueEventDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  AuthorAssociationVo,
  BodyVo,
  ClientActorTypeVo,
  ClientActorVo,
  KanbanStatus,
  LabelName,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../../../core/entities/vo/index.ts";
export type HumanWaitAnswerDto = {
  readonly author: string;
  readonly createdAt: string;
  readonly body: string;
};
export type WaitResumeAnswersDto = {
  readonly hasWaitComment: boolean;
  readonly answers: readonly HumanWaitAnswerDto[];
};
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
    labels: readonly LabelName[],
    triggerLabel?: LabelName | null,
  ): boolean;
  pickLatestPrefixedValue(
    labels: readonly LabelName[],
    prefix: "status:" | "impact:" | "severity:",
    validSuffixes: ReadonlySet<string>,
    issueEvents?: readonly ClientIssueEventDto[],
    triggerLabel?: LabelName | null,
  ): string;
  resolveLatestStatus(
    labels: readonly LabelName[],
    issueEvents?: readonly ClientIssueEventDto[],
    triggerLabel?: LabelName | null,
  ): KanbanStatus | null;
  isBotLogin(
    login?: TextVo | null,
    userType?: ClientActorTypeVo | null,
  ): boolean;
  /** `author_association` が信頼済み（既定: OWNER / MEMBER / COLLABORATOR）かを判定する。 */
  isTrustedAuthorAssociation(
    association?: AuthorAssociationVo | null,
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
  /** 直近の Bot `Wait` コメント以降の、信頼済み人間の回答コメントを構造化して返す。 */
  extractHumanAnswersSinceLastWait(
    comments: readonly ClientIssueCommentDto[],
    trusted?: readonly string[],
  ): WaitResumeAnswersDto;
  isAutomatedSystemComment(body?: string | null): boolean;
  formatHumanIssueComments(
    comments: readonly ClientIssueCommentDto[],
    maxTotalChars?: number,
    locale?: SupportedLocale,
  ): string;
  resolveKanbanSyncIntent(input: {
    readonly eventAction: string;
    readonly triggerLabel?: LabelName | null;
    readonly currentLabels: readonly LabelName[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
    readonly parentInDifferentRepository?: boolean;
    readonly linkedPullRequestMerged?: boolean;
    readonly issueBody?: BodyVo | null;
    /** 子 Issue がすべて別リポジトリにあるか（不明な場合は省略）。 */
    readonly childrenOnlyInOtherRepositories?: boolean;
  }): KanbanSyncDecisionDto;
}
