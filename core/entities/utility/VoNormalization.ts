import { DEFAULT_AI_LABEL } from "../constants/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchName,
  BranchPatternVo,
  ClientActorTypeVo,
  CountVo,
  FlagVo,
  HeadCiStateVo,
  IssueNumber,
  ItemStateVo,
  LabelName,
  PositiveIntVo,
  PullRequestNumber,
  RepositoryHierarchyRoleVo,
  RepositorySlug,
  RiskFloorVo,
  RiskMatrixVo,
  SemVerVo,
  TagBranchPatternVo,
  TextVo,
  TitleVo,
  VersionBumpVo,
} from "../vo/index.ts";

const ZERO_COUNT = new CountVo(0);
const TRUE_FLAG = new FlagVo(true);
const FALSE_FLAG = new FlagVo(false);
const EMPTY_TEXT = new TextVo("");
const EMPTY_BODY = new BodyVo("");

/**
 * 正整数上限（`1` 以上 `Number.MAX_SAFE_INTEGER` 以下の安全整数）への境界正規化。
 * それ以外（`null`・`undefined`・`0`・負数・非整数・`NaN`・`Infinity`・安全整数超過・非数値）は `null` に統一する。
 */
export function toPositiveIntVoOrNull(raw: unknown): PositiveIntVo | null {
  if (raw instanceof PositiveIntVo) {
    return raw.isValid() ? raw : null;
  }
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 1
    ? new PositiveIntVo(raw)
    : null;
}

/**
 * optional な件数・非負整数（`0` 以上 `Number.MAX_SAFE_INTEGER` 以下の安全整数）への境界正規化。
 * 不正値・未指定はすべて `null` に統一する。
 */
export function toCountVoOrNull(raw: unknown): CountVo | null {
  if (raw instanceof CountVo) {
    return raw.isValid() ? raw : null;
  }
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0
    ? new CountVo(raw)
    : null;
}

/**
 * 必須の件数・非負整数（`0` 以上の安全整数）への境界正規化。
 * 不正値・未指定はすべて `new CountVo(0)` に統一する。
 */
export function toCountVo(raw: unknown): CountVo {
  return toCountVoOrNull(raw) ?? ZERO_COUNT;
}

/**
 * 真偽値フラグ（`FlagVo`）の境界正規化。
 * `boolean`（または有効な `FlagVo`）はその値を保持し、`null` / `undefined`（および非 boolean）は
 * 各フラグのスキーマ既定値 `defaultValue` に確定させる。
 */
export function toFlagVo(raw: unknown, defaultValue: boolean): FlagVo {
  if (raw instanceof FlagVo && raw.isValid()) {
    return raw;
  }
  const resolved = typeof raw === "boolean" ? raw : defaultValue;
  return resolved ? TRUE_FLAG : FALSE_FLAG;
}

/**
 * 必須テキスト（`TextVo`）の境界正規化。
 * `null` / `undefined`（および非文字列）は空文字 `""` の `TextVo` に統一する。
 */
export function toTextVo(raw: unknown): TextVo {
  if (raw instanceof TextVo && raw.isValid()) {
    return raw;
  }
  return typeof raw === "string" ? new TextVo(raw) : EMPTY_TEXT;
}

/**
 * optional / nullable なテキスト（`TextVo | null`）の境界正規化。
 * `null` / `undefined`（および非文字列）は `null` にする。
 */
export function toOptionalTextVo(raw: unknown): TextVo | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof TextVo) {
    return raw.isValid() ? raw : null;
  }
  return typeof raw === "string" ? new TextVo(raw) : null;
}

/**
 * 必須本文（`BodyVo`）の境界正規化。
 * `null` / `undefined`（および非文字列）は空文字 `""` の `BodyVo` に統一する。
 */
export function toBodyVo(raw: unknown): BodyVo {
  if (raw instanceof BodyVo && raw.isValid()) {
    return raw;
  }
  return typeof raw === "string" ? new BodyVo(raw) : EMPTY_BODY;
}

/**
 * optional / nullable な本文（`BodyVo | null`）の境界正規化。
 * `null` / `undefined`（および非文字列）は `null` にする。
 */
