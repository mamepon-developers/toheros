/** `implement-prepare` で Issue 仕様書から事前抽出・添付する候補ファイル数の既定上限。 */
export const DEFAULT_FILE_BUNDLE_MAX_FILES = 12;
/** `implement-prepare` の事前バンドルにおける 1 ファイルあたりの抜粋上限バイト数（UTF-8）。 */
export const DEFAULT_FILE_BUNDLE_MAX_BYTES_PER_FILE = 6_144;
/** `implement-prepare` の事前バンドル全体の整形後上限バイト数（UTF-8）。 */
export const DEFAULT_FILE_BUNDLE_MAX_TOTAL_BYTES = 24_576;
/** ワークスペース上の候補ファイルを読み取る際の 1 ファイルあたり最大読み取りバイト数（巨大ファイル保護）。 */
export const DEFAULT_FILE_BUNDLE_READ_CAP_BYTES = 131_072;
