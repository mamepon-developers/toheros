import { StructVo } from "./StructVo.ts";
import { TextVo } from "./TextVo.ts";
import { ValueObject } from "./ValueObject.ts";

/** プロセス終了コード VO。安全な整数（負数・0・正数）のみ許可する。 */
export class ExitCodeVo extends ValueObject<number> {
  protected validator(value: number): boolean {
    return typeof value === "number" && Number.isSafeInteger(value);
  }
}

export type TemplateVariablesPlain = Readonly<
  Record<string, string | number | boolean | null | undefined>
>;

/** プロンプト／テンプレート展開変数の不変マップ VO。各値は文字列化して {@link TextVo} として保持する。 */
export class TemplateVariablesVo extends StructVo<
  Readonly<Record<string, TextVo>>
> {
  static fromPlain(plain: TemplateVariablesPlain): TemplateVariablesVo {
    const members: Record<string, TextVo> = {};
    for (const [key, val] of Object.entries(plain)) {
      members[key] = new TextVo(String(val ?? ""));
    }
    return new TemplateVariablesVo(members);
  }

  get(key: string): TextVo | undefined {
    return this.value[key];
  }

  toPlain(): Readonly<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const [key, val] of Object.entries(this.value)) {
      out[key] = val.getValue();
    }
    return out;
  }
}
