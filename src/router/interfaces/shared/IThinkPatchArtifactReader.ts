import type {
  PatchArtifactDto,
  RevisionSummaryDto,
  ThinkResultDto,
} from "../../../../core/entities/dto/index.ts";

/** ThinkResult / PatchArtifact の読み取り結果（成功または失敗理由）。 */
export type ThinkPatchArtifactReadResult =
  | {
      readonly ok: true;
      readonly artifact: PatchArtifactDto;
      readonly thinkResult: ThinkResultDto;
      readonly rawPatchRecord: Record<string, unknown>;
      /** think-result.json の原文テキスト。 */
      readonly resultJsonText: string;
    }
  | { readonly ok: false; readonly reason: string };

/** STAGE_ARTIFACT_DIR 上の Think / Patch / RevisionSummary 成果物の読み取りと検証。 */
export interface IThinkPatchArtifactReader {
  /** 成果物ファイルを読み取り検証する。欠落・不正 JSON・スキーマ不正は `ok:false` と理由で返す。 */
  read(
    patchPath: string,
    thinkResultPath: string,
  ): ThinkPatchArtifactReadResult;
  /** RevisionSummary を検証し、許可された返信先のみに絞る。不正・未指定は null。 */
  parseRevisionSummaryOrNull(
    raw: unknown,
    allowedReplyIds: Iterable<number>,
  ): RevisionSummaryDto | null;
}
