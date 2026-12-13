import { existsSync, readFileSync } from "node:fs";
import { injectable } from "inversify";
import * as dto from "../../../../core/entities/dto/index.ts";
import * as vo from "../../../../core/entities/vo/index.ts";
import type {
  IThinkPatchArtifactReader,
  ThinkPatchArtifactReadResult,
} from "../../interfaces/shared/IThinkPatchArtifactReader.ts";

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const optS = (v: unknown): string | null => (typeof v === "string" ? v : null);
const txt = (v: unknown, nonEmpty = false): vo.TextVo | null =>
  typeof v === "string" && (!nonEmpty || v) ? new vo.TextVo(v) : null;
const assoc = (v: unknown) => vo.AuthorAssociationVo.fromNullable(v);
const toCnt = (v: unknown, n = Number(v ?? 0)): vo.CountVo =>
  new vo.CountVo(Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);
const optCnt = (v: unknown): vo.CountVo | null =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0
    ? new vo.CountVo(v)
    : null;
const cntList = (v: unknown): vo.CountVo[] =>
  Array.isArray(v)
    ? v.flatMap((n) =>
        Number.isInteger(n) && n >= 0 ? [new vo.CountVo(n)] : [],
      )
    : [];
const optAct = (v: unknown): vo.ClientActorVo | null =>
  isObj(v)
    ? vo.ClientActorVo.fromPlain({ login: optS(v.login), type: optS(v.type) })
    : null;
const optSha = (v: unknown): vo.CommitSha | null => {
  const s = typeof v === "string" ? vo.CommitSha.of(v) : null;
  return s?.isValid() ? s : null;
};

@injectable()
export class ThinkPatchArtifactReader implements IThinkPatchArtifactReader {
  read(
    patchPath: string,
    thinkResultPath: string,
  ): ThinkPatchArtifactReadResult {
    if (!existsSync(patchPath) || !existsSync(thinkResultPath)) {
      return {
        ok: false,
        reason: "Missing Think patch or result JSON artifact.",
      };
    }
    let rawThink: unknown,
      rawPatch: unknown,
      resultJsonText = "";
    try {
      resultJsonText = readFileSync(thinkResultPath, "utf8");
      rawThink = JSON.parse(resultJsonText);
      rawPatch = JSON.parse(readFileSync(patchPath, "utf8"));
    } catch (err) {
      return {
        ok: false,
        reason:
          err instanceof Error
            ? err.message
            : "Malformed Think JSON artifacts.",
      };
    }
    const parsedThink = dto.parseThinkResult(rawThink);
    if (!parsedThink.success) {
      return {
        ok: false,
        reason: parsedThink.message ?? "Invalid ThinkResult JSON schema.",
      };
    }
    if (!parsedThink.data) {
      return { ok: false, reason: "Invalid ThinkResult JSON schema." };
    }
    if (
      typeof rawPatch !== "object" ||
      rawPatch === null ||
      Array.isArray(rawPatch)
    ) {
      return { ok: false, reason: "Patch artifact must be a JSON object." };
    }
    const p = rawPatch as Record<string, unknown>;
    if (
      typeof p.baseSha !== "string" ||
      typeof p.patch !== "string" ||
      !Array.isArray(p.changedFiles) ||
      !p.changedFiles.every((f) => typeof f === "string") ||
      !Array.isArray(p.modeChanges)
    ) {
      return { ok: false, reason: "Invalid PatchArtifact JSON structure." };
    }
    const modeChanges: dto.PatchModeChangeDto[] = [];
    for (const entry of p.modeChanges) {
      if (
        typeof entry !== "object" ||
        entry === null ||
        typeof (entry as Record<string, unknown>).path !== "string" ||
        typeof (entry as Record<string, unknown>).oldMode !== "string" ||
        typeof (entry as Record<string, unknown>).newMode !== "string"
      ) {
        return {
          ok: false,
          reason: "Invalid modeChanges entry in PatchArtifact.",
        };
      }
      const mc = entry as { path: string; oldMode: string; newMode: string };
      modeChanges.push({
        path: new vo.TextVo(mc.path),
        oldMode: new vo.TextVo(mc.oldMode),
        newMode: new vo.TextVo(mc.newMode),
      });
    }
    return {
      ok: true,
      artifact: {
        baseSha: vo.CommitSha.of(p.baseSha),
        patch: new vo.TextVo(p.patch),
        changedFiles: (p.changedFiles as string[]).map((f) => new vo.TextVo(f)),
        modeChanges,
      },
      thinkResult: parsedThink.data,
      rawPatchRecord: p,
      resultJsonText,
      verifiedChecklistIndices: cntList(p.verifiedChecklistIndices),
      unmetRequiredIndices: cntList(p.unmetRequiredIndices),
      qualityGateErrorMessage: txt(p.qualityGateErrorMessage, true),
      agentErrorMessage: txt(p.agentErrorMessage, true),
    };
  }

