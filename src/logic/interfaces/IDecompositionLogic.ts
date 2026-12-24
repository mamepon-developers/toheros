import type {
  ClientIssueEventDto,
  ProjectChildTaskDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  RiskMatrixPlain,
} from "../../../core/entities/vo/index.ts";

export type DecompositionMode = "group" | "sync";

export type RawChildTaskInputDto = {
  readonly title?: string | null;
  readonly impact?: string | null;
  readonly severity?: string | null;
  readonly ai_eligible?: boolean | null;
  readonly spec_markdown?: string | null;
  readonly depends_on?: readonly (number | string)[] | null;
  readonly target_repository?: string | null;
};

/** 子タスク間の依存グラフ（いずれも 0 始まりのインデックス）。 */
/** 親 Issue のクリティカルパス表示専用。子 Issue の着手順・ステータス遷移は強制しない。 */
export type ChildTaskDependencyGraphDto = {
  readonly dependencies: readonly (readonly number[])[];
  readonly criticalPath: readonly number[];
};

/** 対象リポジトリ検証の結果。未登録 slug は親へフォールバックし unregistered=true を返す。 */
export type ResolvedTargetRepositoryDto = {
  /** 解決後の slug（小文字正規化済み `owner/repo`） */
  readonly repository: string;
  /** 指定が許可リスト外だったためフォールバックした場合 true */
  readonly unregistered: boolean;
  /** フォールバック前に指定されていた slug（正規化済み。未指定・許可時は null） */
  readonly requested: string | null;
};

export type ProjectDecompositionEligibilityDto = {
  readonly eligible: boolean;
  readonly skipWithoutEscalation: boolean;
  readonly reason: string;
};

export interface IDecompositionLogic {
  evaluateDecompositionEligibility(input: {
    readonly issueState: ItemStateVo | string;
    readonly issueBody?: string | null;
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly triggerLabel?: LabelName | string;
    readonly aiLabel?: LabelName | string;
    readonly hasParent?: boolean;
    readonly existingSubIssueCount?: number;
    readonly parentInDifferentRepository?: boolean;
  }): ProjectDecompositionEligibilityDto;
  resolveDecompositionMode(input: {
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly triggerLabel?: LabelName | string;
  }): DecompositionMode | null;
  normalizeDecomposedChildTask(
    task: RawChildTaskInputDto,
    riskMatrix?: RiskMatrixDto | RiskMatrixPlain,
  ): ProjectChildTaskDto & { readonly initialStatus: KanbanStatus };
  /** `depends_on` から表示専用の依存グラフとクリティカルパスを算出する（遷移・着手順は強制しない）。 */
  resolveChildTaskDependencyGraph(
    tasks: readonly RawChildTaskInputDto[],
  ): ChildTaskDependencyGraphDto;
  resolveTargetRepository(
    targetRepository: string | null | undefined,
    parentRepository: string,
    children: readonly string[],
  ): ResolvedTargetRepositoryDto;
  /**
   * `status:projectgroup` / `status:taskgroup` 共通の分解先リポジトリ解決。
   * いずれのラベルでも常に同一リポジトリ（`parentRepository`）内の Task サブ Issue へ分解し、
   * `repositories.children`（`configuredChildren`）への他リポジトリ分解は行わない。
   */
  resolveGroupDecompositionTargets(input: {
    readonly tasks: readonly Pick<RawChildTaskInputDto, "target_repository">[];
    readonly parentRepository: string;
    readonly configuredChildren?: readonly string[];
  }): readonly ResolvedTargetRepositoryDto[];
  formatIssueReference(
    issueNumber: IssueNumber | number,
    repository: string,
    parentRepository: string,
  ): string;
}
