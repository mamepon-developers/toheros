import { injectable } from "inversify";
import { LABEL_PREFIX_VERSION } from "../../../core/entities/constants/index.ts";
import {
  BranchName,
  type LabelName,
  SemVerVo,
  TagBranchPatternVo,
  VERSION_BUMP_VALUES,
  type VersionBumpValue,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import type {
  IVersionLogic,
  ResolveTagBranchInput,
  TagBranchDecision,
} from "../interfaces/IVersionLogic.ts";

const INITIAL_SEMVER = "0.0.0";

const collectValidSemVers = (tags: readonly string[]): SemVerVo[] =>
  tags
    .filter((t): t is string => typeof t === "string")
    .map((t) => new SemVerVo(t))
    .filter((vo) => vo.isValid());

const normalizeBranchRef = (branch: BranchName): string => {
  const raw = branch.getValue().trim();
  return raw.startsWith("refs/heads/") ? raw.slice("refs/heads/".length) : raw;
};

@injectable()
export class VersionLogic implements IVersionLogic {
  private ensureValidSemVer(vo: SemVerVo): SemVerVo {
    if (!vo.isValid()) throw new Error(`Invalid SemVer: ${String(vo)}`);
    return new SemVerVo(vo.toPlainString());
  }

  private ensureValidPattern(
    vo?: TagBranchPatternVo | null,
  ): TagBranchPatternVo {
    if (vo === undefined || vo === null) return TagBranchPatternVo.default();
    if (!vo.isValid())
      throw new Error(`Invalid tag branch pattern: ${String(vo)}`);
    return vo;
  }

  extractLatestSemVer(tags: readonly string[]): SemVerVo {
    const latest = collectValidSemVers(tags).reduce<SemVerVo | null>(
      (best, cur) => (best === null || cur.compareTo(best) > 0 ? cur : best),
      null,
    );
    return new SemVerVo(latest ? latest.toPlainString() : INITIAL_SEMVER);
  }

  resolveVersionBump(raw?: string | null): VersionBumpVo {
    if (typeof raw !== "string") return VersionBumpVo.fromValue(undefined);
    const normalized = raw.trim().toLowerCase();
    return normalized.startsWith(LABEL_PREFIX_VERSION)
      ? VersionBumpVo.fromLabel(normalized)
      : VersionBumpVo.fromValue(normalized);
  }

  resolveVersionBumpFromLabels(labels: readonly LabelName[]): VersionBumpVo {
    let resolved: VersionBumpVo | null = null;
    for (const label of labels) {
      const text = label.getValue().trim().toLowerCase();
      if (!text.startsWith(LABEL_PREFIX_VERSION)) continue;
      const suffix = text.slice(LABEL_PREFIX_VERSION.length);
      if (!(VERSION_BUMP_VALUES as readonly string[]).includes(suffix))
        continue;
      const vo = new VersionBumpVo(suffix as VersionBumpValue);
      resolved = resolved ? resolved.max(vo) : vo;
    }
    return resolved ?? VersionBumpVo.fromValue(undefined);
  }

  calculateNextVersion(
    baseVersion: SemVerVo,
    bump?: VersionBumpVo | null,
    existingTags: readonly string[] = [],
  ): SemVerVo {
    const base = this.ensureValidSemVer(baseVersion);
    const resolvedBump = bump?.isValid()
      ? bump
      : VersionBumpVo.fromValue(undefined);
    const released = new Set(
      collectValidSemVers(existingTags).map((v) => v.toPlainString()),
    );
    let next = base.bump(resolvedBump);
    while (released.has(next.toPlainString())) next = next.bump(resolvedBump);
    return next;
  }

  resolveTagBranch(input: ResolveTagBranchInput): TagBranchDecision {
    const patternVo = this.ensureValidPattern(input.pattern);
    const baseVersion =
      input.baseVersion !== undefined && input.baseVersion !== null
        ? this.ensureValidSemVer(input.baseVersion)
        : this.extractLatestSemVer(input.tags);
    const bump = input.bump?.isValid()
      ? input.bump
      : VersionBumpVo.fromValue(undefined);
    const version = this.calculateNextVersion(baseVersion, bump, input.tags);
    const branch = new BranchName(patternVo.expand(version.toPlainString()));
    if (!branch.isValid()) {
      throw new Error(`Expanded tag branch name is invalid: ${String(branch)}`);
    }
    const existing = new Set(
      (input.existingBranches ?? []).map(normalizeBranchRef),
    );
    const exists = input.targetBranchExists ?? existing.has(branch.getValue());
    return {
      action: exists ? "reuse" : "create",
      branch,
      version,
      baseVersion,
      bump,
      shouldCreate: !exists,
    };
  }
}
