import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inject, injectable } from "inversify";
import type * as dto from "../../../../core/entities/dto/index.ts";
import { resolvePromoteReleaseArtifactPaths } from "../../../../core/entities/utility/index.ts";
import * as vo from "../../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type {
  PromoteReleaseContextDto,
  PromoteReleaseReloadableContext,
} from "../../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { IConfigLogic } from "../../../logic/interfaces/IConfigLogic.ts";
import type { IPrMergeLogic } from "../../../logic/interfaces/IPrMergeLogic.ts";
import type { IPromoteReleaseContextLoader } from "../../interfaces/IPromoteReleaseContextLoader.ts";
import type { IStageBundleLoader } from "../../interfaces/IStageBundleLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import type { IThinkPatchArtifactReader } from "../../interfaces/shared/IThinkPatchArtifactReader.ts";
import {
  parsePromoteReleasePrepared,
  serializePromoteReleaseBundle,
} from "./PromoteReleaseBundleSerializer.ts";

type Ctx = PromoteReleaseContextDto & PromoteReleaseReloadableContext;
type Rec = Record<string, unknown>;
type RawLinked = {
  issueNumber?: number;
  state?: string;
  title?: string;
  body?: string;
  labels?: string[];
} | null;
const str = (v: unknown, fb = ""): string => (typeof v === "string" ? v : fb);
const flag = (v: unknown): vo.FlagVo | null =>
  typeof v === "boolean" ? new vo.FlagVo(v) : null;

