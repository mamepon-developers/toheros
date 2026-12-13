import type {
  GuardrailsConfigDto,
  PatchArtifactDto,
  PatchVerificationDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  CommitSha,
  PositiveIntVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";

export type PatchGuardrailOverrides = {
  readonly protectedGlobs?: readonly (TextVo | string)[];
  readonly testDirs?: readonly (TextVo | string)[];
  readonly maxChangedFiles?: PositiveIntVo | number | null;
  readonly maxChangedLines?: PositiveIntVo | number | null;
  readonly gate2?: {
    readonly maxChangedFiles?: PositiveIntVo | number | null;
    readonly maxChangedLines?: PositiveIntVo | number | null;
  };
};

/** `verify` の境界引数（信頼できない入力を含むため DTO ではない）。 */
export type VerifyPatchInput = {
  readonly expectedBaseSha: CommitSha;
  readonly artifact: PatchArtifactDto;
  /** 信頼できない結果 JSON（パース済みの unknown または ThinkResultDto） */
  readonly thinkResult: unknown;
  readonly guardrails?: GuardrailsConfigDto | PatchGuardrailOverrides;
};

export interface IPatchVerificationLogic {
  /** パッチ本文から変更対象パス（rename/copy は移動元・移動先の両方）を抽出する */
  extractPaths(patch: string): readonly string[];
  /** 信頼できない成果物を検証し、違反があれば fail を返す */
  verify(input: VerifyPatchInput): LogicResult<PatchVerificationDto>;
}
