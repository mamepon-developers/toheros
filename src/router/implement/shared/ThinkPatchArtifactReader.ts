import { existsSync, readFileSync } from "node:fs";
import { injectable } from "inversify";
import {
  filterRevisionReplies,
  type PatchModeChangeDto,
  parseRevisionSummary,
  parseThinkResult,
  type RevisionSummaryDto,
} from "../../../../core/entities/dto/index.ts";
import { CommitSha, TextVo } from "../../../../core/entities/vo/index.ts";
import type {
  IThinkPatchArtifactReader,
  ThinkPatchArtifactReadResult,
} from "../../interfaces/shared/IThinkPatchArtifactReader.ts";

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
    const parsedThink = parseThinkResult(rawThink);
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
    const modeChanges: PatchModeChangeDto[] = [];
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
        path: new TextVo(mc.path),
        oldMode: new TextVo(mc.oldMode),
        newMode: new TextVo(mc.newMode),
      });
    }
    return {
      ok: true,
      artifact: {
        baseSha: CommitSha.of(p.baseSha),
        patch: new TextVo(p.patch),
        changedFiles: (p.changedFiles as string[]).map((f) => new TextVo(f)),
        modeChanges,
      },
      thinkResult: parsedThink.data,
      rawPatchRecord: p,
      resultJsonText,
    };
  }

  parseRevisionSummaryOrNull(
    raw: unknown,
    allowedReplyIds: Iterable<number>,
  ): RevisionSummaryDto | null {
    const parsed = parseRevisionSummary(raw);
    return parsed.success && parsed.data
      ? filterRevisionReplies(parsed.data, allowedReplyIds)
      : null;
  }
}