/** promote-release の Think / Apply 入力の読み込みと直行 Apply バンドルの永続化。 */
@injectable()
export class PromoteReleaseBundleLoader
  implements
    IStageBundleLoader<
      Ctx,
      dto.PromoteReleaseThinkStageInputDto,
      dto.PromoteReleaseApplyStageInputDto,
      dto.PromoteReleasePrepareDto
    >
{
  constructor(
    @inject(DI_TYPES.PromoteReleaseContextLoader)
    private readonly ctx: IPromoteReleaseContextLoader,
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly pm: IPrMergeLogic,
    @inject(DI_TYPES.RouterConfigSource) private cfg: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver) private iss: IIssueContextResolver,
    @inject(DI_TYPES.ParentProjectContextLoader)
    private readonly parent: IParentProjectContextLoader,
    @inject(DI_TYPES.ThinkPatchArtifactReader)
    private readonly ar: IThinkPatchArtifactReader,
    @inject(DI_TYPES.ProcessEnv)
    private env: NodeJS.ProcessEnv = {},
  ) {}
  load(): Promise<Ctx> {
    return this.ctx.load();
  }
  private dir(stage: string): string {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir) throw new Error(`STAGE_ARTIFACT_DIR is required for ${stage}.`);
    return dir;
  }
  private readBundle(
    artifactDir: string,
    attachParentLoader: boolean,
  ): dto.PromoteReleaseThinkStageInputDto {
    const paths = resolvePromoteReleaseArtifactPaths(artifactDir);
    if (!existsSync(paths.contextPath))
      throw new Error(
        `Missing promote-release context artifact: ${paths.contextPath}`,
      );
    const raw = JSON.parse(readFileSync(paths.contextPath, "utf8")) as Rec;
    const repo = new vo.RepositorySlug(
        String(raw.repository || this.cfg.repo().getValue()),
      ),
      prNum = new vo.PullRequestNumber(Number(raw.prNumber)),
      config = this.configLogic.normalizeConfig((raw.config ?? {}) as Rec),
      defaultBranch = new vo.BranchName(String(raw.defaultBranch || "main")),
      prBody = str(raw.prBody),
      rl = raw.linkedIssue as RawLinked,
      linkedIssue =
        rl && typeof rl.issueNumber === "number"
          ? this.iss.toIssueDto(repo, {
              number: rl.issueNumber,
              title: rl.title ?? "",
              body: rl.body ?? "",
              state: rl.state ?? "open",
              labels: Array.isArray(rl.labels) ? rl.labels : [],
            })
          : null,
      linkedNum =
        linkedIssue?.issueNumber ??
        this.pm.extractLinkedIssueNumber(
          prBody,
          config.issueKeyPrefix.getValue(),
        );
    const context: dto.PromoteReleaseStageContextDto &
      PromoteReleaseReloadableContext & {
        readonly loadParentAdvanceContext?: () => Promise<dto.AdvanceParentProjectContextDto | null>;
        readonly loadCrossRepoParentTarget?: () => Promise<dto.CrossRepoParentTargetDto | null>;
      } = {
      pullRequest: {
        repository: repo,
        pullRequestNumber: prNum,
        linkedIssueNumber: linkedNum,
        headBranch: new vo.BranchName(String(raw.headRef ?? "")),
        baseBranch: new vo.BranchName(String(raw.baseRef ?? "main")),
        title: new vo.TextVo(str(raw.prTitle)),
        body: new vo.BodyVo(prBody),
        labels: Array.isArray(raw.prLabels)
          ? raw.prLabels
              .filter((l): l is string => typeof l === "string")
              .map((l) => new vo.LabelName(l))
          : [],
      },
      prState: vo.ItemStateVo.from(str(raw.prState, "open")),
      linkedIssue,
      config,
      defaultBranch,
      mergeable: flag(raw.mergeable),
      mergeableState: vo.PullRequestMergeableStateVo.fromNullable(
        str(raw.mergeableState) || null,
      ),
      prMerged: flag(raw.prMerged),
      headCiState: vo.HeadCiStateVo.fromNullable(str(raw.headCiState) || null),
      commitAuthor:
        vo.GitAuthorVo.fromPlain(
          raw.commitAuthor as { name?: unknown; email?: unknown } | null,
        ) ?? undefined,
      runUrl: new vo.TextVo(str(raw.runUrl) || this.cfg.runUrl(repo)),
      artifactDir: new vo.TextVo(artifactDir),
      reloadLatestState: this.ctx.createReloader(repo, prNum, linkedNum),
      ...(attachParentLoader && linkedIssue
        ? {
            loadParentAdvanceContext: () =>
              this.parent.buildParentAdvanceContext(
                repo,
                config,
                linkedIssue.issueNumber,
                defaultBranch,
              ),
            loadCrossRepoParentTarget: async () =>
              this.parent.resolveCrossRepoParentTarget?.(
                repo,
                linkedIssue.issueNumber,
              ) ?? null,
          }
        : {}),
    };
    return { context, prepared: parsePromoteReleasePrepared(raw) };
  }
  async loadThinkInput(): Promise<dto.PromoteReleaseThinkStageInputDto> {
    return this.readBundle(this.dir("promote-release-think"), false);
  }
  async loadApplyInput(): Promise<dto.PromoteReleaseApplyStageInputDto> {
    const dir = this.dir("promote-release-apply"),
      { context, prepared } = this.readBundle(dir, true);
    if (
      prepared.outcome.equals(vo.PromoteReleasePrepareOutcomeVo.ReadyDirect) ||
      prepared.outcome.equals(vo.PromoteReleasePrepareOutcomeVo.EscalatedWait)
    )
      return { context, prepared, patch: null };
    const job = (this.env.STAGE_THINK_JOB_RESULT ?? "").trim(),
      fail = (reason: string) => ({
        context,
        prepared,
        patch: null,
        thinkFailedReason: new vo.TextVo(reason),
      });
    if (job && job !== "success")
      return fail(`Think job completed with status "${job}".`);
    const paths = resolvePromoteReleaseArtifactPaths(dir),
      parsed = this.ar.read(paths.patchPath, paths.thinkResultPath);
    if (!parsed.ok) return fail(parsed.reason);
    return {
      context: { ...context, thinkResult: parsed.thinkResult },
      prepared,
      patch: parsed.artifact,
    };
  }
  persistDirectApplyBundle(input: {
    readonly context: Ctx;
    readonly prepared: dto.PromoteReleasePrepareDto;
  }): void {
    const { context: c, prepared: p } = input,
      dir = (c.artifactDir ?? this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir) return;
    const target = resolvePromoteReleaseArtifactPaths(dir).contextPath;
    if (existsSync(target)) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(target, serializePromoteReleaseBundle(c, p), "utf8");
  }
}
