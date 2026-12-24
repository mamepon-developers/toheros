import { inject, injectable } from "inversify";
import type {
  AppInstallationCheckResultDto,
  DispatchCrossParentContextDto,
  ResolveDispatchScopeContextDto,
  ResolveTokenScopeInputDto,
  VerifyAppReposContextDto,
} from "../../../core/entities/dto/index.ts";
import {
  AppError,
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import { type BranchName, TextVo } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { ITokenScopeLogic } from "../../logic/interfaces/ITokenScopeLogic.ts";
import type { IActionOutputPresenter } from "../../presenter/interfaces/IActionOutputPresenter.ts";
import type { ICrossRepoDispatchPresenter } from "../../presenter/interfaces/ICrossRepoDispatchPresenter.ts";
import type { ITokenScopeHandler } from "../interfaces/ITokenScopeHandler.ts";

const MISSING_DISPATCH_TOKEN_ERROR =
  "::error::Cross-Repo advance-parent dispatch requires a GitHub App with Actions: write on the parent repository (or PROJECT_PAT).";

@injectable()
export class TokenScopeHandler implements ITokenScopeHandler {
  constructor(
    @inject(DI_TYPES.TokenScopeLogic)
    private readonly logic: ITokenScopeLogic,
    @inject(DI_TYPES.ActionOutputPresenter)
    private readonly outputPresenter: IActionOutputPresenter,
    @inject(DI_TYPES.CrossRepoDispatchPresenter)
    private readonly dispatchPresenter: ICrossRepoDispatchPresenter,
  ) {}

  async resolveTokenScope(
    ctx: ResolveTokenScopeInputDto,
  ): Promise<LogicResult<Readonly<Record<string, string>>>> {
    const scope = this.logic.resolveTokenRepositories(ctx),
      outputs: Readonly<Record<string, string>> = {
        repositories: scope.repositories.map((r) => r.getValue()).join(","),
        "self-repository": scope.selfRepository.getValue(),
        "has-related": scope.hasRelated.getValue() ? "true" : "false",
      };
    this.outputPresenter.writeOutputs(outputs, ctx.outputFilePath ?? undefined);
    return ok(ErrorCode.Success, outputs);
  }

  async verifyAppRepos(
    ctx: VerifyAppReposContextDto,
  ): Promise<LogicResult<AppInstallationCheckResultDto>> {
    if (ctx.hasRelated.getValue().trim().toLowerCase() === "false") {
      return ok(ErrorCode.Success, {
        requested: [],
        missing: [],
        summaryMarkdown: new TextVo(""),
        errorMessage: new TextVo(""),
      });
    }

    let installedEntries: readonly TextVo[];
    if (ctx.hasInstallationToken.getValue()) {
      try {
        installedEntries =
          await this.dispatchPresenter.listInstallationRepositories();
      } catch (err) {
        const ownerDisplay = ctx.callerOwner.getValue().trim();
        const rawMsg = err instanceof Error ? err.message : String(err);
        const statusMatch = /failed \((\d{3})\):/.exec(rawMsg);
        if (statusMatch?.[1]) {
          const msg = `Failed to list GitHub App installation repositories via GET /installation/repositories (HTTP ${statusMatch[1]}). Verify the GitHub App installation for ${ownerDisplay || "this owner"}.`;
          if (ctx.summaryFilePath !== null) {
            this.outputPresenter.writeStepSummary(
              `### Cross-Repo GitHub App Repository Access Error\n\n${msg}\n\n`,
              ctx.summaryFilePath,
            );
          }
          return fail(ErrorCode.ExternalServiceError, `::error::${msg}`);
        }
        return fail(
          ErrorCode.ExternalServiceError,
          `::error::Failed to verify GitHub App installation repositories: ${rawMsg}`,
        );
      }
    } else if (ctx.installedReposOverride !== null) {
      installedEntries = [ctx.installedReposOverride];
    } else {
      const msg =
        "Unable to verify GitHub App installation repositories: diagnostic installation token is unavailable.";
      if (ctx.summaryFilePath !== null) {
        this.outputPresenter.writeStepSummary(
          `### Cross-Repo GitHub App Repository Access Error\n\n${msg}\n\n`,
          ctx.summaryFilePath,
        );
      }
      return fail(ErrorCode.Unauthorized, `::error::${msg}`);
    }

    const result = this.logic.evaluateInstallationRepositories({
      callerOwner: ctx.callerOwner,
      requestedRepos: ctx.requestedRepos,
      hasRelated: ctx.hasRelated,
      configPath: ctx.configPath,
      installedEntries,
    });
    if (result.missing.length > 0) {
      if (ctx.summaryFilePath !== null) {
        this.outputPresenter.writeStepSummary(
          result.summaryMarkdown,
          ctx.summaryFilePath,
        );
      }
      return fail(ErrorCode.ValidationError, result.errorMessage.getValue());
    }
    return ok(ErrorCode.Success, result);
  }

  async resolveDispatchScope(
    ctx: ResolveDispatchScopeContextDto,
  ): Promise<LogicResult<Readonly<Record<string, string>>>> {
    const names = this.logic.resolveOwnerDispatchRepositories(
      ctx.callerOwner,
      ctx.crossRepos,
    );
    const outputs: Readonly<Record<string, string>> =
      names.length > 0
        ? { "owner-repos": names.map((n) => n.getValue()).join(",") }
        : {};
    if (names.length > 0) {
      this.outputPresenter.writeOutputs(
        outputs,
        ctx.outputFilePath ?? undefined,
      );
    }
    return ok(ErrorCode.Success, outputs);
  }

  async dispatchCrossParent(
    ctx: DispatchCrossParentContextDto,
  ): Promise<LogicResult<readonly BranchName[]>> {
    if (!ctx.hasToken.getValue()) {
      return fail(ErrorCode.Unauthorized, MISSING_DISPATCH_TOKEN_ERROR);
    }
    const targets = this.logic.resolveCrossRepoDispatchTargets(
      ctx.crossRepos,
      ctx.crossIssues,
    );
    try {
      const refs = await this.dispatchPresenter.dispatchParentAdvance(targets);
      return ok(ErrorCode.Success, refs);
    } catch (err) {
      if (err instanceof AppError) {
        return fail(
          err.code,
          err.message.startsWith("::error::")
            ? err.message
            : `::error::${err.message}`,
        );
      }
      return fail(
        ErrorCode.ExternalServiceError,
        `::error::${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
