import type {
  CountVo,
  FlagVo,
  ReadmeLineRangeVo,
  TextVo,
} from "../vo/index.ts";

/** README の差分から抽出した変更行範囲。 */
export interface ReadmeChangedRangesDto {
  /** 新側で追加・変更された行範囲（昇順） */
  readonly ranges: readonly ReadmeLineRangeVo[];
  /** 削除のみのハンクで、削除直後に位置する新側の行番号の直前行（昇順） */
  readonly deletedAt: readonly CountVo[];
  /** README.en.md が存在せず全文翻訳が必要な場合 true */
  readonly fullTranslation: FlagVo;
}

/** 翻訳結果の検証結果。 */
export interface ReadmeTranslationValidationDto {
  readonly ok: FlagVo;
  readonly errors: readonly TextVo[];
}
