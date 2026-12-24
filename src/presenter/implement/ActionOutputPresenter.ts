import { appendFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import { TextVo, ValueObject } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IActionOutputPresenter } from "../interfaces/IActionOutputPresenter.ts";

@injectable()
export class ActionOutputPresenter implements IActionOutputPresenter {
  constructor(
    @inject(DI_TYPES.ActionOutputPath)
    @optional()
    private readonly defaultOutputPath?: string,
  ) {}
  formatOutputs(
    outputs: Readonly<Record<string, ValueObject<string> | string>>,
  ): string {
    const e = Object.entries(outputs);
    return e.length === 0
      ? ""
      : `${e
          .map(([k, raw]) => {
            const v = raw instanceof ValueObject ? raw.getValue() : String(raw);
            return v.includes("\n")
              ? `${k}<<__TOHEROS_EOF__\n${v}\n__TOHEROS_EOF__`
              : `${k}=${v}`;
          })
          .join("\n")}\n`;
  }
  writeOutputs(
    outputs: Readonly<Record<string, ValueObject<string> | string>>,
    outputFilePath?: TextVo | string,
  ): void {
    const pathStr =
      outputFilePath instanceof TextVo
        ? outputFilePath.getValue()
        : outputFilePath;
    const t = (pathStr ?? this.defaultOutputPath ?? "").trim(),
      f = this.formatOutputs(outputs);
    if (t && f) appendFileSync(t, f, "utf8");
  }
  writeStepSummary(
    markdown: ValueObject<string> | string,
    summaryFilePath?: TextVo | string | null,
  ): void {
    const pathStr =
        summaryFilePath instanceof TextVo
          ? summaryFilePath.getValue()
          : (summaryFilePath ?? ""),
      text =
        markdown instanceof ValueObject
          ? markdown.getValue()
          : String(markdown),
      target = pathStr.trim();
    if (target && text) appendFileSync(target, text, "utf8");
  }
}
