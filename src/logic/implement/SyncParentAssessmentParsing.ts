import {
  RISK_LEVEL_VALUES,
  type RiskLevelValue,
} from "../../../core/entities/vo/index.ts";
import { scanParentBody } from "./ParentSplitParsing.ts";

const TABLE_ROW_RE = /^ {0,3}\|(.*)$/;
const SEPARATOR_CELL_RE = /^:?-+:?$/;

function splitRow(line: string): readonly string[] | null {
  const inner = TABLE_ROW_RE.exec(line)?.[1];
  if (inner === undefined) return null;
  return inner
    .trimEnd()
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function toRiskLevel(cell: string | undefined): RiskLevelValue | null {
  const text = (cell ?? "").replace(/[*_`]/g, "").trim().toLowerCase();
  return RISK_LEVEL_VALUES.find((v) => v.toLowerCase() === text) ?? null;
}

/**
 * 本文の最初のリスク評価表から Impact / Severity を読み取る。
 * HTML コメントとコードブロック内の表は対象外。
 */
export function parseRiskTable(body: string): {
  readonly impact: RiskLevelValue | null;
  readonly severity: RiskLevelValue | null;
} {
  const lines = scanParentBody(body).parsed.map((l) =>
    l.structural ? l.text : "",
  );
  for (let i = 0; i + 2 < lines.length; i++) {
    const header = splitRow(lines[i] ?? "");
    if (!header) continue;
    const impactAt = header.findIndex((c) => /impact/i.test(c)),
      severityAt = header.findIndex((c) => /severity/i.test(c));
    if (impactAt < 0 || severityAt < 0) continue;
    const separator = splitRow(lines[i + 1] ?? "");
    if (!separator?.every((c) => SEPARATOR_CELL_RE.test(c))) continue;
    const values = splitRow(lines[i + 2] ?? "");
    if (!values) continue;
    return {
      impact: toRiskLevel(values[impactAt]),
      severity: toRiskLevel(values[severityAt]),
    };
  }
  return { impact: null, severity: null };
}
