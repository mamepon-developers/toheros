import {
  PARENT_SPLIT_END_MARKER,
  PARENT_SPLIT_START_MARKER,
} from "../../../core/entities/constants/index.ts";
import type {
  IssueContextDto,
  ParentSplitMatchDto,
  ParentSplitPlanDto,
  ParentSplitRecordDto,
  ParentSplitUnitDto,
} from "../../../core/entities/dto/index.ts";
import {
  BodyVo,
  IssueNumber,
  type RepositorySlug,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { scanParentBody } from "./ParentSplitParsing.ts";

const RECORD_RE = /^\s*<!-- toheros:parent-split:record (\{.*\}) -->\s*$/;

const bodyText = (body: BodyVo | string | null | undefined): string =>
  body instanceof BodyVo ? body.getValue() : (body ?? "");

function parseRecord(line: string): ParentSplitRecordDto | null {
  const json = RECORD_RE.exec(line)?.[1];
  if (!json) return null;
  try {
    const { key, issue } = JSON.parse(json) as {
      key?: unknown;
      issue?: unknown;
    };
    if (typeof key !== "string" || typeof issue !== "number") return null;
    const issueNumber = new IssueNumber(issue);
    return issueNumber.isValid() ? { key: new TextVo(key), issueNumber } : null;
  } catch {
    // 手で編集されて壊れた行は記録なしとして扱う
    return null;
  }
}

/** タイトル中の `-->` で HTML コメントが閉じないよう、山括弧をエスケープする。 */
const formatRecord = ({ key, issueNumber }: ParentSplitRecordDto): string => {
  const json = JSON.stringify({
    key: key.getValue(),
    issue: issueNumber.getValue(),
  })
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e");
  return `<!-- toheros:parent-split:record ${json} -->`;
};

/** 管理ブロックの記録を読み出す（同じキーは先頭を採用する）。 */
export function readParentSplitRecords(
  body: BodyVo | string | null | undefined,
): readonly ParentSplitRecordDto[] {
  const source = bodyText(body),
    lines = source.split(/\r?\n/),
    records = new Map<string, ParentSplitRecordDto>();
  for (const [start, end] of scanParentBody(source).splitBlocks) {
    for (const line of lines.slice(start + 1, end)) {
      const record = parseRecord(line);
      if (record && !records.has(record.key.getValue()))
        records.set(record.key.getValue(), record);
    }
  }
  return [...records.values()];
}

/**
 * 既存の記録に `records` をマージして管理ブロックを書き込む。
 * ブロックが無ければ末尾に追加する。末尾が未終了のフェンス・コメント内になる本文では、
 * 追加したブロックを再認識できないため先頭に追加する。
 */
export function writeParentSplitRecords(
  body: BodyVo | string | null | undefined,
  records: readonly ParentSplitRecordDto[],
): BodyVo {
  const source = bodyText(body),
    merged = new Map(
      [...readParentSplitRecords(source), ...records].map((r) => [
        r.key.getValue(),
        r,
      ]),
    );
  if (merged.size === 0) return new BodyVo(source);
  const eol = source.includes("\r\n") ? "\r\n" : "\n",
    block = [
      PARENT_SPLIT_START_MARKER,
      ...[...merged.values()].map(formatRecord),
      PARENT_SPLIT_END_MARKER,
    ].join(eol),
    { splitBlocks, appendable } = scanParentBody(source),
    [found] = splitBlocks;
  if (found) {
    // 改行コードを含めて分割し、ブロック外の文字列をそのまま残す
    const parts = source.split(/(\r?\n)/),
      [start, end] = found;
    return new BodyVo(
      parts.slice(0, start * 2).join("") +
        block +
        parts.slice(end * 2 + 1).join(""),
    );
  }
  if (!source) return new BodyVo(block);
  return new BodyVo(
    appendable
      ? `${source}${eol}${eol}${block}`
      : `${block}${eol}${eol}${source}`,
  );
}

/**
 * 分割単位を作成・リンク・スキップに振り分ける。
 * 記録のある単位を先に確定し、残りは同じタイトルの Sub-issue と件数で対応付ける。
 */
export function planParentSplit({
  units,
  parentRepository,
  parentBody,
  existingSubIssues = [],
}: {
  readonly units: readonly ParentSplitUnitDto[];
  readonly parentRepository: RepositorySlug;
  readonly parentBody?: BodyVo | string | null;
  readonly existingSubIssues?: readonly Pick<
    IssueContextDto,
    "repository" | "issueNumber" | "title"
  >[];
}): ParentSplitPlanDto {
  const repository = parentRepository.getValue().toLowerCase(),
    // 記録は番号のみを持つため、別リポジトリの Sub-issue は対象外
    subIssues = existingSubIssues
      .filter((s) => s.repository.getValue().toLowerCase() === repository)
      .sort((a, b) => a.issueNumber.getValue() - b.issueNumber.getValue()),
    linked = new Set(subIssues.map((s) => s.issueNumber.getValue())),
    records = new Map(
      readParentSplitRecords(parentBody).map((r) => [
        r.key.getValue(),
        r.issueNumber,
      ]),
    ),
    used = new Set<number>(),
    toCreate: ParentSplitUnitDto[] = [],
    toLink: ParentSplitMatchDto[] = [],
    skipped: ParentSplitMatchDto[] = [],
    unrecorded: ParentSplitUnitDto[] = [];
  for (const unit of units) {
    const issueNumber = records.get(unit.key.getValue());
    if (!issueNumber) {
      unrecorded.push(unit);
      continue;
    }
    used.add(issueNumber.getValue());
    (linked.has(issueNumber.getValue()) ? skipped : toLink).push({
      unit,
      issueNumber,
    });
  }
  for (const unit of unrecorded) {
    const title = unit.title.getValue().trim(),
      match = subIssues.find(
        (s) =>
          !used.has(s.issueNumber.getValue()) &&
          s.title.getValue().trim() === title,
      );
    if (!match) {
      toCreate.push(unit);
      continue;
    }
    used.add(match.issueNumber.getValue());
    skipped.push({ unit, issueNumber: match.issueNumber });
  }
  return { toCreate, toLink, skipped };
}
