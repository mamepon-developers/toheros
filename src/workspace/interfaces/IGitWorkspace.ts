import type { PatchArtifactDto } from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  CommitSha,
  TextVo,
} from "../../../core/entities/vo/index.ts";

export type GitWorkspaceOptions = { readonly cwd?: TextVo | string };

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
}
