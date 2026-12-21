import { inject, injectable } from "inversify";
import {
  AI_BACKLOG_ISSUES_QUERY_LIMIT,
  LABEL_STATUS_BACKLOG,
  LABEL_STATUS_RELEASE,
  RECENT_ISSUES_DISCOVERY_LIMIT,
  RELEASE_ISSUES_QUERY_LIMIT,
} from "../../../../core/entities/constants/index.ts";
import type { ReleaseTargetInputDto } from "../../../../core/entities/dto/index.ts";
import type { IShellExecutor } from "../../../../core/entities/utility/index.ts";
import {
  CountVo,
  IssueNumber,
  IssueStateFilterVo,
  LabelName,
  TextVo,
  TrackerScopeVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../../client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { DeployAndDiscoverContextDto } from "../../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IRiskLogic } from "../../../logic/interfaces/IRiskLogic.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import { collectMergedLinkedReleaseIssueNumbers } from "./StaleWaitMergedLoader.ts";

/** DeployAndDiscover ステージのコンテキストを組み立てる。 */
@injectable()
export class DeployAndDiscoverContextLoader
  implements IStageContextLoader<DeployAndDiscoverContextDto>
{
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.ParentProjectContextLoader)
    private readonly parentLoader: IParentProjectContextLoader,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.ClientIssueApi)
    private readonly issueApi: IClientIssueApi,
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi?: IClientPullRequestApi,
  ) {
    this.env = env;
  }
  async load(): Promise<DeployAndDiscoverContextDto> {
    const repo = this.configSource.repo(),
      tracker = TrackerScopeVo.fromRepository(repo),
      config = this.configSource.loadConfig(),
      ev = this.configSource.readEventPayload(),
      discoverOnly = this.env.STAGE_DISCOVER_ONLY === "true",
      releaseTargets: ReleaseTargetInputDto[] = [];
    if (!discoverOnly) {
      const relRaw = await this.issueApi.listByLabels(tracker, {
        state: IssueStateFilterVo.Open,
        labels: [new LabelName(LABEL_STATUS_RELEASE), config.aiLabel],
        limit: new CountVo(RELEASE_ISSUES_QUERY_LIMIT),
      });
      let nums = relRaw.map((i) => i.issueNumber);
      if (nums.length === 0) {
        const prefix = config.issueKeyPrefix.getValue(),
          commitMsg =
            ev?.headCommitMessage?.getValue() ||
            this.shell.capture("git log -1 --pretty=%B"),
          m = commitMsg.match(
            prefix ? new RegExp(`\\b${prefix}-(\\d+)\\b`, "i") : /#(\d+)/,
          );
        if (m) {
          try {
            const cand = await this.issueResolver.fetchIssue(
              repo,
              new IssueNumber(Number(m[1])),
            );
            if (
              !cand.raw.isPullRequest?.getValue() &&
              (this.riskLogic.hasLabel(cand.dto.labels, config.aiLabel) ||
                cand.dto.status?.isGroup())
            )
              nums = [cand.dto.issueNumber];
          } catch {
            /* ignore */
          }
        }
      }
      for (const issueNumber of nums) releaseTargets.push({ issueNumber });
      const defBranch = this.configSource.resolveDefaultBranch
          ? await this.configSource
              .resolveDefaultBranch(repo, ev)
              .catch(() => null)
          : null,
        extra = await collectMergedLinkedReleaseIssueNumbers({
          repo,
          issueApi: this.issueApi,
          prApi: this.prApi,
          defaultBranch: defBranch,
          tagPattern: config.branches.tag,
          alreadySelected: new Set(
            releaseTargets.map((t) => t.issueNumber.getValue()),
          ),
        });
      for (const issueNumber of extra) releaseTargets.push({ issueNumber });
    }
    let sshDeploy: DeployAndDiscoverContextDto["sshDeploy"] = null;
    if (
      this.env.DEPLOY_SSH_HOST &&
      this.env.DEPLOY_SSH_KEY &&
      this.env.DEPLOY_SSH_COMMAND
    ) {
      const knownHosts = this.env.DEPLOY_SSH_KNOWN_HOSTS?.trim();
      sshDeploy = {
        host: new TextVo(this.env.DEPLOY_SSH_HOST),
        user: new TextVo(this.env.DEPLOY_SSH_USER || "ubuntu"),
        privateKey: new TextVo(this.env.DEPLOY_SSH_KEY),
        knownHosts: knownHosts ? new TextVo(knownHosts) : undefined,
        command: new TextVo(this.env.DEPLOY_SSH_COMMAND),
      };
    }
    const [backlog, recent] = await Promise.all([
      this.issueApi.listByLabels(tracker, {
        state: IssueStateFilterVo.Open,
        labels: [new LabelName(LABEL_STATUS_BACKLOG), config.aiLabel],
        limit: new CountVo(AI_BACKLOG_ISSUES_QUERY_LIMIT),
      }),
      this.issueApi.listByLabels(tracker, {
        state: IssueStateFilterVo.All,
        limit: new CountVo(RECENT_ISSUES_DISCOVERY_LIMIT),
      }),
    ]);
    return {
      repository: repo,
      config,
      discoverOnly,
      releaseTargets,
      openAiBacklogCount: backlog.length,
      recentIssueTitles: recent
        .map((i) => i.title?.getValue() ?? "")
        .filter(Boolean),
      sshDeploy,
      runUrl: this.configSource.runUrl(repo),
      loadLatestIssue: async (n) =>
        (await this.issueResolver.fetchIssue(repo, n)).dto,
      loadParentAdvanceContext: (n) =>
        this.parentLoader.buildParentAdvanceContext(
          repo,
          config,
          n,
          undefined,
          ev,
        ),
      loadCrossRepoParentTarget: (n) =>
        this.parentLoader.resolveCrossRepoParentTarget?.(repo, n) ??
        Promise.resolve(null),
    };
  }
}
