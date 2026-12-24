import type {
  AiLoopConfigDto,
  ChildDiscoveryAcceptanceDto,
  DiscoveredFromChildrenConfigDto,
  LoopConfigDto,
  ParentDiscoveryQuotaDecisionDto,
  RepositoryHierarchyConfigDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BodyVo,
  CountVo,
  RepositorySlug,
  TextVo,
  TitleVo,
} from "../../../core/entities/vo/index.ts";

export type DiscoveryQuotaDecisionDto = {
  readonly shouldDiscover: boolean;
  readonly reason: string;
};

export interface IDiscoveryLogic {
  /** 発見元の行（`Discovered-From: <owner>/<repo>`）を先頭に持つ起票用の本文を生成する。 */
  buildDiscoveredIssueBody(
    body: BodyVo | string,
    source: RepositorySlug,
  ): string;
  /** 本文の最初の発見元行からリポジトリを抽出する。HTML コメント内は対象外。 */
  extractDiscoveredFrom(body?: BodyVo | string | null): RepositorySlug | null;
  /** 発見元が `source`（大文字小文字は区別しない）である本文の件数。 */
  countIssuesDiscoveredFrom(
    bodies: readonly (BodyVo | string | null | undefined)[],
    source: RepositorySlug,
  ): number;
  /** 有効な発見元（`Discovered-From`）を持つ本文の合計件数（1 Issue につき 1 件）。 */
  countDiscoveredIssues(
    bodies: readonly (BodyVo | string | null | undefined)[],
  ): number;
  /** 前後の空白・連続する空白・大文字小文字を正規化して、既存タイトルとの重複を判定する。 */
  isDuplicateIssueTitle(
    title: TitleVo | TextVo | string,
    existingTitles: readonly (TitleVo | TextVo | string)[],
  ): boolean;
  /**
   * 子リポジトリからの起票を親設定で受け入れるか判定する。
   * `parentConfig` は正規化済みの親設定で、読めない場合は `null`。
   */
  evaluateChildDiscoveryAcceptance(
    parentConfig: Pick<AiLoopConfigDto, "loop" | "repositories"> | null,
    child: RepositorySlug,
  ): ChildDiscoveryAcceptanceDto;
  /** 起票先（`repositories.parents` の先頭。未設定・空配列なら自リポジトリ）。 */
  resolveDiscoveryTargetRepository(
    repositories: Pick<RepositoryHierarchyConfigDto, "parents"> | undefined,
    self: RepositorySlug,
  ): RepositorySlug;
  evaluateDiscoveryQuota(input: {
    readonly loopConfig?:
      | Partial<LoopConfigDto>
      | {
          readonly enabled?: LoopConfigDto["enabled"] | boolean;
          readonly maxOpenAiBacklogIssues?:
            | LoopConfigDto["maxOpenAiBacklogIssues"]
            | number;
          readonly discoverOnPush?:
            | NonNullable<LoopConfigDto["discoverOnPush"]>
            | boolean;
          readonly focusAreas?: LoopConfigDto["focusAreas"] | readonly string[];
        };
    readonly openAiBacklogCount?: number;
    /** 探索専用実行か。`releasedCount` と併せて省略した場合は従来どおり（クォータのみで判定）。 */
    readonly discoverOnly?: boolean;
    /** 今回の実行でリリース完了した AI Issue 数。 */
    readonly releasedCount?: number;
    /** 3 種の PR マージトリガーに合致した実行か。 */
    readonly mergeTriggerMatched?: boolean;
  }): DiscoveryQuotaDecisionDto;
  /**
   * 子から親への起票上限（子の上限・親の `maxOpenPerChild`・親の `maxOpenTotal`）を判定する副作用のない関数。
   * 各上限を対応する件数と個別に比較し、残り件数と到達した上限の一覧を返す。
   */
  evaluateParentDiscoveryQuota(input: {
    readonly childMaxOpenIssues?: CountVo | number | null;
    readonly parentDiscoveredFromChildren?:
      | Partial<DiscoveredFromChildrenConfigDto>
      | {
          readonly maxOpenPerChild?: CountVo | number | null;
          readonly maxOpenTotal?: CountVo | number | null;
        }
      | null;
    readonly openPerChildCount: CountVo | number;
    readonly openTotalCount: CountVo | number;
  }): ParentDiscoveryQuotaDecisionDto;
}
