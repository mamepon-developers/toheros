import { inject, injectable } from "inversify";
import type { TextVo } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../interfaces/IDiffGuardrailLogic.ts";
import type { IProtectedPathLogic } from "../interfaces/IProtectedPathLogic.ts";

@injectable()
export class ProtectedPathLogic implements IProtectedPathLogic {
  constructor(
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
  ) {}
  findProtectedPathChanges(
    nameOnlyDiffOutput: string,
    protectedGlobs: readonly (TextVo | string)[],
  ): readonly string[] {
    return String(nameOnlyDiffOutput ?? "")
      .split("\n")
      .map((f) => f.trim())
      .filter(
        (f) =>
          f !== "" &&
          this.diffGuardrailLogic.matchesAnyGlob(f, protectedGlobs).length > 0,
      );
  }
}
