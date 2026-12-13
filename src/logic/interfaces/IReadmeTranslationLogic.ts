import type {
  ReadmeChangedRangesDto,
  ReadmeTranslationValidationDto,
} from "../../../core/entities/dto/index.ts";

export interface IReadmeTranslationLogic {
  extractChangedRanges(
    unifiedDiff: string,
    englishReadmeExists: boolean,
  ): ReadmeChangedRangesDto;
  /** 翻訳結果が切り替えリンク行・コードフェンス数・URL を保持しているか検証する */
  validateTranslation(
    source: string,
    translated: string,
  ): ReadmeTranslationValidationDto;
}
