import { injectable } from "inversify";
import type { WorkflowPinDto } from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  CommitSha,
  RepositorySlug,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { IWorkflowPinLogic } from "../interfaces/IWorkflowPinLogic.ts";

const USES_LINE =
  /^\s*(?:-\s+)?uses:\s*["']?([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)(?:\/[^@\s"']*)?@([^\s"'#]+)["']?\s*(?:#\s*(\S+))?/;
const TAG_PATTERN = /^v\d+\.\d+\.\d+$/;

@injectable()
export class WorkflowPinLogic implements IWorkflowPinLogic {
  extractPins(yaml: string): LogicResult<readonly WorkflowPinDto[]> {
    const pins: WorkflowPinDto[] = [];
    for (const line of String(yaml).split(/\r?\n/)) {
      const m = USES_LINE.exec(line);
      if (!m) continue;
      const [, repo, ref, comment = ""] = m;
      if (!CommitSha.of(ref).isValid() || ref !== ref.toLowerCase()) {
        return fail(
          ErrorCode.ValidationError,
          `uses の ref が 40 桁 SHA ではありません: ${repo}@${ref}`,
        );
      }
      if (!TAG_PATTERN.test(comment)) {
        return fail(
          ErrorCode.ValidationError,
          `uses に # vX.Y.Z コメントがありません: ${repo}@${ref}`,
        );
      }
      pins.push({
        repo: new RepositorySlug(repo),
        ref: new TextVo(ref),
        tag: new TextVo(comment),
      });
    }
    return ok(ErrorCode.Success, pins);
  }

  verifyPins(
    yaml: string,
    repo: string,
    tagToCommitSha: ReadonlyMap<string, string>,
  ): LogicResult<readonly WorkflowPinDto[]> {
    const lines = String(yaml)
      .split(/\r?\n/)
      .filter(
        (l) => USES_LINE.exec(l)?.[1]?.toLowerCase() === repo.toLowerCase(),
      );
    const extracted = this.extractPins(lines.join("\n"));
    if (!extracted.success) return extracted;
    const pins = extracted.data ?? [];
    if (pins.length === 0) {
      return fail(
        ErrorCode.ValidationError,
        `${repo} への uses がありません。`,
      );
    }
    for (const pin of pins) {
      const tag = pin.tag.getValue();
      const sha = tagToCommitSha.get(tag);
      if (sha === undefined) {
        return fail(ErrorCode.ValidationError, `タグが存在しません: ${tag}`);
      }
      if (sha.toLowerCase() !== pin.ref.getValue()) {
        return fail(
          ErrorCode.ValidationError,
          `タグ ${tag} のコミット SHA が uses の SHA と一致しません。`,
        );
      }
    }
    return ok(ErrorCode.Success, pins);
  }
}
