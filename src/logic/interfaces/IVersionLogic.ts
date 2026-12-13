import type {
  BranchName,
  LabelName,
  SemVerVo,
  TagBranchPatternVo,
  VersionBumpValue,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";

export type TagBranchAction = "reuse" | "create";

export interface ResolveTagBranchInput {
  readonly tags: readonly string[];
  readonly bump?: VersionBumpVo | VersionBumpValue | string | null;
  readonly existingBranches?: readonly (BranchName | string)[];
  readonly targetBranchExists?: boolean;
  readonly pattern?: TagBranchPatternVo | string;
  readonly baseVersion?: SemVerVo | string | null;
}

export interface TagBranchDecision {
  readonly action: TagBranchAction;
  readonly branch: BranchName;
  readonly version: SemVerVo;
  readonly baseVersion: SemVerVo;
  readonly bump: VersionBumpVo;
  readonly shouldCreate: boolean;
}

export interface IVersionLogic {
  extractLatestSemVer(tags: readonly string[]): SemVerVo;
  resolveVersionBump(
    raw?: VersionBumpVo | VersionBumpValue | string | null,
  ): VersionBumpVo;
  resolveVersionBumpFromLabels(
    labels: readonly (LabelName | string)[],
  ): VersionBumpVo;
  calculateNextVersion(
    baseVersion: SemVerVo | string,
    bump?: VersionBumpVo | VersionBumpValue | string | null,
    existingTags?: readonly string[],
  ): SemVerVo;
  resolveTagBranch(input: ResolveTagBranchInput): TagBranchDecision;
}
