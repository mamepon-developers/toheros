import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import type * as dto from "../../../../core/entities/dto/index.ts";
import { resolveImplementArtifactPaths } from "../../../../core/entities/utility/index.ts";
import * as vo from "../../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { ImplementContextDto } from "../../../handler/interfaces/IImplementHandler.ts";
import type { IConfigLogic } from "../../../logic/interfaces/IConfigLogic.ts";
import type { IPrMergeLogic } from "../../../logic/interfaces/IPrMergeLogic.ts";
import type { IStageBundleLoader } from "../../interfaces/IStageBundleLoader.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import type { IThinkPatchArtifactReader } from "../../interfaces/shared/IThinkPatchArtifactReader.ts";

type Rec = Record<string, unknown>;
type CtxLdr = IStageContextLoader<ImplementContextDto>;
type Ar = IThinkPatchArtifactReader;
const str = (v: unknown, fb = ""): string => (typeof v === "string" ? v : fb);
const sOr = <T>(v: unknown, fn: (s: string) => T): T | null =>
  typeof v === "string" ? fn(v) : null;
const sVo = <T>(v: unknown, fn: (s: string) => T): T | null =>
  typeof v === "string" && v ? fn(v) : null;
const nVo = <T>(v: unknown, fn: (n: number) => T): T | null =>
  typeof v === "number" ? fn(v) : null;
const OUT: Record<string, vo.ImplementPrepareOutcomeVo> = {
  escalated_wait: vo.ImplementPrepareOutcomeVo.EscalatedWait,
  skipped: vo.ImplementPrepareOutcomeVo.Skipped,
};

