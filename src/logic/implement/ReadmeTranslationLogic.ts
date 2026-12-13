import { injectable } from "inversify";
import type {
  ReadmeChangedRangesDto,
  ReadmeTranslationValidationDto,
} from "../../../core/entities/dto/index.ts";
import {
  CountVo,
  FlagVo,
  ReadmeLineRangeVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { IReadmeTranslationLogic } from "../interfaces/IReadmeTranslationLogic.ts";

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

const TRANSLATED_SWITCH_LINK = "[日本語](README.md)";
const FENCE_LINE = /^\s*(```|~~~)/gm;
const URL_PATTERN = /https?:\/\/[^\s)>\]"'`]+/g;

@injectable()
export class ReadmeTranslationLogic implements IReadmeTranslationLogic {
  extractChangedRanges(
    unifiedDiff: string,
    englishReadmeExists: boolean,
  ): ReadmeChangedRangesDto {
    if (!englishReadmeExists) {
      return {
        ranges: [],
        deletedAt: [],
        fullTranslation: new FlagVo(true),
      };
    }
    const ranges: ReadmeLineRangeVo[] = [];
    const deletedAt: CountVo[] = [];
    for (const line of String(unifiedDiff ?? "").split(/\r?\n/)) {
      const m = HUNK_HEADER.exec(line);
      if (!m) continue;
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      if (count === 0) deletedAt.push(new CountVo(start));
      else ranges.push(new ReadmeLineRangeVo(start, start + count - 1));
    }
    ranges.sort((a, b) => a.start - b.start);
    deletedAt.sort((a, b) => a.getValue() - b.getValue());
    return { ranges, deletedAt, fullTranslation: new FlagVo(false) };
  }

  validateTranslation(
    source: string,
    translated: string,
  ): ReadmeTranslationValidationDto {
    const src = String(source ?? "");
    const dst = String(translated ?? "");
    const errors: string[] = [];

    if (!dst.includes(TRANSLATED_SWITCH_LINK)) {
      errors.push(
        `切り替えリンク行が欠落しています: ${TRANSLATED_SWITCH_LINK}`,
      );
    }

    const srcFences = (src.match(FENCE_LINE) ?? []).length;
    const dstFences = (dst.match(FENCE_LINE) ?? []).length;
    if (srcFences !== dstFences) {
      errors.push(
        `コードブロックのフェンス数が一致しません: 原文 ${srcFences} / 翻訳 ${dstFences}`,
      );
    }

    const dstUrls = new Set(dst.match(URL_PATTERN) ?? []);
    for (const url of new Set(src.match(URL_PATTERN) ?? [])) {
      if (!dstUrls.has(url)) errors.push(`URL が欠落しています: ${url}`);
    }

    return {
      ok: new FlagVo(errors.length === 0),
      errors: errors.map((e) => new TextVo(e)),
    };
  }
}
