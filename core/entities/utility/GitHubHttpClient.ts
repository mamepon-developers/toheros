import {
  DEFAULT_GITHUB_MAX_RETRIES,
  DEFAULT_GITHUB_RETRY_BASE_DELAY_MS,
  DEFAULT_GITHUB_RETRY_MAX_DELAY_MS,
  GITHUB_ACCEPT_HEADER,
  GITHUB_API_BASE_URL,
  GITHUB_API_VERSION,
  GITHUB_GRAPHQL_URL,
  GITHUB_USER_AGENT,
  HTTP_STATUS_FORBIDDEN,
  HTTP_STATUS_NO_CONTENT,
  MAX_GRAPHQL_ERROR_PREVIEW_CHARS,
  MS_PER_SECOND,
  RETRYABLE_HTTP_STATUS_CODES,
} from "../constants/index.ts";
import { AppError, ErrorCode } from "../errors/index.ts";
import { type ILogger, Logger } from "./Logger.ts";

export interface IGitHubHttpClient {
  rest<T = unknown>(path: string, init?: RequestInit): Promise<T>;
  restText?(path: string, init?: RequestInit): Promise<string>;
  graphql<T = Record<string, unknown>>(
    query: string,
    variables?: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
  ): Promise<T>;
}

export type GitHubHttpClientOptions = {
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  baseUrl?: string;
  logger?: ILogger;
};

/** Error raised for a non-2xx GitHub REST response (after retries). */
export class GitHubHttpError extends AppError {
  readonly status: number;
  constructor(message: string, status: number) {
    super(ErrorCode.ExternalServiceError, message);
    this.name = "GitHubHttpError";
    this.status = status;
  }
}

const RETRYABLE_STATUSES = new Set<number>(RETRYABLE_HTTP_STATUS_CODES);
export function isRetryableStatus(status: number, bodyText = ""): boolean {
  return (
    RETRYABLE_STATUSES.has(status) ||
    (status === HTTP_STATUS_FORBIDDEN && /secondary rate limit/i.test(bodyText))
  );
}

const TRANSIENT_GRAPHQL_TYPES = new Set([
  "INTERNAL",
  "SERVICE_UNAVAILABLE",
  "RATE_LIMITED",
]);
const TRANSIENT_GRAPHQL_MESSAGE_RE =
  /something went wrong while executing your query|service unavailable|bad gateway|gateway timeout|timed? out|internal server error|temporarily unavailable|secondary rate limit|abuse detection/i;
/** True when every GraphQL `errors` entry is transient (HTTP 200 with RATE_LIMITED / INTERNAL / secondary rate limit, etc.). */
export function isTransientGraphQLError(errors: unknown): boolean {
  return (
    Array.isArray(errors) &&
    errors.length > 0 &&
    errors.every(
      (e: { type?: unknown; message?: unknown } | null) =>
        !!e &&
        typeof e === "object" &&
        (TRANSIENT_GRAPHQL_TYPES.has(String(e.type ?? "").toUpperCase()) ||
          TRANSIENT_GRAPHQL_MESSAGE_RE.test(String(e.message ?? ""))),
    )
  );
}

function parseGraphQLBody<T>(
  status: number,
  bodyText: string,
): { data?: T; errors?: unknown } | null {
  try {
    return bodyText
      ? (JSON.parse(bodyText) as { data?: T; errors?: unknown })
      : null;
  } catch {
    throw new GitHubHttpError(
      `GitHub GraphQL error (${status}): ${bodyText.slice(0, MAX_GRAPHQL_ERROR_PREVIEW_CHARS)}`,
      status,
    );
  }
}

/** Exponential backoff with jitter; honors a numeric `Retry-After` header (seconds), capped at `maxDelayMs`. */
export function computeRetryDelayMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  retryAfter?: string | null,
  randomFn: () => number = Math.random,
): number {
  const retryAfterSec = Number(String(retryAfter ?? "").trim());
  if (retryAfter && Number.isFinite(retryAfterSec) && retryAfterSec > 0)
    return Math.min(retryAfterSec * MS_PER_SECOND, maxDelayMs);
  const jitter = Math.floor(
    randomFn() * Math.max(1, Math.floor(baseDelayMs / 2)),
  );
  return Math.min(baseDelayMs * 2 ** attempt + jitter, maxDelayMs);
}

/** Low-level GitHub REST / GraphQL transport: auth headers + retries only (no business logic). */
export class GitHubHttpClient implements IGitHubHttpClient {
  private readonly headers: Record<string, string>;
  private readonly baseUrl: string;
  private readonly logger: ILogger;
  private readonly opts: Required<
    Omit<GitHubHttpClientOptions, "baseUrl" | "logger">
  >;

  constructor(token: string, options: GitHubHttpClientOptions = {}) {
    if (!token)
      throw new AppError(ErrorCode.Unauthorized, "GitHub token is required.");
    this.headers = {
      Authorization: `Bearer ${token}`,
      Accept: GITHUB_ACCEPT_HEADER,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
      "User-Agent": GITHUB_USER_AGENT,
    };
    const rawBase = (options.baseUrl ?? "").trim().replace(/\/+$/, "");
    this.baseUrl = rawBase || GITHUB_API_BASE_URL;
    const { baseUrl: _ignoredBaseUrl, logger, ...restOpts } = options;
    this.logger = logger ?? new Logger();
    this.opts = {
      fetchFn: fetch,
      sleepFn: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
      randomFn: Math.random,
      maxRetries: DEFAULT_GITHUB_MAX_RETRIES,
      baseDelayMs: DEFAULT_GITHUB_RETRY_BASE_DELAY_MS,
      maxDelayMs: DEFAULT_GITHUB_RETRY_MAX_DELAY_MS,
      ...Object.fromEntries(
        Object.entries(restOpts).filter(([, v]) => v !== undefined),
      ),
    };
  }