@injectable()
export class ImplementBundleLoader
  implements
    IStageBundleLoader<
      ImplementContextDto,
      dto.ImplementThinkStageInputDto,
      dto.ImplementApplyStageInputDto,
      dto.ImplementPrepareDto
    >
{
  constructor(
    @inject(DI_TYPES.ImplementContextLoader) private readonly ctx: CtxLdr,
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly pm: IPrMergeLogic,
    @inject(DI_TYPES.RouterConfigSource) private cfg: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver) private iss: IIssueContextResolver,
    @inject(DI_TYPES.ThinkPatchArtifactReader) private readonly ar: Ar,
    @inject(DI_TYPES.ProcessEnv)
    @optional()
    private env: NodeJS.ProcessEnv = {},
  ) {}
  load(): Promise<ImplementContextDto> {
    return this.ctx.load();
  }
  private readBundle(stage: string): [string, dto.ImplementThinkStageInputDto] {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir) throw new Error(`STAGE_ARTIFACT_DIR is required for ${stage}.`);
    const { contextPath } = resolveImplementArtifactPaths(dir);
    if (!existsSync(contextPath))
      throw new Error(`Missing prepare context artifact: ${contextPath}`);
    const r = JSON.parse(readFileSync(contextPath, "utf8")) as Rec,
      repo = new vo.RepositorySlug(String(r.repository ?? "")),
      ri = (r.issue ?? {}) as Rec,
      labels = Array.isArray(ri.labels) ? (ri.labels as string[]) : [],
      cmts = Array.isArray(r.issueComments) ? r.issueComments : [],
      issue = this.iss.toIssueDto(repo, {
        number: Number(r.issueNumber),
        title: str(ri.title),
        body: str(ri.body),
        state: str(ri.state, "open"),
        labels,
      }),
      config = this.configLogic.normalizeConfig((r.config ?? {}) as Rec),
      resume = this.ar.rehydrateReviewResume(r.resume),
      pNum = nVo(r.parentIssueNumber, (n) => new vo.IssueNumber(n)),
      prNum = nVo(r.pullRequestNumber, (n) => new vo.PullRequestNumber(n)),
      esc = sVo(r.escalationStatus, (s) => new vo.KanbanStatus(s as never)),
      author = vo.GitAuthorVo.fromPlain(r.commitAuthor as never) ?? undefined,
      context = {
        issue,
        config,
        defaultBranch: new vo.BranchName(String(r.defaultBranch || "main")),
        parentIssueNumber: pNum,
        issueComments: cmts.map((c) => this.ar.rehydrateComment(c)),
        commitAuthor: author,
        runUrl: new vo.TextVo(str(r.runUrl) || this.cfg.runUrl(repo)),
        artifactDir: new vo.TextVo(dir),
        reloadLatestIssue: async () =>
          (await this.iss.fetchIssue(repo, issue.issueNumber)).dto,
      },
      prepared: dto.ImplementPrepareDto = {
        outcome: OUT[str(r.outcome)] ?? vo.ImplementPrepareOutcomeVo.Ready,
        workingBranch: sVo(r.workingBranch, (s) => new vo.BranchName(s)),
        baseBranch: sVo(r.baseBranch, (s) => new vo.BranchName(s)),
        isProjectBranch: new vo.FlagVo(Boolean(r.isProjectBranch)),
        lockKey: new vo.TextVo(String(r.lockKey ?? "")),
        baseSha: sVo(r.baseSha, vo.CommitSha.of),
        expectedRemote: sVo(r.expectedRemote, vo.CommitSha.of),
        resume,
        resumeDiff: new vo.TextVo(str(r.resumeDiff)),
        currentIssueBody:
          sOr(r.currentIssueBody, (s) => new vo.BodyVo(s)) ?? issue.body,
        pullRequestNumber: prNum ?? resume?.pullRequestNumber ?? null,
        contextJson: new vo.TextVo(JSON.stringify(r)),
        parentIssueNumber: pNum,
        escalationReason: sOr(r.escalationReason, (s) => new vo.TextVo(s)),
        escalationStatus: esc,
      };
    return [dir, { context, prepared }];
  }
  async loadThinkInput(): Promise<dto.ImplementThinkStageInputDto> {
    return this.readBundle("implement-think")[1];
  }
  async loadApplyInput(): Promise<dto.ImplementApplyStageInputDto> {
    const [dir, { context, prepared }] = this.readBundle("implement-apply");
    if (prepared.outcome.equals(vo.ImplementPrepareOutcomeVo.EscalatedWait))
      return { context, prepared, thought: null };
    const job = (this.env.STAGE_THINK_JOB_RESULT ?? "").trim(),
      { patchPath, thinkResultPath } = resolveImplementArtifactPaths(dir),
      parsed =
        !job || job === "success"
          ? this.ar.read(patchPath, thinkResultPath)
          : ({
              ok: false,
              reason: `Think job completed with status "${job}".`,
            } as const);
    if (!parsed.ok)
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: new vo.TextVo(parsed.reason),
      };
    const { inlineComments: ic = [], targetReview: tr } = prepared.resume ?? {},
      targets = tr ? this.pm.selectRevisionReplyTargetComments(ic, tr.id) : [],
      revisionSummary = this.ar.parseRevisionSummaryOrNull(
        parsed.rawPatchRecord.revisionSummary,
        targets.map((c) => c.id.getValue()),
      );
    return {
      context,
      prepared,
      thought: {
        artifact: parsed.artifact,
        thinkResult: parsed.thinkResult,
        resultJson: new vo.TextVo(parsed.resultJsonText),
        verifiedChecklistIndices: parsed.verifiedChecklistIndices,
        unmetRequiredIndices: parsed.unmetRequiredIndices,
        qualityGateErrorMessage: parsed.qualityGateErrorMessage,
        agentErrorMessage: parsed.agentErrorMessage,
        revisionSummary,
      },
    };
  }
  persistDirectApplyBundle(input: {
    readonly context: ImplementContextDto;
    readonly prepared: dto.ImplementPrepareDto;
  }): void {
    const { context: ctx, prepared: p } = input,
      dir = (ctx.artifactDir ?? this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir) return;
    const { contextPath } = resolveImplementArtifactPaths(dir);
    if (existsSync(contextPath)) return;
    const { state, title, body, labels } = ctx.issue;
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      contextPath,
      vo.stringifyWithVo({
        outcome: p.outcome,
        lockKey: p.lockKey,
        repository: ctx.issue.repository,
        issueNumber: ctx.issue.issueNumber,
        baseBranch: p.baseBranch ?? null,
        workingBranch: p.workingBranch ?? null,
        isProjectBranch: p.isProjectBranch,
        baseSha: p.baseSha ?? null,
        expectedRemote: p.expectedRemote ?? null,
        pullRequestNumber: p.pullRequestNumber ?? null,
        currentIssueBody: p.currentIssueBody,
        resumeDiff: p.resumeDiff,
        resume: null,
        issue: { state, title, body, labels },
        config: ctx.config,
        defaultBranch: ctx.defaultBranch,
        parentIssueNumber: ctx.parentIssueNumber ?? null,
        issueComments: ctx.issueComments ?? [],
        commitAuthor: ctx.commitAuthor ?? null,
        runUrl: ctx.runUrl ?? null,
        escalationReason: p.escalationReason ?? null,
        escalationStatus: p.escalationStatus ?? null,
      }),
      "utf8",
    );
  }
}
