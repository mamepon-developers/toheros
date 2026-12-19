import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inject, injectable } from "inversify";
import { MS_PER_SECOND } from "../../../core/entities/constants/index.ts";
import type {
  OidcConfigDto,
  ResolvedAnthropicAuthDto,
} from "../../../core/entities/dto/index.ts";
import { AppError, ErrorCode } from "../../../core/entities/errors/index.ts";
import {
  type ILogger,
  Logger,
  maskCiSecrets,
  type PreparedClaudeAuthEnv,
  sanitizeEnvForUntrusted,
} from "../../../core/entities/utility/index.ts";
import {
  AnthropicAuthModeVo,
  AnthropicOidcVo,
  type Nullable,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IOidcAuthProvider } from "../interfaces/IOidcAuthProvider.ts";

const DEFAULT_AUDIENCE = "https://api.anthropic.com";
const OIDC_ACCEPT = "application/json; api-version=2.0";
const REFRESH_INTERVAL_MS = 4 * 60 * MS_PER_SECOND;
const PRIVATE_DIR_MODE = 0o700,
  PRIVATE_FILE_MODE = 0o600;
const JWT_PATTERN =
  /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g;

const redactOidcText = (raw: string, secrets: readonly string[]): string => {
  let out = maskCiSecrets(raw).replace(JWT_PATTERN, "***");
  for (const s of secrets) {
    const trimmed = s.trim();
    if (trimmed) out = out.replaceAll(trimmed, "***");
  }
  return out;
};

const toRedactedOidcError = (
  err: unknown,
  secrets: readonly string[],
): AppError => {
  const rawMsg = err instanceof Error ? err.message : String(err);
  const safe = new AppError(
    err instanceof AppError ? err.code : ErrorCode.Unauthorized,
    redactOidcText(rawMsg, secrets),
  );
  delete safe.stack;
  return safe;
};

@injectable()
export class OidcAuthProviderImpl implements IOidcAuthProvider {
  constructor(
    @inject(DI_TYPES.Logger)
    private readonly logger: ILogger = new Logger(),
  ) {}
  resolveAuth(
    env: NodeJS.ProcessEnv = process.env,
    configOidc?: Nullable<OidcConfigDto>,
  ): ResolvedAnthropicAuthDto {
    const federationRuleId = (
      env.ANTHROPIC_FEDERATION_RULE_ID ??
      configOidc?.federationRuleId.getValue() ??
      ""
    ).trim();
    const organizationId = (
      env.ANTHROPIC_ORGANIZATION_ID ??
      configOidc?.organizationId.getValue() ??
      ""
    ).trim();
    const serviceAccountId = (
      env.ANTHROPIC_SERVICE_ACCOUNT_ID ??
      configOidc?.serviceAccountId.getValue() ??
      ""
    ).trim();
    const workspaceId = (
      env.ANTHROPIC_WORKSPACE_ID ??
      configOidc?.workspaceId.getValue() ??
      ""
    ).trim();
    const audience =
      (
        env.ANTHROPIC_OIDC_AUDIENCE ??
        configOidc?.audience.getValue() ??
        DEFAULT_AUDIENCE
      ).trim() || DEFAULT_AUDIENCE;
    const apiKey = (env.ANTHROPIC_API_KEY ?? "").trim();

    if (federationRuleId && organizationId) {
      return {
        mode: AnthropicAuthModeVo.Oidc,
        oidc: AnthropicOidcVo.fromPlain({
          federationRuleId,
          organizationId,
          serviceAccountId,
          workspaceId,
          audience,
        }),
        apiKey: null,
      };
    }
    if (apiKey) {
      return {
        mode: AnthropicAuthModeVo.ApiKey,
        oidc: null,
        apiKey: new TextVo(apiKey),
      };
    }
    if (federationRuleId || organizationId) {
      throw new Error(
        "Anthropic OIDC Workload Identity Federation requires both ANTHROPIC_FEDERATION_RULE_ID and ANTHROPIC_ORGANIZATION_ID.",
      );
    }
    throw new Error(
      "No Anthropic authentication configured. Configure OIDC Workload Identity Federation or set ANTHROPIC_API_KEY.",
    );
  }

  hasConfiguredAuth(
    env: NodeJS.ProcessEnv = process.env,
    configOidc?: Nullable<OidcConfigDto>,
  ): boolean {
    try {
      this.resolveAuth(env, configOidc);
      return true;
    } catch {
      return false;
    }
  }