  // Full URLs must stay on configured baseUrl so the token never leaks to another origin.
  async rest<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
    const url = path.startsWith("/") ? `${this.baseUrl}${path}` : path;
    if (!url.startsWith(`${this.baseUrl}/`))
      throw new AppError(
        ErrorCode.ValidationError,
        `Refusing to send GitHub token to non-GitHub API URL: ${path}`,
      );
    const { res, bodyText } = await this.request(url, {
      ...init,
      headers: {
        ...this.headers,
        ...((init.headers as Record<string, string> | undefined) ?? {}),
      },
    });
    if (!res.ok)
      throw new GitHubHttpError(
        `GitHub REST ${init.method ?? "GET"} ${path} failed (${res.status}): ${bodyText}`,
        res.status,
      );
    return (
      res.status === HTTP_STATUS_NO_CONTENT || !bodyText
        ? null
        : JSON.parse(bodyText)
    ) as T;
  }

  /**
   * Fetches a plain-text GitHub REST endpoint (e.g. job logs). Follows 3xx redirects manually
   * without forwarding the GitHub `Authorization` header to external blob storage origins.
   */
  async restText(path: string, init: RequestInit = {}): Promise<string> {
    const url = path.startsWith("/") ? `${this.baseUrl}${path}` : path;
    if (!url.startsWith(`${this.baseUrl}/`))
      throw new AppError(
        ErrorCode.ValidationError,
        `Refusing to send GitHub token to non-GitHub API URL: ${path}`,
      );
    const { res, bodyText } = await this.request(url, {
      ...init,
      redirect: "manual",
      headers: {
        ...this.headers,
        Accept: "*/*",
        ...((init.headers as Record<string, string> | undefined) ?? {}),
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location")?.trim() ?? "";
      if (!location.startsWith("https://"))
        throw new GitHubHttpError(
          `GitHub REST ${init.method ?? "GET"} ${path} redirect missing valid https Location`,
          res.status,
        );
      const redirected = await this.opts.fetchFn(location, {
        method: "GET",
        headers: { "User-Agent": GITHUB_USER_AGENT },
      });
      const redirectedText = await redirected.text();
      if (!redirected.ok)
        throw new GitHubHttpError(
          `GitHub log redirect GET failed (${redirected.status})`,
          redirected.status,
        );
      return redirectedText;
    }
    if (!res.ok)
      throw new GitHubHttpError(
        `GitHub REST ${init.method ?? "GET"} ${path} failed (${res.status}): ${bodyText}`,
        res.status,
      );
    return res.status === HTTP_STATUS_NO_CONTENT ? "" : bodyText;
  }

  /** Also retries HTTP 200 responses whose `errors` are all transient (see `isTransientGraphQLError`). */
  async graphql<T = Record<string, unknown>>(
    query: string,
    variables: Record<string, unknown> = {},
    extraHeaders: Record<string, string> = {},
  ): Promise<T> {
    const init: RequestInit = {
      method: "POST",
      headers: { ...this.headers, ...extraHeaders },
      body: JSON.stringify({ query, variables }),
    };
    for (let attempt = 0; ; attempt++) {
      const { res, bodyText } = await this.request(GITHUB_GRAPHQL_URL, init);
      const json = parseGraphQLBody<T>(res.status, bodyText);
      if (res.ok && json?.data && !json.errors) return json.data;
      const retry =
        attempt < this.opts.maxRetries && isTransientGraphQLError(json?.errors);
      if (!retry)
        throw new GitHubHttpError(
          `GitHub GraphQL error: ${JSON.stringify(json?.errors ?? json ?? bodyText)}`,
          res.status,
        );
      await this.backoff(attempt, "GraphQL error");
    }
  }

  private async backoff(
    attempt: number,
    reason: string,
    retryAfter?: string | null,
  ): Promise<void> {
    const { baseDelayMs, maxDelayMs, maxRetries, randomFn } = this.opts;
    const delayMs = computeRetryDelayMs(
      attempt,
      baseDelayMs,
      maxDelayMs,
      retryAfter,
      randomFn,
    );
    this.logger.warn(
      `[github-http] Transient ${reason} (attempt ${attempt + 1}/${maxRetries + 1}); retrying in ${delayMs}ms...`,
    );
    await this.opts.sleepFn(delayMs);
  }

  private async request(
    url: string,
    init: RequestInit,
  ): Promise<{ res: Response; bodyText: string }> {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.opts.fetchFn(url, init);
      } catch (networkErr) {
        if (attempt >= this.opts.maxRetries) throw networkErr;
        await this.backoff(attempt, "network error");
        continue;
      }
      const bodyText =
        res.status === HTTP_STATUS_NO_CONTENT ? "" : await res.text();
      if (
        res.ok ||
        attempt >= this.opts.maxRetries ||
        !isRetryableStatus(res.status, bodyText)
      )
        return { res, bodyText };
      await this.backoff(
        attempt,
        `HTTP ${res.status}`,
        res.headers.get("retry-after"),
      );
    }
  }
}
