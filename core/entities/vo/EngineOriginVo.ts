import { ValueObject } from "./ValueObject.ts";

const ENGINE_REF_PATTERN = /^refs\/(?:heads|tags)\/[^\s@]+$/;

/** エンジンの参照（`refs/heads/*` または `refs/tags/*`）。 */
export class EngineRef extends ValueObject<string> {
  /** ブランチ参照（可変参照）かどうか。 */
  isMutable(): boolean {
    return this.value.startsWith("refs/heads/");
  }

  protected validator(value: string): boolean {
    return typeof value === "string" && ENGINE_REF_PATTERN.test(value);
  }
}
