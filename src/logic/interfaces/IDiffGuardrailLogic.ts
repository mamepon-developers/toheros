import type {
  DiffFileStatDto,
  GuardrailEvaluationDto,
} from "../../../core/entities/dto/index.ts";
import type {
  FlagVo,
  PositiveIntVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";

export type DiffGuardrailLimitInput = PositiveIntVo | null;

export type EvaluateDiffGuardrailsInput = {
  readonly numstatOutput: string;
  readonly rawDiffOutput?: string;
  readonly guardrails?: {
    readonly gate2?: {
      readonly maxChangedFiles?: DiffGuardrailLimitInput;
      readonly maxChangedLines?: DiffGuardrailLimitInput;
    };
    readonly maxChangedFiles?: DiffGuardrailLimitInput;
    readonly maxChangedLines?: DiffGuardrailLimitInput;
    readonly protectedGlobs?: readonly TextVo[];
    readonly testDirs?: readonly TextVo[];
    readonly forbidTestDeletion?: FlagVo;
  };
};

export interface IDiffGuardrailLogic {
  globToRegExp(glob: string): RegExp;
  matchesAnyGlob(filePath: string, globs: readonly TextVo[]): readonly string[];
  /** `candidate_paths` のうち `protectedGlobs` に一致するパスを返す。 */
  findProtectedCandidatePaths(
    candidatePaths: readonly string[],
    protectedGlobs: readonly TextVo[],
  ): readonly string[];
  isTestPath(filePath: string, testDirs: readonly TextVo[]): boolean;
  parseNumstat(numstatOutput: string): readonly DiffFileStatDto[];
  detectTestDeletions(rawDiffOutput: string): readonly string[];
  evaluate(input: EvaluateDiffGuardrailsInput): GuardrailEvaluationDto;
}
