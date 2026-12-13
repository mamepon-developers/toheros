import type {
  CommitSha,
  EngineRef,
  FlagVo,
  RepositorySlug,
  TextVo,
} from "../vo/index.ts";

/** OIDC `job_workflow_ref` / `job_workflow_sha` から抽出したエンジンの出所。 */
export interface EngineOriginDto {
  readonly engineRepo: RepositorySlug;
  readonly engineRef: EngineRef;
  readonly engineSha: CommitSha;
  /** `refs/heads/*`（可変ブランチ）の場合 true。 */
  readonly isMutableRef: FlagVo;
}

/** 呼び出しワークフローの `uses: <repo>/<path>@<sha> # vX.Y.Z` 1 件分。 */
export interface WorkflowPinDto {
  readonly repo: RepositorySlug;
  readonly ref: TextVo;
  readonly tag: TextVo;
}
