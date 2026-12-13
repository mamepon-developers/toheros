import type { IStageContextLoader } from "./IStageContextLoader.ts";

/** Think / Apply 入力の読み込みと直行バンドル永続化を持つステージローダー契約。 */
export interface IStageBundleLoader<
  TContext,
  TThinkInput,
  TApplyInput,
  TPrepared,
> extends IStageContextLoader<TContext> {
  loadThinkInput(): Promise<TThinkInput>;
  loadApplyInput(): Promise<TApplyInput>;
  /** Think をスキップして Apply へ直行する経路でコンテキスト成果物を書き出す。 */
  persistDirectApplyBundle?(input: {
    readonly context: TContext;
    readonly prepared: TPrepared;
  }): void;
}
