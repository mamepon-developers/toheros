import { injectable } from "inversify";
import type { EngineOriginDto } from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  CommitSha,
  EngineRef,
  FlagVo,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import type { IEngineOriginLogic } from "../interfaces/IEngineOriginLogic.ts";

const ENGINE_AUDIENCE = "toheros-engine-ref";
const SHA_PATTERN = /^[0-9a-f]{40}$/;
const JOB_WORKFLOW_REF_PATTERN =
  /^([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)\/\.github\/workflows\/[^@\s/][^@\s]*\.ya?ml@(refs\/(?:heads|tags)\/[^\s@]+)$/;

@injectable()
export class EngineOriginLogic implements IEngineOriginLogic {
  parseToken(jwt: string): LogicResult<EngineOriginDto> {
    const parts = typeof jwt === "string" ? jwt.split(".") : [];
    if (parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[1] ?? "")) {
      return fail(ErrorCode.ValidationError, "JWT の形式が不正です。");
    }
    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    } catch {
      return fail(
        ErrorCode.ValidationError,
        "JWT ペイロードを解析できません。",
      );
    }
    return this.verifyPayload(payload);
  }

  verifyPayload(payload: unknown): LogicResult<EngineOriginDto> {
    if (typeof payload !== "object" || payload === null) {
      return fail(ErrorCode.ValidationError, "ペイロードが不正です。");
    }
    const claims = payload as Record<string, unknown>;
    const aud = claims.aud;
    const audValue = Array.isArray(aud) && aud.length === 1 ? aud[0] : aud;
    if (audValue !== ENGINE_AUDIENCE) {
      return fail(
        ErrorCode.ValidationError,
        `aud が ${ENGINE_AUDIENCE} ではありません。`,
      );
    }
    if (
      typeof claims.job_workflow_sha !== "string" ||
      !SHA_PATTERN.test(claims.job_workflow_sha)
    ) {
      return fail(
        ErrorCode.ValidationError,
        "job_workflow_sha が 40 桁小文字 16 進ではありません。",
      );
    }
    const match =
      typeof claims.job_workflow_ref === "string"
        ? JOB_WORKFLOW_REF_PATTERN.exec(claims.job_workflow_ref)
        : null;
    if (!match) {
      return fail(
        ErrorCode.ValidationError,
        "job_workflow_ref の形式が不正です。",
      );
    }
    const engineRepo = new RepositorySlug(match[1]);
    const engineRef = new EngineRef(match[2]);
    if (!engineRepo.isValid() || !engineRef.isValid()) {
      return fail(
        ErrorCode.ValidationError,
        "job_workflow_ref の形式が不正です。",
      );
    }
    return ok(ErrorCode.Success, {
      engineRepo,
      engineRef,
      engineSha: new CommitSha(claims.job_workflow_sha),
      isMutableRef: new FlagVo(engineRef.isMutable()),
    });
  }
}
