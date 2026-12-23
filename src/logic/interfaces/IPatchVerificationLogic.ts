import type {
  GuardrailsConfigDto,
  PatchArtifactDto,
  PatchSecretFindingDto,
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
  /**
   * true の場合、他のハード違反が併存しない `protectedGlobs` 一致を fail にせず
   * `PatchVerificationDto.metaPathMatches` / `blockedExecutionPaths` / `secretFindings` として分類する。
   */
  readonly allowProtectedMetaPaths?: boolean;
};

export interface IPatchVerificationLogic {
  /** パッチ本文から変更対象パス（rename/copy は移動元・移動先の両方）を抽出する */
  extractPaths(patch: string): readonly string[];
  /** CI やビルドの実行内容を定義するパス（push 対象外）であるかを判定する */
  isExecutionDefinitionPath?(filePath: string): boolean;
  /** パッチの追加行から秘密鍵ヘッダーや代表的なトークン形式を検出する（値そのものは返さない） */
  detectAddedLineSecrets?(patch: string): readonly PatchSecretFindingDto[];
  /** 信頼できない成果物を検証し、違反があれば fail を返す */
  verify(input: VerifyPatchInput): LogicResult<PatchVerificationDto>;
}
