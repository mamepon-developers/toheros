import {
  CHILD_PR_LINKS_END_MARKER,
  CHILD_PR_LINKS_START_MARKER,
  PARENT_SPLIT_END_MARKER,
  PARENT_SPLIT_START_MARKER,
  PR_SECTION_END_MARKER,
  PR_SECTION_START_MARKER,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
  UNIFIED_PR_SECTION_END_MARKER,
  UNIFIED_PR_SECTION_START_MARKER,
} from "../../../core/entities/constants/index.ts";
import type { ParentSplitUnitDto } from "../../../core/entities/dto/index.ts";
import { BodyVo, TextVo, TitleVo } from "../../../core/entities/vo/index.ts";

const TITLE_MAX_CHARS = 256;

/** エンジンが親本文へ挿入する管理ブロックの開始・終了マーカー。 */
const MANAGED_BLOCKS: ReadonlyMap<string, string> = new Map([
  [UNIFIED_PR_SECTION_START_MARKER, UNIFIED_PR_SECTION_END_MARKER],
  [PR_SECTION_START_MARKER, PR_SECTION_END_MARKER],
  [CHILD_PR_LINKS_START_MARKER, CHILD_PR_LINKS_END_MARKER],
  [PARENT_SPLIT_START_MARKER, PARENT_SPLIT_END_MARKER],
  // `IssuePresenter.upsertSubIssueProgressLinks` が書き込むマーカー
  [
    "<!-- toheros:sub-issue-progress:start -->",
    "<!-- toheros:sub-issue-progress:end -->",
  ],
]);

const FENCE_OPEN_RE = /^\s*(?:(`{3,})[^`]*|(~{3,}).*)$/;
const FENCE_CLOSE_RE = /^\s*(`{3,}|~{3,})\s*$/;
const HEADING_RE = /^ {0,3}##(?:[ \t]+(.*))?$/;
const CHECKLIST_RE = /^(\s*)[-*+][ \t]+\[([ xX])\](?:[ \t]+(.*))?$/;

interface ParsedLine {
  /** HTML コメントを除いた行（コードブロックは保持） */
  readonly text: string;
  /** 見出し・チェックリストとして解釈してよい行か */
  readonly structural: boolean;
}

/** `start` 行より後ろで、フェンス外にある終了マーカー行の位置を返す（無ければ -1）。 */
function findBlockEnd(
  lines: readonly string[],
  start: number,
  endMarker: string,
): number {
  let inFence = false;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence;
    else if (!inFence && line.trim() === endMarker) return i;
    // 対にならない開始マーカーから後続の分割記録ブロックまでを取り込まない
    else if (!inFence && line.trim() === PARENT_SPLIT_START_MARKER) return -1;
  }
  return -1;
}

/** 旧形式の親統合 PR ブロック（マーカー・見出し・箇条書き）の最終行の位置を返す。 */
function findLegacyIntegrationEnd(
  lines: readonly string[],
  start: number,
): number {
  let end = start;
  if (!/^\s*##\s+Pull\s+Request\s*$/i.test(lines[end + 1] ?? "")) return end;
  end += 1;
  let next = end + 1;
  while (next < lines.length && !(lines[next] ?? "").trim()) next += 1;
  // 後続のチェックリストは人が書いた項目なので取り込まない
  while (
    /^\s*-\s+/.test(lines[next] ?? "") &&
    !CHECKLIST_RE.test(lines[next] ?? "")
  ) {
    end = next;
    next += 1;
  }
  return end;
}

/** 1 行から HTML コメントを除く。インラインコード内の `<!--` はコメントとみなさない。 */
function stripComments(
  line: string,
  startsInComment: boolean,
): { readonly text: string; readonly inComment: boolean } {
  let text = "",
    inComment = startsInComment,
    i = 0;
  while (i < line.length) {
    if (inComment) {
      const close = line.indexOf("-->", i);
      if (close === -1) break;
      inComment = false;
      i = close + 3;
      continue;
    }
    if (line.startsWith("<!--", i)) {
      inComment = true;
      i += 4;
      continue;
    }
    const ticks = /^`+/.exec(line.slice(i))?.[0];
    if (ticks) {
      const close = new RegExp(`(?<!\`)${ticks}(?!\`)`).exec(
        line.slice(i + ticks.length),
      );
      const length = close
        ? ticks.length * 2 + close.index
        : /* 対になる閉じ記号が無ければ通常の文字 */ ticks.length;
      text += line.slice(i, i + length);
      i += length;
      continue;
    }
    text += line[i];
    i += 1;
  }
  return { text, inComment };
}

