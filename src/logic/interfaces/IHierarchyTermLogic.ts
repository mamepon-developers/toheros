/** 親子階層の呼称（Cross-Repo の子リポジトリでは `Project` を `Task` と表示する）を解決する純粋ロジック。 */
export interface IHierarchyTermLogic {
  /** 親 Issue の呼称。親が別リポジトリにある（= 子リポジトリ側）場合は `Task`、それ以外は `Project`。 */
  resolveParentTerm(parentInDifferentRepository: boolean): string;
  /** 子 Issue の呼称。子リポジトリ側は `SubTask`、親リポジトリ／単一リポジトリは `SubProject`。 */
  resolveChildTerm(parentInDifferentRepository: boolean): string;
  /** 文中の単語 `Project`（大文字始まり・単語境界）を親 Issue の呼称へ置換する。`status:project` 等の小文字識別子は変えない。 */
  localizeParentTerm(
    text: string,
    parentInDifferentRepository: boolean,
  ): string;
}