export function toOptionalBodyVo(raw: unknown): BodyVo | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof BodyVo) {
    return raw.isValid() ? raw : null;
  }
  return typeof raw === "string" ? new BodyVo(raw) : null;
}

/**
 * optional なタイトル（`TitleVo | null`）の境界正規化。
 * 前後空白を `trim()` し、空・未指定・非文字列は `null` にする。
 */
export function toOptionalTitleVo(raw: unknown): TitleVo | null {
  const str =
    raw instanceof TitleVo || raw instanceof TextVo
      ? raw.getValue()
      : typeof raw === "string"
        ? raw
        : "";
  const trimmed = str.trim();
  return trimmed ? new TitleVo(trimmed) : null;
}

/**
 * optional なラベル名（`LabelName | null`）の境界正規化。
 * `trim()` 後に空文字・未指定・非文字列の場合は `null` を返す。
 */
export function toOptionalLabelName(raw: unknown): LabelName | null {
  if (raw instanceof LabelName) {
    const trimmed = raw.getValue().trim();
    if (!trimmed) return null;
    return trimmed === raw.getValue() ? raw : new LabelName(trimmed);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed ? new LabelName(trimmed) : null;
  }
  return null;
}

/**
 * 既定値付きラベル名（`LabelName`）の境界正規化。
 * `null` / `undefined` / 空文字の場合は `fallback`（既定 `DEFAULT_AI_LABEL`）の `LabelName` を返す。
 */
export function toLabelNameOrDefault(
  raw: unknown,
  fallback: string = DEFAULT_AI_LABEL,
): LabelName {
  return (
    toOptionalLabelName(raw) ??
    new LabelName(fallback.trim() || DEFAULT_AI_LABEL)
  );
}

/**
 * ラベル配列の境界正規化。各要素を `trim()` し、空文字要素を除外した `LabelName` 配列にする。
 */
export function toLabelNameList(raw: unknown): readonly LabelName[] {
  if (!Array.isArray(raw)) return [];
  const out: LabelName[] = [];
  for (const item of raw) {
    const vo = toOptionalLabelName(item);
    if (vo !== null) out.push(vo);
  }
  return out;
}

/**
 * glob・パス・自由文字列配列の境界正規化。各要素を `trim()` し、空文字要素を除外した `TextVo` 配列にする。
 */
export function toTrimmedTextVoList(raw: unknown): readonly TextVo[] {
  if (!Array.isArray(raw)) return [];
  const out: TextVo[] = [];
  for (const item of raw) {
    const str =
      item instanceof TextVo
        ? item.getValue()
        : typeof item === "string"
          ? item
          : "";
    const trimmed = str.trim();
    if (trimmed !== "") out.push(new TextVo(trimmed));
  }
  return out;
}

/**
 * optional なリポジトリ識別子（`RepositorySlug | null`）の境界正規化。
 * `trim()` 後に `owner/repo` 形式を満たすもののみ `RepositorySlug` とし、不正値・未指定は `null` にする。
 */
export function toOptionalRepositorySlug(raw: unknown): RepositorySlug | null {
  const str =
    raw instanceof RepositorySlug
      ? raw.getValue()
      : typeof raw === "string"
        ? raw
        : "";
  const trimmed = str.trim();
  if (!trimmed) return null;
  const vo =
    raw instanceof RepositorySlug && trimmed === raw.getValue()
      ? raw
      : new RepositorySlug(trimmed);
  return vo.isValid() ? vo : null;
}

/**
 * リポジトリ識別子配列の境界正規化。各要素を `trim()` し、有効な `RepositorySlug` のみ残す。
 */
export function toRepositorySlugList(raw: unknown): readonly RepositorySlug[] {
  if (!Array.isArray(raw)) return [];
  const out: RepositorySlug[] = [];
  for (const item of raw) {
    const vo = toOptionalRepositorySlug(item);
    if (vo !== null) out.push(vo);
  }
  return out;
}

/**
 * optional なブランチ名（`BranchName | null`）の境界正規化。
 */
