import type {
  FileBundleCandidateInputDto,
  FileBundleEntryDto,
  FileBundleLimitsDto,
  FileBundleResultDto,
} from "../../../core/entities/dto/index.ts";
import type { TextVo } from "../../../core/entities/vo/index.ts";

export interface BuildFileBundleInput {
  readonly candidates: readonly FileBundleCandidateInputDto[];
  readonly protectedGlobs?: readonly (TextVo | string)[];
  readonly limits?: FileBundleLimitsDto;
}

/**
 * Issue 仕様書からの変更候補パス抽出・型定義／シグネチャ抜粋・バイト上限付きバンドル整形を担う純粋ロジック。
 * FS / 環境変数等の外部 I/O は一切行わない。
 */
export interface IFileBundleLogic {
  /** Issue 本文全体から相対ファイルパス候補を出現順・重複なしで抽出する（URL・絶対パス・`..`・拡張子なし・バイナリ拡張子・ロックファイルを除外）。 */
  extractCandidatePaths(issueBody: TextVo | string): readonly string[];
  /** 候補パス一覧から `protectedGlobs` に一致する保護パスを除外して返す。 */
  filterEditablePaths(
    candidatePaths: readonly (TextVo | string)[],
    protectedGlobs: readonly (TextVo | string)[],
  ): readonly string[];
  /** 単一ファイル本文から型定義・シグネチャ抜粋を `maxBytes`（UTF-8）以内で生成する。 */
  extractSignatureExcerpt(
    filePath: string,
    content: string,
    maxBytes?: number,
  ): { readonly excerpt: string; readonly isExcerpted: boolean };
  /** 読み取り済み候補群から保護パス除外・件数／バイト上限を適用した抜粋エントリ一覧を選定する。 */
  selectBundleEntries(
    input: BuildFileBundleInput,
  ): readonly FileBundleEntryDto[];
  /** 抜粋エントリ一覧をプロンプト注入用 Markdown 文字列へ整形する（0 件時は空文字）。 */
  formatBundle(
    entries: readonly FileBundleEntryDto[],
    limits?: FileBundleLimitsDto,
  ): TextVo;
  /** 選定と整形を一括実行し、エントリ一覧と整形済みバンドルを返す。 */
  buildBundle(input: BuildFileBundleInput): FileBundleResultDto;
}
