import type { TextVo, ValueObject } from "../../../core/entities/vo/index.ts";

export interface IActionOutputPresenter {
  formatOutputs(
    outputs: Readonly<Record<string, ValueObject<string> | string>>,
  ): string;
  writeOutputs(
    outputs: Readonly<Record<string, ValueObject<string> | string>>,
    outputFilePath?: TextVo | string,
  ): void;
  writeStepSummary?(
    markdown: ValueObject<string> | string,
    summaryFilePath?: TextVo | string | null,
  ): void;
}
