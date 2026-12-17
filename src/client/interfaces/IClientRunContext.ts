import type { ClientEventPayloadDto } from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  Nullable,
  RepositorySlug,
  TextVo,
} from "../../../core/entities/vo/index.ts";

export interface IClientRunContext {
  readEventPayload(): Nullable<ClientEventPayloadDto>;
  repository(): RepositorySlug;
  runUrl(repository?: RepositorySlug): TextVo;
  outputFilePath(): Nullable<TextVo>;
  stepSummaryFilePath?(): Nullable<TextVo>;
  resolveDefaultBranch(
    repository: RepositorySlug,
    eventPayload?: Nullable<ClientEventPayloadDto>,
  ): Promise<BranchName>;
}
