/** ステージのコンテキストを読み込む汎用契約。 */
export interface IStageContextLoader<TContext> {
  load(): Promise<TContext>;
}
