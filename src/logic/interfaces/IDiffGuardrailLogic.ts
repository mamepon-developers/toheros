import type {
  DiffFileStatDto,
  GuardrailEvaluationDto,
  GuardrailsConfigDto,
} from "../../../core/entities/dto/index.ts";
import type {
  FlagVo,
  Gate1ConfigPlain,
  Gate1ConfigVo,
  Gate2ConfigPlain,
  Gate2ConfigVo,
  Gate3ConfigPlain,
  Gate3ConfigVo,
  PositiveIntVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";

export type DiffGuardrailLimitInput = PositiveIntVo | number | null;
export type EvaluateDiffGuardrailsInput = {
  readonly numstatOutput: string;
  readonly rawDiffOutput?: string;
  readonly guardrails?:
    | GuardrailsConfigDto
    | {
        readonly gate1?: Gate1ConfigVo | Partial<Gate1ConfigPlain>;
        readonly gate2?:
          | Gate2ConfigVo
          | Partial<Gate2ConfigPlain>
          | {
              readonly maxChangedFiles?: DiffGuardrailLimitInput;
              readonly maxChangedLines?: DiffGuardrailLimitInput;
            };
        readonly gate3?: Gate3ConfigVo | Partial<Gate3ConfigPlain>;
        readonly maxChangedFiles?: DiffGuardrailLimitInput;
        readonly maxChangedLines?: DiffGuardrailLimitInput;
        readonly maxReviewIterations?: PositiveIntVo | number;
        readonly autoRebaseOnConflict?: FlagVo | boolean;
        readonly protectedGlobs?: readonly (TextVo | string)[];
        readonly testDirs?: readonly (TextVo | string)[];
        readonly forbidTestDeletion?: FlagVo | boolean;
      };
};

export interface IDiffGuardrailLogic {
  globToRegExp(glob: string): RegExp;
  matchesAnyGlob(
    filePath: string,
    globs: readonly (TextVo | string)[],
  ): readonly string[];
  /** `candidate_paths` のうち `protectedGlobs` に一致するパスを返す。 */
  findProtectedCandidatePaths(
    candidatePaths: readonly string[],
    protectedGlobs: readonly (TextVo | string)[],
  ): readonly string[];
  isTestPath(filePath: string, testDirs: readonly (TextVo | string)[]): boolean;
  parseNumstat(numstatOutput: string): readonly DiffFileStatDto[];
  detectTestDeletions(rawDiffOutput: string): readonly string[];
  evaluate(input: EvaluateDiffGuardrailsInput): GuardrailEvaluationDto;
}
