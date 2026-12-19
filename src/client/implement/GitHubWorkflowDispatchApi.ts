import { inject, injectable, optional } from "inversify";
import type { CrossRepoDispatchTargetDto } from "../../../core/entities/dto/index.ts";
import { AppError, ErrorCode } from "../../../core/entities/errors/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
  type ILogger,
  Logger,
} from "../../../core/entities/utility/index.ts";
import { BranchName, TextVo } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientWorkflowDispatchApi } from "../interfaces/IClientWorkflowDispatchApi.ts";

export const MISSING_DISPATCH_TOKEN_ERROR_MESSAGE =
  "::error::Cross-Repo advance-parent dispatch requires a GitHub App with Actions: write on the parent repository (or PROJECT_PAT).";

type InstallationReposPage = {
  readonly total_count?: number;
  readonly repositories?: ReadonlyArray<{
    readonly full_name?: string;
    readonly name?: string;
  }>;
};

@injectable()
export class GitHubWorkflowDispatchApi implements IClientWorkflowDispatchApi {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
    @inject(DI_TYPES.Logger)
    @optional()
    private readonly logger: ILogger = new Logger(),
  ) {}

  async dispatchParentAdvance(
    target: CrossRepoDispatchTargetDto,
  ): Promise<BranchName> {
    const slug = target.repository.getValue(),
      num = String(target.parentIssueNumber.getValue());

    let meta: { readonly default_branch?: unknown } | null;
    try {
      meta = await this.http.rest<{ readonly default_branch?: unknown }>(
        `/repos/${slug}`,
      );
    } catch (err) {
      if (err instanceof AppError && err.code === ErrorCode.Unauthorized) {
        throw new AppError(
          ErrorCode.Unauthorized,
          MISSING_DISPATCH_TOKEN_ERROR_MESSAGE,
        );
      }
      if (err instanceof GitHubHttpError) {
        throw new AppError(
          ErrorCode.ExternalServiceError,
          `::error::Failed to resolve default_branch of ${slug} (${err.status}).`,
        );
      }
      throw err;
    }

    const ref = String(meta?.default_branch ?? "").trim();
    try {
      await this.http.rest(
        `/repos/${slug}/actions/workflows/kanban-sync.yml/dispatches`,
        {
          method: "POST",
          body: JSON.stringify({
            ref,
            inputs: {
              parent_issue_number: num,
              parent_repository: slug,
            },
          }),
        },
      );
    } catch (err) {
      if (err instanceof AppError && err.code === ErrorCode.Unauthorized) {
        throw new AppError(
          ErrorCode.Unauthorized,
          MISSING_DISPATCH_TOKEN_ERROR_MESSAGE,
        );
      }
      if (err instanceof GitHubHttpError) {
        throw new AppError(
          ErrorCode.ExternalServiceError,
          `::error::Failed to dispatch advance-parent on ${slug}#${num} (${err.status}). Ensure the child GitHub App has Actions: Read and write on ${slug}.`,
        );
      }
      throw err;
    }

    this.logger.info(
      `[cross-repo] Dispatched advance-parent for ${slug}#${num} (ref=${ref}).`,
    );
    return new BranchName(ref);
  }

  async listInstallationRepositories(): Promise<readonly TextVo[]> {
    const collected: TextVo[] = [];
    let fetched = 0;
    for (let page = 1; page <= 50; page += 1) {
      const body = await this.http.rest<InstallationReposPage>(
        `/installation/repositories?per_page=100&page=${page}`,
      );
      const items = Array.isArray(body?.repositories) ? body.repositories : [];
      for (const repo of items) {
        const full =
          typeof repo?.full_name === "string" ? repo.full_name.trim() : "";
        const name = typeof repo?.name === "string" ? repo.name.trim() : "";
        const entry = full || name;
        if (entry) collected.push(new TextVo(entry));
      }
      fetched += items.length;
      const total =
        typeof body?.total_count === "number" ? body.total_count : 0;
      if (items.length < 100 || (total > 0 && fetched >= total)) break;
    }
    return collected;
  }
}
