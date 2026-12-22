import {
  CHILD_PR_LINKS_END_MARKER,
  CHILD_PR_LINKS_START_MARKER,
  PR_SECTION_END_MARKER,
  PR_SECTION_START_MARKER,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
  UNIFIED_PR_SECTION_END_MARKER,
  UNIFIED_PR_SECTION_START_MARKER,
} from "../constants/index.ts";
import type { ChecklistItemDto } from "../dto/index.ts";
import { CountVo, TextVo } from "../vo/index.ts";

const FENCE_RE = /^\s*(`{3,}|~{3,})/,
  UNCHECKED_RE = /^(\s*[-*]\s+)\[ \](\s+.+)$/,
  NA_MARKER_RE = /[（(]\s*n\/a\s*[)）]/i,
  STRIKETHROUGH_ITEM_RE =
    /^(?:\*\*|__)?~~(?!~)[\s\S]+?~~(?:\*\*|__)?(?:\s*(?:\([^)]*\)|（[^）]*）|[-—–:：]\s*.*))?$/;

/**
 * 受け入れ条件の 1 項目が、人間によって対象外（`~~取り消し線~~` または `(N/A)` / `（N/A）`）として明示されているか判定する。
 */
export function isExemptAcceptanceCriterion(
  text: string,
  details = "",
): boolean {
  const trimmed = String(text ?? "").trim(),
    detailText = String(details ?? "").trim();
  if (!trimmed) return false;
  if (NA_MARKER_RE.test(trimmed) || NA_MARKER_RE.test(detailText)) return true;
  return STRIKETHROUGH_ITEM_RE.test(trimmed);
}

/**
 * Markdown 本文（コードフェンス除外）から未チェック（`- [ ]` / `* [ ]`）のチェックリスト項目を 0 始まりインデックス付きで抽出する。
 * `applyVerifiedChecklistItems` のインデックスと一致させるため、対象外項目（`~~...~~` / `(N/A)`）も元のインデックスを保持したまま返す。
 */
export function extractUncheckedChecklistItems(
  markdown: string,
): readonly ChecklistItemDto[] {
  const lines = String(markdown ?? "").split(/\r?\n/),
    items: ChecklistItemDto[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    const m = !inFence ? line.match(UNCHECKED_RE) : null;
    if (!m) continue;
    const indent = m[1]?.match(/^\s*/)?.[0].length ?? 0,
      details: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j] ?? "";
      if (!next.trim() || FENCE_RE.test(next) || /^\s*#{1,6}\s+/.test(next))
        break;
      const lm = next.match(/^(\s*)[-*]\s+/),
        nextIndent = next.match(/^\s*/)?.[0].length ?? 0;
      if (
        (lm && (lm[1]?.length ?? 0) <= indent) ||
        (!lm && nextIndent <= indent)
      )
        break;
      details.push(next.trim());
    }
    items.push({
      index: new CountVo(items.length),
      text: new TextVo((m[2] ?? "").trim()),
      details: new TextVo(details.join("\n")),
    });
  }
  return items;
}

/**
 * 指定された 0 始まりインデックスの未チェック項目（`- [ ]`）を `- [x]` に書き換える（元の改行コードを保持）。
 */
export function applyVerifiedChecklistItems(
  markdown: string,
  verifiedIndices: readonly number[],
): string {
  const set = new Set(verifiedIndices);
  if (set.size === 0) return String(markdown ?? "");
  let inFence = false,
    idx = 0;
  return String(markdown ?? "")
    .split("\n")
    .map((line) => {
      const eol = line.endsWith("\r") ? "\r" : "",
        content = eol ? line.slice(0, -1) : line;
      if (FENCE_RE.test(content)) {
        inFence = !inFence;
        return line;
      }
      const m = !inFence ? content.match(UNCHECKED_RE) : null;
      return m ? (set.has(idx++) ? `${m[1]}[x]${m[2]}${eol}` : line) : line;
    })
    .join("\n");
}

/**
 * 未チェック項目のうち、対象外（`~~取り消し線~~` / `(N/A)`）を除いた「実質未達の受け入れ条件」一覧を返す。
 */
export function extractUnsatisfiedAcceptanceCriteria(
  markdown: string,
): readonly ChecklistItemDto[] {
  return extractUncheckedChecklistItems(markdown).filter(
    (item) =>
      !isExemptAcceptanceCriterion(
        item.text.getValue(),
        item.details.getValue(),
      ),
  );
}

/**
 * Issue 本文の受け入れ条件がすべて満たされている（未チェック項目が 0 件、または対象外項目のみ）か判定する。
 */
export function isAcceptanceCriteriaSatisfied(
  markdown: string | null | undefined,
): boolean {
  return (
    extractUnsatisfiedAcceptanceCriteria(String(markdown ?? "")).length === 0
  );
}

const stripChildPrLinkBlocks = (source: string): string => {
  let cur = source;
  while (true) {
    const s = cur.indexOf(CHILD_PR_LINKS_START_MARKER),
      e = cur.indexOf(CHILD_PR_LINKS_END_MARKER);
    if (s === -1 || e === -1 || e < s) break;
    cur = `${cur.slice(0, s)}\n${cur.slice(e + CHILD_PR_LINKS_END_MARKER.length)}`;
  }
  return cur;
};

const addPositiveInt = (target: Set<number>, raw: string | undefined): void => {
  const n = Number(raw);
  if (Number.isSafeInteger(n) && n > 0) target.add(n);
};

const CHILD_PR_BULLET_RE = /^\s*[-*]\s+(?:Refs\s+)?#\d+\s*:/i;
const INDENTED_BULLET_RE = /^\s{2,}[-*]\s+/;

const extractPrNumFromBulletLine = (
  line: string,
  target: Set<number>,
): void => {
  if (CHILD_PR_BULLET_RE.test(line) || INDENTED_BULLET_RE.test(line)) return;
  const urlMatch = /\/pull\/(\d+)(?:[/?#)\s]|$)/.exec(line);
  if (urlMatch) {
    addPositiveInt(target, urlMatch[1]);
    return;
  }
  const refMatch =
    /^\s*[-*]\s+(?:[^:#\r\n]+:\s*)?(?:(?:Refs|Closes|Fixes|Resolves)\s+)?#(\d+)\b/i.exec(
      line,
    );
  if (refMatch) addPositiveInt(target, refMatch[1]);
};

/**
 * Issue 本文に記録された当該 Issue 自身の関連 Pull Request 番号（`## Pull Request` 節・`toheros:pr-section`・`ai-pr-link` ブロック・親統合 PR 行）を抽出する。
 * 子 Issue の PR リンク節（`ai-child-pr-links` およびインデント付き子 PR 行）や PR タイトル末尾の `(#Issue番号)` は誤抽出しない。
 */
export function extractLinkedPullRequestNumbersFromIssueBody(
  issueBody: string | null | undefined,
): readonly number[] {
  const cleaned = stripChildPrLinkBlocks(String(issueBody ?? "")),
    found = new Set<number>();

  // 1. 統一 PR セクションおよび旧 ai-pr-link ブロック
  for (const [startMarker, endMarker] of [
    [UNIFIED_PR_SECTION_START_MARKER, UNIFIED_PR_SECTION_END_MARKER],
    [PR_SECTION_START_MARKER, PR_SECTION_END_MARKER],
  ] as const) {
    const prStart = cleaned.indexOf(startMarker),
      prEnd = cleaned.indexOf(endMarker);
    if (prStart !== -1 && prEnd !== -1 && prEnd > prStart) {
      const block = cleaned.slice(prStart + startMarker.length, prEnd);
      for (const line of block.split(/\r?\n/)) {
        if (/^\s*[-*]\s+/.test(line)) extractPrNumFromBulletLine(line, found);
      }
    }
  }

  // 2. 親統合 PR マーカー行 & `## Pull Request` セクション（コードフェンス除外）
  const lines = cleaned.split(/\r?\n/);
  let inFence = false,
    inPrSection = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const trimmed = line.trim();
    if (trimmed.includes(PROJECT_INTEGRATION_PR_LINE_MARKER)) {
      const urlMatch = /\/pull\/(\d+)(?:[/?#)\s]|$)/.exec(trimmed),
        hashMatch = /#(\d+)\b/.exec(trimmed);
      if (urlMatch) addPositiveInt(found, urlMatch[1]);
      else if (hashMatch) addPositiveInt(found, hashMatch[1]);
      continue;
    }
    if (/^##\s+Pull\s+Requests?\s*$/i.test(trimmed)) {
      inPrSection = true;
      continue;
    }
    if (inPrSection) {
      if (/^#{1,6}\s+/.test(trimmed)) {
        inPrSection = false;
        continue;
      }
      if (trimmed === "" || trimmed.startsWith("<!--")) continue;
      if (/^\s*[-*]\s+/.test(line)) {
        extractPrNumFromBulletLine(line, found);
      } else {
        inPrSection = false;
      }
    }
  }
  return [...found];
}