export function toOptionalBranchName(raw: unknown): BranchName | null {
  if (raw instanceof BranchName) {
    return raw.isValid() ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const vo = new BranchName(trimmed);
    return vo.isValid() ? vo : null;
  }
  return null;
}

/**
 * ブランチ名配列の境界正規化。各要素を `trim()` し、有効な `BranchName` のみ残す。
 */
export function toBranchNameList(raw: unknown): readonly BranchName[] {
  if (!Array.isArray(raw)) return [];
  const out: BranchName[] = [];
  for (const item of raw) {
    const vo = toOptionalBranchName(item);
    if (vo !== null) out.push(vo);
  }
  return out;
}

/**
 * optional な Issue 番号（`IssueNumber | null`）の境界正規化。
 */
export function toOptionalIssueNumber(raw: unknown): IssueNumber | null {
  if (raw instanceof IssueNumber) {
    return raw.isValid() ? raw : null;
  }
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 1
    ? new IssueNumber(raw)
    : null;
}

/**
 * optional な Pull Request 番号（`PullRequestNumber | null`）の境界正規化。
 */
export function toOptionalPullRequestNumber(
  raw: unknown,
): PullRequestNumber | null {
  if (raw instanceof PullRequestNumber) {
    return raw.isValid() ? raw : null;
  }
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 1
    ? new PullRequestNumber(raw)
    : null;
}

/**
 * Issue / PR 開閉状態（`ItemStateVo`）の境界正規化。
 * `"closed"` / `"merged"`（大文字小文字・前後空白無視）は `Closed`、`"open"` は `Open`、それ以外は `fallback`（既定 `Open`）。
 */
export function toItemStateVo(
  raw: unknown,
  fallback: ItemStateVo = ItemStateVo.Open,
): ItemStateVo {
  if (raw instanceof ItemStateVo && raw.isValid()) return raw;
  if (typeof raw === "string") {
    const s = raw.trim().toLowerCase();
    if (s === "closed" || s === "merged") return ItemStateVo.Closed;
    if (s === "open") return ItemStateVo.Open;
  }
  return fallback;
}

/**
 * optional な Issue / PR 開閉状態（`ItemStateVo | null`）の境界正規化。
 */
export function toOptionalItemStateVo(raw: unknown): ItemStateVo | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof ItemStateVo) return raw.isValid() ? raw : null;
  if (typeof raw === "string") {
    const s = raw.trim().toLowerCase();
    if (s === "closed" || s === "merged") return ItemStateVo.Closed;
    if (s === "open") return ItemStateVo.Open;
  }
  return null;
}

/**
 * optional なブランチ名パターン（`BranchPatternVo | null`）の境界正規化。
 */
export function toOptionalBranchPatternVo(
  raw: unknown,
): BranchPatternVo | null {
  if (raw instanceof BranchPatternVo) {
    return raw.isValid() ? raw : null;
  }
  const str =
    raw instanceof TextVo ? raw.getValue() : typeof raw === "string" ? raw : "";
  const trimmed = str.trim();
  if (!trimmed) return null;
  const vo = new BranchPatternVo(trimmed);
  return vo.isValid() ? vo : null;
}

/**
 * optional な tag ブランチ名パターン（`TagBranchPatternVo | null`）の境界正規化。
 */
export function toOptionalTagBranchPatternVo(
  raw: unknown,
): TagBranchPatternVo | null {
  if (raw instanceof TagBranchPatternVo) {
    return raw.isValid() ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const vo = new TagBranchPatternVo(trimmed);
    return vo.isValid() ? vo : null;
  }
  return null;
}

/**
 * optional な SemVer（`SemVerVo | null`）の境界正規化。
 */
export function toOptionalSemVerVo(raw: unknown): SemVerVo | null {
  if (raw instanceof SemVerVo) {
    return raw.isValid() ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const vo = new SemVerVo(trimmed);
    return vo.isValid() ? vo : null;
  }
  return null;
}

/**
 * optional な VersionBump（`VersionBumpVo | null`）の境界正規化。
 * `"version:major"` ラベル形式と `"major"` 値形式の両方を受け付ける。`null` / `undefined` は `null`。
 */