  parseRevisionSummaryOrNull(
    raw: unknown,
    allowedReplyIds: Iterable<number>,
  ): dto.RevisionSummaryDto | null {
    const parsed = dto.parseRevisionSummary(raw);
    return parsed.success && parsed.data
      ? dto.filterRevisionReplies(parsed.data, allowedReplyIds)
      : null;
  }
  rehydrateComment(raw: unknown): dto.ClientIssueCommentDto {
    const o = isObj(raw) ? raw : {},
      res: Record<string, unknown> = {};
    if (o.body !== undefined)
      res.body = o.body === null ? null : new vo.BodyVo(String(o.body));
    if (typeof o.createdAt === "string")
      res.createdAt = new vo.TextVo(o.createdAt);
    if (o.authorAssociation !== undefined)
      res.authorAssociation = assoc(o.authorAssociation);
    if (o.user !== undefined) res.user = optAct(o.user);
    return res as dto.ClientIssueCommentDto;
  }
  rehydrateReview(raw: unknown): dto.ClientPullRequestReviewDto {
    const o = isObj(raw) ? raw : {};
    return {
      id: toCnt(o.id),
      state: vo.PullRequestReviewStateVo.fromNullable(o.state),
      body: typeof o.body === "string" ? new vo.BodyVo(o.body) : null,
      submittedAt: txt(o.submittedAt),
      htmlUrl: txt(o.htmlUrl),
      authorAssociation: assoc(o.authorAssociation),
      user: optAct(o.user),
      commitId: optSha(o.commitId),
    };
  }
  rehydrateReviewComment(raw: unknown): dto.ClientReviewCommentDto {
    const o = isObj(raw) ? raw : {};
    return {
      id: toCnt(o.id),
      pullRequestReviewId: optCnt(o.pullRequestReviewId),
      inReplyToId: optCnt(o.inReplyToId),
      path: new vo.TextVo(optS(o.path) ?? ""),
      line: optCnt(o.line),
      originalLine: optCnt(o.originalLine),
      diffHunk: txt(o.diffHunk),
      body: new vo.BodyVo(optS(o.body) ?? ""),
      authorAssociation: assoc(o.authorAssociation),
      user: optAct(o.user),
    };
  }
  rehydrateReviewResume(raw: unknown): dto.ImplementReviewResumeDto | null {
    if (!isObj(raw) || typeof raw.pullRequestNumber !== "number") return null;
    const ic = Array.isArray(raw.inlineComments) ? raw.inlineComments : [],
      fb = optS(raw.reviewFeedbackMarkdown) ?? "";
    return {
      pullRequestNumber: new vo.PullRequestNumber(raw.pullRequestNumber),
      targetReview: this.rehydrateReview(raw.targetReview),
      inlineComments: ic.map((c) => this.rehydrateReviewComment(c)),
      reviewFeedbackMarkdown: new vo.TextVo(fb),
      iteration: toCnt(raw.iteration ?? 1),
    };
  }
}
