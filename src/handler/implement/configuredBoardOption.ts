import { getMessages } from "../../../core/entities/constants/index.ts";
import type { BoardConfigDto } from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import {
  toLabelNameList,
  toOptionalTextVo,
  toTrimmedTextVoList,
} from "../../../core/entities/utility/index.ts";
import {
  LabelName,
  RISK_LEVEL_VALUES,
  type RiskImpact,
  type RiskLevelValue,
  type RiskSeverity,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type {
  IRiskLogic,
  RiskElevationResolution,
} from "../../logic/interfaces/IRiskLogic.ts";

/**
 * Projects v2 ボード（owner または projectNumber）が設定されている場合のみ
 * `syncIssueLabels` へ `board` オプションを渡す（案 B: Handler 内インプロセス同期）。
 */
export function configuredBoardOption(
  board?: BoardConfigDto | null,
): { readonly board: BoardConfigDto } | Record<string, never> {
  if (
    board &&
    (board.projectNumber !== null || board.owner.getValue().trim() !== "")
  ) {
    return { board };
  }
  return {};
}

const pickLabelLevel = (
  set: ReadonlySet<string>,
  prefix: "impact" | "severity",
): RiskLevelValue | null =>
  set.has(`${prefix}:high`)
    ? "High"
    : set.has(`${prefix}:medium`)
      ? "Medium"
      : set.has(`${prefix}:low`)
        ? "Low"
        : null;

/** Decide の推定リスクを現在のラベルに対して引き上げ方向にのみ解決する。 */
export function resolveUpwardRiskUpdate(input: {
  readonly riskLogic?: IRiskLogic;
  readonly currentLabels: readonly (LabelName | string)[];
  readonly decidedImpact?: RiskImpact | null;
  readonly decidedSeverity?: RiskSeverity | null;
  readonly reason?: TextVo | string | null;
  readonly candidatePaths?: readonly (TextVo | string)[];
  readonly locale: SupportedLocale;
}): RiskElevationResolution {
  if (input.riskLogic) {
    return input.riskLogic.resolveRiskElevation({
      currentLabels: toLabelNameList(input.currentLabels),
      decidedImpact: input.decidedImpact,
      decidedSeverity: input.decidedSeverity,
      reason: toOptionalTextVo(input.reason),
      candidatePaths: toTrimmedTextVoList(input.candidatePaths),
      locale: input.locale,
    });
  }
  const msg = getMessages(input.locale),
    set = new Set(
      input.currentLabels.map((l) =>
        (l instanceof LabelName ? l.getValue() : String(l))
          .trim()
          .toLowerCase(),
      ),
    ),
    curImp = pickLabelLevel(set, "impact"),
    curSev = pickLabelLevel(set, "severity"),
    higher = (cur: RiskLevelValue | null, dec: RiskLevelValue): boolean =>
      cur === null ||
      RISK_LEVEL_VALUES.indexOf(dec) > RISK_LEVEL_VALUES.indexOf(cur),
    nextImpact =
      input.decidedImpact && higher(curImp, input.decidedImpact.getValue())
        ? input.decidedImpact
        : null,
    nextSeverity =
      input.decidedSeverity && higher(curSev, input.decidedSeverity.getValue())
        ? input.decidedSeverity
        : null;
  if (!nextImpact && !nextSeverity) {
    return { elevated: false, impact: null, severity: null, comment: null };
  }
  const changes: string[] = [];
  if (nextImpact)
    changes.push(
      `Impact: \`${curImp ?? msg.none}\` → \`${nextImpact.getValue()}\``,
    );
  if (nextSeverity)
    changes.push(
      `Severity: \`${curSev ?? msg.none}\` → \`${nextSeverity.getValue()}\``,
    );
  const reasonStr = (
      input.reason instanceof TextVo
        ? input.reason.getValue()
        : String(input.reason ?? "")
    ).trim(),
    paths = (input.candidatePaths ?? [])
      .map((p) => (p instanceof TextVo ? p.getValue() : String(p)).trim())
      .filter(Boolean),
    details = [
      ...(reasonStr ? [reasonStr] : []),
      ...(paths.length > 0 ? [paths.map((p) => `\`${p}\``).join(", ")] : []),
    ];
  return {
    elevated: true,
    impact: nextImpact,
    severity: nextSeverity,
    comment: msg.decisionRiskElevatedComment(
      changes.join(" / "),
      details.join("\n"),
    ),
  };
}
