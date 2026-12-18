import type {
  StateTransitionRuleDto,
  TransitionEvaluationResultDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BodyVo,
  IssueNumber,
  KanbanStatus,
  PullRequestNumber,
  RepositoryHierarchyRoleValue,
  RepositoryHierarchyRoleVo,
  RepositorySlug,
  TextVo,
  TransitionEventVo,
  TransitionGuardIdVo,
} from "../../../core/entities/vo/index.ts";

export type EvaluateTransitionInput = {
  readonly stage: string;
  readonly event: TransitionEventVo;
  readonly currentStatus: KanbanStatus | null;
  readonly actorTrusted: boolean;
  readonly satisfiedGuards?: readonly TransitionGuardIdVo[];
};

export type ResolveLockKeyInput = {
  readonly stage: string;
  readonly repository: RepositorySlug;
  readonly issueNumber?: IssueNumber | null;
  readonly pullRequestNumber?: PullRequestNumber | number | null;
  readonly parentIssueNumber?: IssueNumber | null;
};

export interface IStateTransitionLogic {
  /** 指定ステージに属する状態遷移ルール一覧（空なら例外）。 */
  getRulesForStage(stage: string): readonly StateTransitionRuleDto[];
  /** 指定ステージ（＋任意の現在ステータス・イベント）に対応する状態遷移ルールを解決する（未定義は例外）。 */
  resolveRule(
    stage: string,
    from?: KanbanStatus | null,
    event?: TransitionEventVo,
  ): StateTransitionRuleDto;
  /** 指定ステージ（＋任意の現在ステータス・イベント）の正常遷移先 `to` を遷移表から解決し、`from` 指定時は `assertValidTransition` で検証する。 */
  resolveTargetStatus(
    stage: string,
    from?: KanbanStatus | null,
    event?: TransitionEventVo,
  ): KanbanStatus;
  /** 指定ステージ（＋任意の現在ステータス・イベント）の失敗時遷移先 `onFailure` を遷移表から解決し、`from` 指定時は `assertValidTransition` で検証する。 */
  resolveFailureStatus(
    stage: string,
    from?: KanbanStatus | null,
    event?: TransitionEventVo,
  ): KanbanStatus;
  /** 実装・手直しステージの実作業中に付与する進行中ステータス（`InProgress`）を解決する。 */
  resolveInProgressStatus(stage: string): KanbanStatus;
  /** 指定ステージで現在ステータスが遷移表の `from`（必要なら進行中の `InProgress` も含む）に合致するか判定する。 */
  isAllowedFromStatus(
    stage: string,
    status: KanbanStatus | null | undefined,
    options?: {
      readonly allowInProgress?: boolean;
      readonly event?: TransitionEventVo;
    },
  ): boolean;
  /** 遷移表の `lockScope` に基づき同時実行ロックキー（`toheros-<repo>-issue-<N>` / `-pr-<M>` / `-deploy`）を一元生成する。 */
  resolveLockKey(input: ResolveLockKeyInput): TextVo;
  /** 受付照合: イベント・実行者・現在ステータス・ガードを表と突き合わせる。 */
  evaluateTransition(
    input: EvaluateTransitionInput,
  ): TransitionEvaluationResultDto;
  /** 表にない遷移なら例外。`onFailure` の Wait 遷移は許可する。 */
  assertValidTransition(
    stage: string,
    from: KanbanStatus,
    to: KanbanStatus,
  ): StateTransitionRuleDto;
  /** Issue 本文の受け入れ条件（対象外 `~~...~~` / `(N/A)` 除外）がすべて満たされているか判定する。 */
  isAcceptanceCriteriaSatisfied?(
    issueBody: BodyVo | string | null | undefined,
  ): boolean;
  /** STATE_TRANSITIONS から README 用の 8 ステータス Mermaid flowchart(コードブロック)を決定論的に生成する（role 未指定は `child` = TaskGroup）。 */
  renderReadmeStateDiagramMermaid(
    role?: RepositoryHierarchyRoleValue | RepositoryHierarchyRoleVo,
  ): string;
}
