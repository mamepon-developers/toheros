import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inject, injectable } from "inversify";
import {
  type ClientIssueCommentDto,
  type EvaluateGateThinkResultDto,
  serializeEvaluateGateThinkResult,
} from "../../../../core/entities/dto/index.ts";
import { resolveEvaluateGateArtifactPaths } from "../../../../core/entities/utility/index.ts";
import * as vo from "../../../../core/entities/vo/index.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { EvaluateGateReloadableContext } from "../../../handler/interfaces/IEvaluateGateHandler.ts";
import type { IConfigLogic } from "../../../logic/interfaces/IConfigLogic.ts";
import type { IReleasePromotionLogic } from "../../../logic/interfaces/IReleasePromotionLogic.ts";
import type {
  EvaluateGateApplyStageInput,
  IEvaluateGateBundleLoader,
} from "../../interfaces/IEvaluateGateBundleLoader.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import type { IThinkPatchArtifactReader } from "../../interfaces/shared/IThinkPatchArtifactReader.ts";
import {
  deserializeEvaluateGateBundle,
  serializeEvaluateGateBundle,
} from "./EvaluateGateBundleSerializer.ts";

/** review-gate（resolve-lock / think / apply）の成果物バンドル読み書き。 */
@injectable()
export class EvaluateGateBundleLoader implements IEvaluateGateBundleLoader {
  constructor(
    @inject(DI_TYPES.EvaluateGateContextLoader)
    private readonly evaluateGateLoader: IStageContextLoader<EvaluateGateReloadableContext>,
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.ReleasePromotionLogic)
    private readonly releasePromotionLogic: IReleasePromotionLogic,
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.ThinkPatchArtifactReader)
    private readonly artifactReader: IThinkPatchArtifactReader,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
    @inject(DI_TYPES.ProcessEnv) private readonly env: NodeJS.ProcessEnv,
  ) {}

  private artifactDir(): string {
    return (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
  }
  private createReloader(
    repo: vo.RepositorySlug,
    prNumber: vo.PullRequestNumber,
    linkedIssueNumber: vo.IssueNumber | null,
  ): NonNullable<EvaluateGateReloadableContext["reloadLatestState"]> {
    return async () => {
      const [pr, linked] = await Promise.all([
        this.prApi.get(repo, prNumber),
        linkedIssueNumber
          ? this.issueResolver.fetchIssue(repo, linkedIssueNumber)
          : null,
      ]);
      return {
        pullRequestState: pr.state,
        pullRequestLabels: pr.labels,
        linkedIssue: linked?.dto ?? null,
      };
    };
  }
  async persistContextBundle(): Promise<void> {
    const dir = this.artifactDir();
    if (!dir) return;
    const repo = this.configSource.repo(),
      ev = this.configSource.readEventPayload(),
      prNumRaw = Number(
        this.env.STAGE_PR_NUMBER ||
          ev?.pullRequest?.pullRequestNumber.getValue() ||
          (ev?.issue?.isPullRequest.getValue()
            ? ev.issue.issueNumber.getValue()
            : 0),
      );
    if (!Number.isSafeInteger(prNumRaw) || prNumRaw <= 0) return;
    const prNumber = new vo.PullRequestNumber(prNumRaw),
      [config, defaultBranch, livePr] = await Promise.all([
        this.configSource.loadPrStageConfig(repo, ev),
        this.configSource.resolveDefaultBranch(repo, ev),
        this.prApi.get(repo, prNumber),
      ]),
      linkedNum = this.releasePromotionLogic.extractLinkedIssueNumber(
        livePr.body.getValue(),
        config.issueKeyPrefix.getValue(),
      );
    let linkedIssue: EvaluateGateReloadableContext["linkedIssue"] = null,
      linkedIssueComments: readonly ClientIssueCommentDto[] = [];
    if (linkedNum) {
      const [iss, comments] = await Promise.all([
        this.issueResolver.fetchIssue(repo, linkedNum),
        this.issueResolver.fetchTrustedIssueComments(repo, linkedNum),
      ]);
      linkedIssue = iss.dto;
      linkedIssueComments = comments;
    }
    const { contextPath } = resolveEvaluateGateArtifactPaths(dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      contextPath,
      serializeEvaluateGateBundle({
        repo,
        livePr,
        linkedIssue,
        linkedIssueComments,
        config,
        defaultBranch,
        runUrl: this.configSource.runUrl(repo),
      }),
      "utf8",
    );
  }

  private readBundle(contextPath: string): EvaluateGateReloadableContext {
    return deserializeEvaluateGateBundle(
      JSON.parse(readFileSync(contextPath, "utf8")) as Record<string, unknown>,
      {
        fallbackRepo: this.configSource.repo(),
        fallbackRunUrl: (r) => this.configSource.runUrl(r),
        configLogic: this.configLogic,
        releasePromotionLogic: this.releasePromotionLogic,
        issueResolver: this.issueResolver,
        artifactReader: this.artifactReader,
      },
    );
  }
  async loadThinkInput(): Promise<EvaluateGateReloadableContext> {
    const dir = this.artifactDir();
    if (!dir) return this.evaluateGateLoader.load();
    const { contextPath } = resolveEvaluateGateArtifactPaths(dir);
    if (!existsSync(contextPath))
      throw new Error(`Missing evaluate-gate context artifact: ${contextPath}`);
    return this.readBundle(contextPath);
  }
  persistThinkResult(result: EvaluateGateThinkResultDto): void {
    const dir = this.artifactDir();
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      resolveEvaluateGateArtifactPaths(dir).thinkResultPath,
      serializeEvaluateGateThinkResult(result),
      "utf8",
    );
  }
  async loadApplyInput(): Promise<EvaluateGateApplyStageInput> {
    const dir = this.artifactDir(),
      base =
        dir && existsSync(resolveEvaluateGateArtifactPaths(dir).contextPath)
          ? this.readBundle(resolveEvaluateGateArtifactPaths(dir).contextPath)
          : await this.evaluateGateLoader.load(),
      repo = base.pullRequest.repository,
      prNum = base.pullRequest.pullRequestNumber,
      livePr = await this.prApi.get(repo, prNum),
      linkedNum =
        base.pullRequest.linkedIssueNumber ??
        this.releasePromotionLogic.extractLinkedIssueNumber(
          livePr.body.getValue(),
          base.config.issueKeyPrefix.getValue(),
        ),
      context: EvaluateGateReloadableContext = {
        ...base,
        pullRequest: {
          repository: repo,
          pullRequestNumber: prNum,
          linkedIssueNumber: linkedNum,
          headBranch: livePr.headBranch,
          baseBranch: livePr.baseBranch,
          title: livePr.title,
          body: livePr.body,
          labels: livePr.labels,
          headSha: livePr.headSha ?? base.pullRequest.headSha ?? null,
        },
        reloadLatestState: this.createReloader(repo, prNum, linkedNum),
      };
    const job = (this.env.STAGE_THINK_JOB_RESULT ?? "").trim();
    if ((job && job !== "success") || !dir)
      return { context, artifact: undefined };
    const { thinkResultPath } = resolveEvaluateGateArtifactPaths(dir);
    if (!existsSync(thinkResultPath)) return { context, artifact: undefined };
    try {
      return {
        context,
        artifact: JSON.parse(readFileSync(thinkResultPath, "utf8")) as unknown,
      };
    } catch {
      return { context, artifact: "__MALFORMED_EVALUATE_GATE_THINK_JSON__" };
    }
  }
}
