import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  KanbanStatus,
  LabelName,
  RiskImpact,
  RiskSeverity,
} from "../../../core/entities/vo/index.ts";
export type IssueEventInputDto = {
  readonly id: number;
  readonly event: string;
  readonly created_at?: string;
  readonly label?: { readonly name: string };
};
export type IssueCommentInputDto = {
  readonly body?: string | null;
  readonly created_at?: string;
  readonly author_association?: string | null;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
};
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
  pickLatestPrefixedValue(
    labels: readonly (LabelName | string)[],
    prefix: "status:" | "impact:" | "severity:",
    validSuffixes: ReadonlySet<string>,
    issueEvents?: readonly IssueEventInputDto[],
    triggerLabel?: string,
  ): string;
  resolveLatestStatus(
    labels: readonly (LabelName | string)[],
    issueEvents?: readonly IssueEventInputDto[],
    triggerLabel?: string,
  ): KanbanStatus | null;
  isBotLogin(login?: string | null, userType?: string | null): boolean;
  /** `author_association` が信頼済み（既定: OWNER / MEMBER / COLLABORATOR）かを判定する。 */
  isTrustedAuthorAssociation(
    association?: string | null,
    trusted?: readonly string[],
  ): boolean;
  /**
   * 信頼済み作成者（または bot）の項目のみを残す。外部ユーザーのコメント／レビューを
   * AI プロンプトやレビュー起動判定から除外するために使う。
   */
  filterTrustedAuthors<
    T extends {
      readonly author_association?: string | null;
      readonly user?: {
        readonly login?: string | null;
        readonly type?: string | null;
      };
    },
  >(items: readonly T[], trusted?: readonly string[]): T[];
  /** 直近の Bot `Wait` コメント以降の、信頼済み人間の回答コメントを構造化して返す。 */
  extractHumanAnswersSinceLastWait(
    comments: readonly IssueCommentInputDto[],
    trusted?: readonly string[],
  ): WaitResumeAnswersDto;
  isAutomatedSystemComment(body?: string | null): boolean;
  formatHumanIssueComments(
    comments: readonly IssueCommentInputDto[],
    maxTotalChars?: number,
    locale?: SupportedLocale,
  ): string;
  resolveKanbanSyncIntent(input: {
    readonly eventAction: string;
    readonly triggerLabel?: string;
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly IssueEventInputDto[];
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
  }): KanbanSyncDecisionDto;
}
