import { inject, injectable } from "inversify";
import type {
  ClientCheckRunDto,
  ClientCreateCheckRunInputDto,
} from "../../../core/entities/dto/index.ts";
import { AppError, ErrorCode } from "../../../core/entities/errors/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
  type ILogger,
  Logger,
} from "../../../core/entities/utility/index.ts";
import {
  type CommitSha,
  CountVo,
  type RepositorySlug,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientCheckRunApi } from "../interfaces/IClientCheckRunApi.ts";

type RawCheckRun = {
  name?: string;
  external_id?: string | null;
  conclusion?: string | null;
  app?: { id?: number; slug?: string } | null;
};

/** `checks: write` 未付与（403）やリソース不可視（404）は致命とみなさない。 */
const isPermissionError = (e: unknown): e is GitHubHttpError =>
  e instanceof GitHubHttpError && (e.status === 403 || e.status === 404);

const toCheckRunAppError = (e: GitHubHttpError): AppError =>
  new AppError(
    e.status === 404 ? ErrorCode.NotFound : ErrorCode.Unauthorized,
    e.message,
    { cause: e },
  );

@injectable()
export class GitHubCheckRunApi implements IClientCheckRunApi {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
    @inject(DI_TYPES.Logger)
    private readonly logger: ILogger = new Logger(),
  ) {}

  async listForRef(
    repository: RepositorySlug,
    headSha: CommitSha,
  ): Promise<ClientCheckRunDto[]> {
    try {
      const res = await this.http.rest<{ check_runs?: RawCheckRun[] }>(
        `/repos/${repository.getValue()}/commits/${headSha.getValue()}/check-runs?per_page=100`,
      );
      return (res.check_runs ?? []).map((r) => ({
        name: new TextVo(r.name ?? ""),
        externalId: r.external_id ? new TextVo(r.external_id) : null,
        conclusion: r.conclusion ? new TextVo(r.conclusion) : null,
        app: r.app
          ? {
              id: typeof r.app.id === "number" ? new CountVo(r.app.id) : null,
              slug: r.app.slug ? new TextVo(r.app.slug) : null,
            }
          : null,
      }));
    } catch (e) {
      if (!isPermissionError(e)) throw e;
      this.logger.warn(
        "[check-run] Check Run を取得できません（checks 権限不足）。コメントによる判定へフォールバックします。",
        { error: toCheckRunAppError(e) },
      );
      return [];
    }
  }

  async create(
    repository: RepositorySlug,
    input: ClientCreateCheckRunInputDto,
  ): Promise<boolean> {
    try {
      await this.http.rest(`/repos/${repository.getValue()}/check-runs`, {
        method: "POST",
        body: JSON.stringify({
          name: input.name.getValue(),
          head_sha: input.headSha.getValue(),
          status: "completed",
          conclusion: input.conclusion.getValue(),
          ...(input.externalId
            ? { external_id: input.externalId.getValue() }
            : {}),
          output: {
            title: input.title.getValue(),
            summary: input.summary.getValue(),
          },
        }),
      });
      return true;
    } catch (e) {
      if (!isPermissionError(e)) throw e;
      this.logger.warn(
        `[check-run] Check Run「${input.name.getValue()}」を作成できません。ワークフローの permissions に checks: write を追加してください。`,
        { error: toCheckRunAppError(e) },
      );
      return false;
    }
  }
}
