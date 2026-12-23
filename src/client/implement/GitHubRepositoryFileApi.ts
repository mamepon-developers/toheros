import { inject, injectable } from "inversify";
import { AppError, ErrorCode } from "../../../core/entities/errors/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
} from "../../../core/entities/utility/index.ts";
import {
  type RepositorySlug,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientRepositoryFileApi } from "../interfaces/IClientRepositoryFileApi.ts";

type RawGitHubContent = {
  type?: string;
  encoding?: string;
  content?: string;
};

/** `.` / `..` / 空のセグメントは URL 正規化で別エンドポイントになり得るため拒否する。 */
const encodeFilePath = (path: string): string => {
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === ".."))
    throw new AppError(
      ErrorCode.ValidationError,
      `Invalid repository file path: ${path}`,
    );
  return segments.map(encodeURIComponent).join("/");
};

/** 元の例外は応答本文を含み得るため、メッセージにも `cause` にも引き継がない。 */
const toRepositoryFileError = (e: unknown, target: string): AppError => {
  const status = e instanceof GitHubHttpError ? e.status : undefined;
  const unauthorized =
    status === 401 ||
    (status === 403 &&
      !/rate limit|abuse detection/i.test((e as GitHubHttpError).message));
  return new AppError(
    unauthorized ? ErrorCode.Unauthorized : ErrorCode.ExternalServiceError,
    `GitHub repository file read failed${status ? ` (${status})` : ""}: ${target}`,
  );
};

@injectable()
export class GitHubRepositoryFileApi implements IClientRepositoryFileApi {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
  ) {}

  async readDefaultBranchFile(
    repository: RepositorySlug,
    path: TextVo,
  ): Promise<TextVo | null> {
    const repo = repository.getValue(),
      filePath = path.getValue(),
      target = `${repo}/${filePath}`,
      url = `/repos/${repo}/contents/${encodeFilePath(filePath)}`;
    let res: RawGitHubContent | null;
    try {
      // `ref` を指定しないことで既定ブランチの内容を読む。
      res = await this.http.rest<RawGitHubContent | null>(url);
    } catch (e) {
      if (e instanceof GitHubHttpError && e.status === 404) return null;
      throw toRepositoryFileError(e, target);
    }
    if (
      res?.type !== "file" ||
      res.encoding !== "base64" ||
      typeof res.content !== "string"
    )
      throw new AppError(
        ErrorCode.ExternalServiceError,
        `GitHub repository file response is not a base64 file: ${target}`,
      );
    return new TextVo(Buffer.from(res.content, "base64").toString("utf8"));
  }
}