export function toOptionalVersionBumpVo(raw: unknown): VersionBumpVo | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof VersionBumpVo) {
    return raw.isValid() ? raw : VersionBumpVo.fromValue(undefined);
  }
  if (typeof raw === "string") {
    const normalized = raw.trim().toLowerCase();
    return normalized.startsWith("version:")
      ? VersionBumpVo.fromLabel(normalized)
      : VersionBumpVo.fromValue(normalized);
  }
  return VersionBumpVo.fromValue(undefined);
}

/**
 * リポジトリ階層役割（`RepositoryHierarchyRoleVo`）の境界正規化。未指定・不正値は `Child`。
 */
export function toRepositoryHierarchyRoleVo(
  raw: unknown,
  fallback: RepositoryHierarchyRoleVo = RepositoryHierarchyRoleVo.Child,
): RepositoryHierarchyRoleVo {
  if (raw instanceof RepositoryHierarchyRoleVo && raw.isValid()) return raw;
  return RepositoryHierarchyRoleVo.parse(raw) ?? fallback;
}

/**
 * optional な PR head CI 状態（`HeadCiStateVo | null`）の境界正規化。
 */
export function toOptionalHeadCiStateVo(raw: unknown): HeadCiStateVo | null {
  return HeadCiStateVo.fromNullable(raw);
}

/**
 * optional な作成者関連区分（`AuthorAssociationVo | null`）の境界正規化。
 */
export function toOptionalAuthorAssociationVo(
  raw: unknown,
): AuthorAssociationVo | null {
  return AuthorAssociationVo.fromNullable(raw);
}

/**
 * optional なアクター種別（`ClientActorTypeVo | null`）の境界正規化。
 */
export function toOptionalClientActorTypeVo(
  raw: unknown,
): ClientActorTypeVo | null {
  return ClientActorTypeVo.fromNullable(raw);
}

/**
 * optional なリスクマトリクス（`RiskMatrixVo | null`）の境界正規化。
 */
export function toOptionalRiskMatrixVo(raw: unknown): RiskMatrixVo | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof RiskMatrixVo) return raw.isValid() ? raw : null;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const r = raw as Record<string, Record<string, unknown> | undefined>;
    if (r.Low && r.Medium && r.High) {
      return RiskMatrixVo.fromPlain({
        Low: {
          Low: Boolean(r.Low.Low),
          Medium: Boolean(r.Low.Medium),
          High: Boolean(r.Low.High),
        },
        Medium: {
          Low: Boolean(r.Medium.Low),
          Medium: Boolean(r.Medium.Medium),
          High: Boolean(r.Medium.High),
        },
        High: {
          Low: Boolean(r.High.Low),
          Medium: Boolean(r.High.Medium),
          High: Boolean(r.High.High),
        },
      });
    }
  }
  return null;
}

/**
 * パス下限ルール配列（`readonly RiskFloorVo[]`）の境界正規化。
 * 各要素の `globs` は `trim()` 後に空文字要素を除外し、空配列のエントリは除外する。
 */
export function toRiskFloorVoList(raw: unknown): readonly RiskFloorVo[] {
  if (!Array.isArray(raw)) return [];
  const out: RiskFloorVo[] = [];
  for (const item of raw) {
    if (item instanceof RiskFloorVo) {
      const globs = toTrimmedTextVoList(item.globs);
      if (globs.length > 0) {
        out.push(
          new RiskFloorVo({
            globs,
            impact: item.impact,
            severity: item.severity,
          }),
        );
      }
      continue;
    }
    if (typeof item === "object" && item !== null && !Array.isArray(item)) {
      const rec = item as {
        readonly globs?: unknown;
        readonly impact?: unknown;
        readonly severity?: unknown;
      };
      const globs = toTrimmedTextVoList(rec.globs);
      if (globs.length === 0) continue;
      const toLevel = (v: unknown) =>
        v === "Low" || v === "Medium" || v === "High" ? v : "High";
      out.push(
        new RiskFloorVo({
          globs,
          impact: rec.impact === undefined ? "Low" : toLevel(rec.impact),
          severity: rec.severity === undefined ? "Low" : toLevel(rec.severity),
        }),
      );
    }
  }
  return out;
}