/**
 * 管理ブロックと HTML コメントを除き、各行が構文解析の対象かを判定する。
 * あわせて分割記録ブロックの行範囲と、本文末尾がフェンス・コメントの外かを返す。
 */
export function scanParentBody(body: string): {
  readonly parsed: readonly ParsedLine[];
  readonly splitBlocks: readonly (readonly [start: number, end: number])[];
  readonly appendable: boolean;
} {
  const lines = body.split(/\r?\n/),
    parsed: ParsedLine[] = [],
    splitBlocks: [number, number][] = [];
  let fence: string | null = null,
    inComment = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (fence !== null) {
      const close = FENCE_CLOSE_RE.exec(line)?.[1];
      if (close?.startsWith(fence)) fence = null;
      parsed.push({ text: line, structural: false });
      continue;
    }
    if (!inComment) {
      const trimmed = line.trim(),
        endMarker = MANAGED_BLOCKS.get(trimmed),
        end = endMarker ? findBlockEnd(lines, i, endMarker) : -1;
      if (end !== -1) {
        if (trimmed === PARENT_SPLIT_START_MARKER) splitBlocks.push([i, end]);
        i = end;
        continue;
      }
      if (trimmed === PROJECT_INTEGRATION_PR_LINE_MARKER) {
        i = findLegacyIntegrationEnd(lines, i);
        continue;
      }
      if (trimmed.endsWith(PROJECT_INTEGRATION_PR_LINE_MARKER)) continue;
      const open = FENCE_OPEN_RE.exec(line);
      if (open) {
        fence = open[1] ?? open[2] ?? null;
        parsed.push({ text: line, structural: false });
        continue;
      }
    }
    const structural = !inComment && !/^\s*<!--/.test(line),
      stripped = stripComments(line, inComment);
    inComment = stripped.inComment;
    parsed.push({ text: stripped.text, structural });
  }
  return { parsed, splitBlocks, appendable: fence === null && !inComment };
}

const joinBody = (lines: readonly ParsedLine[]): string =>
  lines
    .map((l) => l.text)
    .join("\n")
    .replace(/^(?:[ \t]*\n)+/, "")
    .trimEnd();

interface RawUnit {
  readonly title: string;
  readonly body: string;
}

function splitByHeadings(lines: readonly ParsedLine[]): readonly RawUnit[] {
  const headings = lines.flatMap((line, index) => {
    const m = line.structural ? HEADING_RE.exec(line.text) : null;
    return m
      ? [{ index, title: (m[1] ?? "").replace(/(?:^|\s+)#+\s*$/, "") }]
      : [];
  });
  return headings.map(({ index, title }, n) => ({
    title,
    body: joinBody(lines.slice(index + 1, headings[n + 1]?.index)),
  }));
}

function splitByChecklist(lines: readonly ParsedLine[]): readonly RawUnit[] {
  return lines.flatMap((line, index) => {
    const m = line.structural ? CHECKLIST_RE.exec(line.text) : null;
    if (m?.[2] !== " ") return [];
    const indent = (m[1] ?? "").length;
    let end = index + 1;
    for (; end < lines.length; end++) {
      const next = lines[end] as ParsedLine;
      if (!next.text.trim()) continue;
      if (next.text.search(/\S/) <= indent) break;
      if (next.structural && CHECKLIST_RE.test(next.text)) break;
    }
    return [{ title: m[3] ?? "", body: joinBody(lines.slice(index, end)) }];
  });
}

/**
 * 親 Issue 本文を分割単位に分解する。
 * `##` 見出しがあれば見出しごと、無ければ未チェックのチェックリスト項目ごとに 1 単位とする。
 */
export function parseParentSplitUnits(
  body: BodyVo | string | null | undefined,
): readonly ParentSplitUnitDto[] {
  const source = body instanceof BodyVo ? body.getValue() : (body ?? ""),
    lines = scanParentBody(source).parsed,
    headingUnits = splitByHeadings(lines),
    units = headingUnits.length > 0 ? headingUnits : splitByChecklist(lines),
    occurrences = new Map<string, number>();
  return units.map((unit, index) => {
    // サロゲートペアを分断しないようコードポイント単位で切り詰める
    const title =
        Array.from(unit.title.trim())
          .slice(0, TITLE_MAX_CHARS)
          .join("")
          .trimEnd() || `分割単位 ${index + 1}`,
      occurrence = (occurrences.get(title) ?? 0) + 1;
    occurrences.set(title, occurrence);
    return {
      key: new TextVo(`${title}#${occurrence}`),
      title: new TitleVo(title),
      body: new BodyVo(unit.body),
    };
  });
}
