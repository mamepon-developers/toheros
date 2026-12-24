import { existsSync, readFileSync } from "node:fs";
import { inject, injectable } from "inversify";
import { DEFAULT_CONFIG_PATH } from "../../../../core/entities/constants/index.ts";
import type {
  ClientEventPayloadDto,
  ToherosConfigDto,
} from "../../../../core/entities/dto/index.ts";
import { AppError, ErrorCode } from "../../../../core/entities/errors/index.ts";
import {
  type ILogger,
  type IShellExecutor,
  Logger,
  shellQuote,
} from "../../../../core/entities/utility/index.ts";
import {
  type BranchName,
  GitAuthorVo,
  PullRequestNumber,
  type RepositorySlug,
  TextVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import type { IClientRepositoryFileApi } from "../../../client/interfaces/IClientRepositoryFileApi.ts";
import type { IClientRunContext } from "../../../client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { IConfigLogic } from "../../../logic/interfaces/IConfigLogic.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";

@injectable()
export class RouterConfigSource implements IRouterConfigSource {
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.ClientRunContext)
    private readonly runContext: IClientRunContext,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
    @inject(DI_TYPES.Logger)
    private readonly logger: ILogger = new Logger(),
    @inject(DI_TYPES.ClientRepositoryFileApi)
    private readonly repositoryFileApi?: IClientRepositoryFileApi,
  ) {
    this.env = env;
  }
  normalizeRawConfig(raw: unknown): ToherosConfigDto {
    for (const w of this.configLogic.collectRiskFloorWarnings(raw as never)) {
      this.logger.warn(`[config] ${w}`);
    }
    return this.configLogic.normalizeConfig(raw as never, {
      selfRepository: this.selfRepositoryOrUndefined(),
    });
  }
  private selfRepositoryOrUndefined(): RepositorySlug | undefined {
    try {
      return this.runContext.repository();
    } catch {
      return undefined;
    }
  }
  loadConfig(): ToherosConfigDto {
    const p = this.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
    return existsSync(p)
      ? this.normalizeRawConfig(
          this.configLogic.parseConfigJson(readFileSync(p, "utf8"), p),
        )
      : this.normalizeRawConfig({});
  }
  /**
   * PR を対象とするステージ用に、PR の head ではなく **ベースブランチ** 上の設定ファイルを読み込む。
   * PR 自身が設定を書き換えてガードレールを改変できないようにするため。
   * 取得できない場合は既定値（安全側）を使う。
   */
  private loadConfigFromBaseRef(baseRef: string): ToherosConfigDto {
    const p = (this.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH).replace(
      /^\.\//,
      "",
    );
    try {
      const raw = this.shell.capture(
        `git fetch --no-tags --quiet origin ${shellQuote(baseRef)} && git show ${shellQuote(`FETCH_HEAD:${p}`)}`,
      );
      return this.normalizeRawConfig(
        this.configLogic.parseConfigJson(raw, `${baseRef}:${p}`),
      );
    } catch (err) {
      this.logger.warn(
        `[config] Could not load ${p} from base branch "${baseRef}" (${err instanceof Error ? err.message : String(err)}); falling back to default configuration.`,
        { error: err },
      );
      return this.normalizeRawConfig({});
    }
  }
  /** PR のベースブランチ名を解決する（イベントペイロード優先、無ければ API で取得）。 */
  private async resolvePrBaseRef(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
  ): Promise<string> {
    let prNum = Number(
      this.env.STAGE_PR_NUMBER ||
        ev?.pullRequest?.pullRequestNumber.getValue() ||
        ev?.workflowRun?.pullRequestNumbers[0]?.getValue() ||
        0,
    );
    if (
      (!Number.isSafeInteger(prNum) || prNum <= 0) &&
      ev?.workflowRun?.headBranch
    ) {
      const found = await this.prApi.findOpenByHead(
        repo,
        ev.workflowRun.headBranch,
      );
      prNum = found?.pullRequestNumber.getValue() ?? 0;
    }
    if (
      ev?.pullRequest &&
      ev.pullRequest.pullRequestNumber.getValue() === prNum &&
      ev.pullRequest.baseBranch
    )
      return ev.pullRequest.baseBranch.getValue();
    return (
      await this.prApi.get(repo, new PullRequestNumber(prNum))
    ).baseBranch.getValue();
  }
  async loadPrStageConfig(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
  ): Promise<ToherosConfigDto> {
    return this.loadConfigFromBaseRef(await this.resolvePrBaseRef(repo, ev));
  }
  async loadRemoteConfig(
    repo: RepositorySlug,
  ): Promise<ToherosConfigDto | null> {
    if (!this.repositoryFileApi)
      throw new AppError(
        ErrorCode.InternalError,
        "ClientRepositoryFileApi is not bound.",
      );
    try {
      const raw = await this.repositoryFileApi.readDefaultBranchFile(
        repo,
        new TextVo(DEFAULT_CONFIG_PATH),
      );
      if (raw === null) return null;
      return this.configLogic.normalizeConfig(
        this.configLogic.parseConfigJson(raw.getValue(), DEFAULT_CONFIG_PATH),
        { selfRepository: repo },
      );
    } catch {
      return null;
    }
  }
  readEventPayload(): ClientEventPayloadDto | null {
    return this.runContext.readEventPayload();
  }
  repo(): RepositorySlug {
    return this.runContext.repository();
  }
  runUrl(repo: RepositorySlug): string {
    return this.runContext.runUrl(repo).getValue();
  }
  commitAuthor(): GitAuthorVo {
    const slug = (this.env.GH_APP_SLUG ?? "").trim();
    return slug
      ? GitAuthorVo.of(`${slug}[bot]`, `${slug}[bot]@users.noreply.github.com`)
      : GitAuthorVo.DEFAULT_BOT;
  }
  async resolveDefaultBranch(
    repo: RepositorySlug,
    ev?: ClientEventPayloadDto | null,
  ): Promise<BranchName> {
    return this.runContext.resolveDefaultBranch(repo, ev);
  }
}
