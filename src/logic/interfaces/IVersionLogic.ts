import type {
  BranchName,
  LabelName,
  SemVerVo,
  TagBranchPatternVo,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";

export type TagBranchAction = "reuse" | "create";

export interface ResolveTagBranchInput {
  readonly tags: readonly string[];
  readonly bump?: VersionBumpVo | null;
  readonly existingBranches?: readonly BranchName[];
  readonly targetBranchExists?: boolean;
  readonly pattern?: TagBranchPatternVo | null;
  readonly baseVersion?: SemVerVo | null;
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
  resolveVersionBump(raw?: string | null): VersionBumpVo;
  resolveVersionBumpFromLabels(labels: readonly LabelName[]): VersionBumpVo;
  calculateNextVersion(
    baseVersion: SemVerVo,
    bump?: VersionBumpVo | null,
    existingTags?: readonly string[],
  ): SemVerVo;
  resolveTagBranch(input: ResolveTagBranchInput): TagBranchDecision;
}