  async fetchGitHubOidcToken(
    audience: string = DEFAULT_AUDIENCE,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<string> {
    const requestUrl = (env.ACTIONS_ID_TOKEN_REQUEST_URL ?? "").trim();
    const requestToken = (env.ACTIONS_ID_TOKEN_REQUEST_TOKEN ?? "").trim();
    if (!requestUrl || !requestToken) {
      throw new Error(
        "GitHub Actions OIDC environment variables (ACTIONS_ID_TOKEN_REQUEST_URL / ACTIONS_ID_TOKEN_REQUEST_TOKEN) are missing.",
      );
    }
    const url = `${requestUrl}${requestUrl.includes("?") ? "&" : "?"}audience=${encodeURIComponent(audience)}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${requestToken}`, Accept: OIDC_ACCEPT },
    });
    if (!res.ok)
      throw new Error(
        `Failed to fetch GitHub Actions OIDC token (${res.status}): ${await res.text()}`,
      );
    const data = (await res.json()) as { value?: string };
    const token = (data.value ?? "").trim();
    if (!token)
      throw new Error("GitHub Actions OIDC endpoint returned an empty token.");
    if (env.GITHUB_ACTIONS === "true")
      process.stdout.write(`::add-mask::${token}\n`);
    return token;
  }

  writeFederationProfile(baseDir: string, oidc: OidcConfigDto): string {
    const fp = createHash("sha256")
      .update(
        JSON.stringify([
          oidc.federationRuleId.getValue(),
          oidc.organizationId.getValue(),
          oidc.serviceAccountId.getValue(),
          oidc.workspaceId.getValue(),
          oidc.audience.getValue(),
        ]),
      )
      .digest("hex")
      .slice(0, 16);
    const configDir = join(baseDir, `config-${fp}`);
    mkdirSync(join(configDir, "configs"), {
      recursive: true,
      mode: PRIVATE_DIR_MODE,
    });
    writeFileSync(
      join(configDir, "configs", "default.json"),
      JSON.stringify(
        { version: "1.0", authentication: { type: "oidc_federation" } },
        null,
        2,
      ),
      { mode: PRIVATE_FILE_MODE },
    );
    return configDir;
  }

  async prepareAuthEnv(
    configOidc?: Nullable<OidcConfigDto>,
    baseEnv: NodeJS.ProcessEnv = process.env,
  ): Promise<PreparedClaudeAuthEnv> {
    const resolved = this.resolveAuth(baseEnv, configOidc);
    // Claude Code（Bash を実行し得る AI エージェント）へは GitHub トークン・PAT・OIDC 発行用トークン・
    // デプロイ鍵などを引き継がない。Anthropic 認証に必要な値のみ以下で明示的に付与する。
    const childEnv: NodeJS.ProcessEnv = sanitizeEnvForUntrusted(baseEnv);
    if (resolved.mode.equals(AnthropicAuthModeVo.ApiKey) || !resolved.oidc) {
      childEnv.ANTHROPIC_API_KEY = resolved.apiKey?.getValue() ?? "";
      return { env: childEnv, cleanup: () => {} };
    }
    const { oidc } = resolved;
    delete childEnv.ANTHROPIC_API_KEY;
    delete childEnv.CLAUDE_CODE_OAUTH_TOKEN;

    const tokenDir = join(
      baseEnv.RUNNER_TEMP || "/tmp",
      `claude-workload-identity-${process.pid}-${Date.now()}`,
    );
    const tokenFile = join(tokenDir, "identity-token");
    const writeToken = async (): Promise<void> => {
      const jwt = await this.fetchGitHubOidcToken(
        oidc.audience.getValue(),
        baseEnv,
      );
      mkdirSync(tokenDir, { recursive: true, mode: PRIVATE_DIR_MODE });
      writeFileSync(tokenFile, jwt, { mode: PRIVATE_FILE_MODE });
    };
    await writeToken();

    childEnv.ANTHROPIC_FEDERATION_RULE_ID = oidc.federationRuleId.getValue();
    childEnv.ANTHROPIC_ORGANIZATION_ID = oidc.organizationId.getValue();
    const serviceAccountId = oidc.serviceAccountId.getValue();
    const workspaceId = oidc.workspaceId.getValue();
    if (serviceAccountId)
      childEnv.ANTHROPIC_SERVICE_ACCOUNT_ID = serviceAccountId;
    if (workspaceId) childEnv.ANTHROPIC_WORKSPACE_ID = workspaceId;
    childEnv.ANTHROPIC_IDENTITY_TOKEN_FILE = tokenFile;
    childEnv.ANTHROPIC_CONFIG_DIR = this.writeFederationProfile(tokenDir, oidc);
    childEnv.ANTHROPIC_PROFILE = "default";

    const knownSecrets = [
      baseEnv.ACTIONS_ID_TOKEN_REQUEST_TOKEN ?? "",
      baseEnv.ANTHROPIC_API_KEY ?? "",
    ];
    const timer = setInterval(() => {
      writeToken().catch((err) =>
        this.logger.warn("[oidc-auth] Failed to refresh GitHub OIDC token.", {
          error: toRedactedOidcError(err, knownSecrets),
        }),
      );
    }, REFRESH_INTERVAL_MS);
    timer.unref();

    return {
      env: childEnv,
      cleanup: () => {
        clearInterval(timer);
        rmSync(tokenDir, { recursive: true, force: true });
      },
    };
  }
}
