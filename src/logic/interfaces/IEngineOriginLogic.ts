import type { EngineOriginDto } from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export interface IEngineOriginLogic {
  /** OIDC JWT 文字列（Base64URL）のペイロードを検証してエンジンの出所を抽出する。 */
  parseToken(jwt: string): LogicResult<EngineOriginDto>;
  /** デコード済みペイロードを検証してエンジンの出所を抽出する。 */
  verifyPayload(payload: unknown): LogicResult<EngineOriginDto>;
}
