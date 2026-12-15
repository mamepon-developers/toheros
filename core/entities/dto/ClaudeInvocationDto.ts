import type {
  AnthropicAuthModeVo,
  AnthropicOidcVo,
  ExitCodeVo,
  Nullable,
  PositiveIntVo,
  TemplateVariablesVo,
  TextVo,
  UsdBudgetVo,
} from "../vo/index.ts";
import type { ClaudeUsageContextDto } from "./ClaudeUsageDto.ts";

export type OidcConfigDto = AnthropicOidcVo;

export interface ResolvedAnthropicAuthDto {
  readonly mode: AnthropicAuthModeVo;
  readonly oidc: OidcConfigDto | null;
  readonly apiKey: TextVo | null;
}

export interface ClaudeProcessResultDto {
  readonly code: ExitCodeVo | null;
  readonly stdout: TextVo;
  readonly stderr: TextVo;
}

export interface ClaudeInvocationRequestDto {
  readonly prompt?: TextVo;
  readonly promptFileName?: TextVo;
  readonly variables?: TemplateVariablesVo;
  /** 利用可能ツールセット（`--tools`）。空文字はツール完全無効化（`--allowedTools` は付与しない）。 */
  readonly tools?: TextVo;
  readonly allowedTools?: TextVo;
  readonly maxTurns?: PositiveIntVo;
  readonly maxBudgetUsd?: Nullable<UsdBudgetVo>;
  readonly model?: TextVo;
  readonly effort?: TextVo;
  readonly cwd?: TextVo;
  readonly oidcConfig?: Nullable<OidcConfigDto>;
  /** [claude-usage] に付与する開発単位コンテキスト。 */
  readonly usageContext?: ClaudeUsageContextDto;
}
