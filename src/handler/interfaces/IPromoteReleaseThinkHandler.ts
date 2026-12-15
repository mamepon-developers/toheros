import type {
  PatchArtifactDto,
  PromoteReleaseLatestStateDto,
  PromoteReleasePrepareDto,
  PromoteReleaseResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { CommitSha } from "../../../core/entities/vo/index.ts";
import type { AnyPromoteContext } from "./IPromoteReleaseSupport.ts";

/** PromoteReleaseHandler の think 段階と、apply と共有する stale 判定ヘルパー。 */
export interface IPromoteReleaseThinkHandler {
  /** 競合ファイルの解消のみ Claude で行いパッチ化する。 */
  think(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
  ): Promise<LogicResult<PatchArtifactDto | null>>;
  staleResult(ctx: AnyPromoteContext): LogicResult<PromoteReleaseResultDto>;
  /** 前提（PR Open・Issue Open かつ InReview）が崩れていれば true。 */
  isStale(latest: PromoteReleaseLatestStateDto | null): boolean;
  reloadLatest(
    ctx: AnyPromoteContext,
  ): Promise<PromoteReleaseLatestStateDto | null>;
  /** 承認 SHA 不一致: InReview を維持し通知コメントのみ投稿して正常終了する。 */
  skipApprovedShaMismatch(
    ctx: AnyPromoteContext,
    approved: CommitSha | null,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
}
