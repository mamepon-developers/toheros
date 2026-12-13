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

const normalizeBranchRef = (branch: BranchName | string): string => {
  const raw = typeof branch === "string" ? branch.trim() : branch.getValue();
  return raw.startsWith("refs/heads/") ? raw.slice("refs/heads/".length) : raw;
};

@injectable()
export class VersionLogic implements IVersionLogic {
  private parseSemVer(raw: SemVerVo | string): SemVerVo {
    const vo = raw instanceof SemVerVo ? raw : new SemVerVo(raw);
    if (!vo.isValid()) throw new Error(`Invalid SemVer: ${String(raw)}`);
    return new SemVerVo(vo.toPlainString());
  }

  private parsePattern(raw?: TagBranchPatternVo | string): TagBranchPatternVo {
    if (raw === undefined) return TagBranchPatternVo.default();
    const vo =
      raw instanceof TagBranchPatternVo
        ? raw
        : new TagBranchPatternVo(
            typeof raw === "string" ? raw.trim() : String(raw),
          );
    if (!vo.isValid())
      throw new Error(`Invalid tag branch pattern: ${String(raw)}`);
    return vo;
  }

  extractLatestSemVer(tags: readonly string[]): SemVerVo {
    const latest = collectValidSemVers(tags).reduce<SemVerVo | null>(
      (best, cur) => (best === null || cur.compareTo(best) > 0 ? cur : best),
      null,
    );
    return new SemVerVo(latest ? latest.toPlainString() : INITIAL_SEMVER);
  }

  resolveVersionBump(
    raw?: VersionBumpVo | VersionBumpValue | string | null,
  ): VersionBumpVo {
    if (raw instanceof VersionBumpVo) {
      return raw.isValid() ? raw : VersionBumpVo.fromValue(undefined);
    }
    if (typeof raw !== "string") return VersionBumpVo.fromValue(undefined);
    const normalized = raw.trim().toLowerCase();
    return normalized.startsWith(LABEL_PREFIX_VERSION)
      ? VersionBumpVo.fromLabel(normalized)
      : VersionBumpVo.fromValue(normalized);
  }

  resolveVersionBumpFromLabels(
    labels: readonly (LabelName | string)[],
  ): VersionBumpVo {
    let resolved: VersionBumpVo | null = null;
    for (const label of labels) {
      const text = (typeof label === "string" ? label : label.getValue())
        .trim()
        .toLowerCase();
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
    baseVersion: SemVerVo | string,
    bump?: VersionBumpVo | VersionBumpValue | string | null,
    existingTags: readonly string[] = [],
  ): SemVerVo {
    const base = this.parseSemVer(baseVersion);
    const resolvedBump = this.resolveVersionBump(bump);
    const released = new Set(
      collectValidSemVers(existingTags).map((v) => v.toPlainString()),
    );
    let next = base.bump(resolvedBump);
    while (released.has(next.toPlainString())) next = next.bump(resolvedBump);
    return next;
  }

  resolveTagBranch(input: ResolveTagBranchInput): TagBranchDecision {
    const patternVo = this.parsePattern(input.pattern);
    const baseVersion =
      input.baseVersion !== undefined && input.baseVersion !== null
        ? this.parseSemVer(input.baseVersion)
        : this.extractLatestSemVer(input.tags);
    const bump = this.resolveVersionBump(input.bump);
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
