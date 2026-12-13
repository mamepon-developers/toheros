import type {
  PatchArtifactDto,
  RebaseResultDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  CommitSha,
  GitAuthorVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";

export type GitPublisherOptions = { readonly cwd?: TextVo | string };

export type GitPushOptions = GitPublisherOptions & {
  /** true かつ expectedRemote が null のとき `--force-with-lease=<branch>:`（同名ブランチ不在）を指定する。 */
  readonly expectNewBranch?: boolean;
};

export type ApplyVerifiedOptions = GitPublisherOptions & {
  /** コミットメッセージ（未指定時は既定メッセージ）。 */
  readonly message?: string;
  readonly author?: GitAuthorVo;
};

/**
 * Apply 専用の Git 書き込み操作（commit / push / rebase）。
 */
export interface IGitPublisher {
  /**
   * HEAD が expectedBase と一致することを確認し、`git apply --check` → `git apply --index` → commit を行う。
   * 不一致・検証失敗時は例外を投げ、以降のコマンドを発行しない。
   */
  applyVerified(
    patch: PatchArtifactDto,
    expectedBase: CommitSha,
    options?: ApplyVerifiedOptions,
  ): CommitSha;
  /**
   * expectedRemote 指定時は `--force-with-lease=<branch>:<sha>` 付き。
   * null かつ `expectNewBranch` 指定時は `--force-with-lease=<branch>:`（新規作成のみ許可）、
   * それ以外の null は通常 push（強制なし）。lease 不一致の拒否は push が例外を投げて表現する。
   */
  push(
    branch: BranchName,
    expectedRemote: CommitSha | null,
    options?: GitPushOptions,
  ): void;
  /** `origin/<base>` へ rebase する。競合時は abort し conflict 情報を返す。 */
  rebaseOnto(
    base: BranchName,
    branch: BranchName,
    options?: GitPublisherOptions,
  ): RebaseResultDto;
}
