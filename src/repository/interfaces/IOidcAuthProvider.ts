import type {
  OidcConfigDto,
  ResolvedAnthropicAuthDto,
} from "../../../core/entities/dto/index.ts";
import type { PreparedClaudeAuthEnv } from "../../../core/entities/utility/index.ts";
import type { Nullable } from "../../../core/entities/vo/index.ts";

export interface IOidcAuthProvider {
  resolveAuth(
    env?: NodeJS.ProcessEnv,
    configOidc?: Nullable<OidcConfigDto>,
  ): ResolvedAnthropicAuthDto;
  hasConfiguredAuth(
    env?: NodeJS.ProcessEnv,
    configOidc?: Nullable<OidcConfigDto>,
  ): boolean;
  fetchGitHubOidcToken(
    audience?: string,
    env?: NodeJS.ProcessEnv,
  ): Promise<string>;
  writeFederationProfile(baseDir: string, oidc: OidcConfigDto): string;
  prepareAuthEnv(
    configOidc?: Nullable<OidcConfigDto>,
    baseEnv?: NodeJS.ProcessEnv,
  ): Promise<PreparedClaudeAuthEnv>;
}
