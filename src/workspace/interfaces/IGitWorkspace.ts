import type { PatchArtifactDto } from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  CommitSha,
  TextVo,
} from "../../../core/entities/vo/index.ts";

export type GitWorkspaceOptions = { readonly cwd?: TextVo | string };

export type GitWorkspaceInspectionOptions = GitWorkspaceOptions & {
  /** コミット済み差分の比較対象 ref（省略時は `HEAD`）。rebase 開始前後の元 PR head SHA 指定などに使用する。 */
  readonly head?: CommitSha | null;
  /** 作業ツリー（`git status --porcelain -z --ignored -uall`）の絞り込み pathspec 一覧。 */
  readonly statusPathspecs?: readonly string[];
};

/**
 * Prepare / Think 用の Git 読み取り・作業ツリー操作。
 * commit / push / rebase などの書き込み系操作は含まない（IGitPublisher の責務）。
 */
export interface IGitWorkspace {
  /** `origin/<from の指す ref>` から作業ブランチ `work` を作り直してチェックアウトする。 */
  checkoutBranch(
    base: BranchName,
    work: BranchName,
    from: "base" | "work",
    options?: GitWorkspaceOptions,
  ): void;
  /** `origin/<base>...HEAD` の差分を最大 `maxBytes` 文字に切り詰めて返す。 */
  diffAgainst(
    base: BranchName,
    maxBytes: number,
    options?: GitWorkspaceOptions,
  ): string;
  /**
   * `origin/<base>` と `HEAD` の merge-base から現在の作業ツリーまでの累積差分を切り詰めずに返す。
   * 未追跡ファイルも含めるため intent-to-add を行う。
   */
  diffWorkingTreeAgainst(
    base: BranchName,
    options?: GitWorkspaceOptions,
  ): string;
  /** `origin/<base>...HEAD` で変更されたファイルパス一覧。 */
  changedFiles(base: BranchName, options?: GitWorkspaceOptions): string[];
  /** `origin/<base>` のみを fetch する（チェックアウトはしない）。 */
  fetchBase(base: BranchName, options?: GitWorkspaceOptions): void;
  /** 直近コミット（`HEAD~1 HEAD`）の差分を最大 `maxBytes` 文字に切り詰めて返す。 */
  diffLastCommit(maxBytes: number, options?: GitWorkspaceOptions): string;
  /** 直近コミット（`HEAD~1 HEAD`）で変更されたファイルパス一覧。 */
  changedFilesInLastCommit(options?: GitWorkspaceOptions): string[];
  /** `origin/<base>...HEAD` の `git diff --numstat` 出力。 */
  numstatAgainst(base: BranchName, options?: GitWorkspaceOptions): string;
  /** rebase 競合中（unmerged）のファイルパス一覧。 */
  conflictedFiles(options?: GitWorkspaceOptions): string[];
  hasUncommittedChanges(options?: GitWorkspaceOptions): boolean;
  headSha(options?: GitWorkspaceOptions): CommitSha;
  /** ローカルに取得済みの `commit` を（必要に応じて `branch` として）ネットワーク通信なしでチェックアウトする。 */
  checkoutCommit(
    commit: CommitSha,
    branch?: BranchName | string | null,
    options?: GitWorkspaceOptions,
  ): void;
  /** `refs/remotes/origin/<branch>` がローカルに存在すればその SHA、存在しなければ `null` を返す。 */
  remoteBranchSha(
    branch: BranchName,
    options?: GitWorkspaceOptions,
  ): CommitSha | null;
  /** 作業ツリーの `base` からの差分（binary / full-index）をパッチ成果物として出力する。 */
  exportPatch(base: CommitSha, options?: GitWorkspaceOptions): PatchArtifactDto;
  /**
   * `origin/<base>...HEAD`（`head` 指定時は `origin/<base>...<head>`）のコミット済み変更パス一覧（`--no-renames`）と、
   * 作業ツリーの未コミット・未追跡・gitignore 対象パス一覧を収集して返す。
   * `origin/<base>` が未取得の場合は `fetchBase` を試み、取得・判定不能時は例外を送出する。
   */
  listChangedAndWorkingTreeFiles(
    base: BranchName,
    options?: GitWorkspaceInspectionOptions,
  ): string[];
}
