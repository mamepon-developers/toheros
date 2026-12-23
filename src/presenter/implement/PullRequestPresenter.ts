import { inject, injectable, optional } from "inversify";
import {
  CHILD_PR_LINKS_END_MARKER,
  CHILD_PR_LINKS_START_MARKER,
  DEFAULT_AI_LABEL,
  DEFAULT_ISSUE_PR_TITLE_TEMPLATE,
  DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
  DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN,
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN,
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_PREFIX_AUTO_RELEASE,
  PR_SECTION_END_MARKER,
  PR_SECTION_START_MARKER,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
  REVISION_CHECK_RUN_NAME,
  UNIFIED_PR_SECTION_END_MARKER,
  UNIFIED_PR_SECTION_START_MARKER,
} from "../../../core/entities/constants/index.ts";
import type {
  ClientCreateCheckRunInputDto,
  ClientCreatePullRequestResultDto,
  IssuePrRenderInputDto,
  ProjectIntegrationPrRenderInputDto,
  RenderedPullRequestDto,
} from "../../../core/entities/dto/index.ts";
import { AppError, ErrorCode } from "../../../core/entities/errors/index.ts";
import {
  DEFAULT_LOCALE,
  getMessages,
  SECTION_HEADINGS,
  type SupportedLocale,
  upsertMetaPathNoticeInBody,
} from "../../../core/entities/i18n/index.ts";
import type {
  ILogger,
  IShellExecutor,
  ITemplateRenderer,
} from "../../../core/entities/utility/index.ts";
import {
  extractUnsatisfiedAcceptanceCriteria,
  Logger,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchCreateResultVo,
  type BranchName,
  type CommitSha,
  CountVo,
  FlagVo,
  IssueKeyVo,
  type IssueNumber,
  type LabelName,
  type PullRequestNumber,
  RepositoryHierarchyRoleVo,
  type RepositorySlug,
  TextVo,
  TitleVo,
  type VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import type { IClientCheckRunApi } from "../../client/interfaces/IClientCheckRunApi.ts";
import type { IClientLabelApi } from "../../client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../../client/interfaces/IClientPullRequestApi.ts";
import type { IClientPullRequestLabelApi } from "../../client/interfaces/IClientPullRequestLabelApi.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanPresenter } from "../interfaces/IKanbanPresenter.ts";
import type {
  IPullRequestPresenter,
  ReleaseCandidatePrRenderInput,
} from "../interfaces/IPullRequestPresenter.ts";

const sanitizeTitle = (raw: string): string =>
  raw
    // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional ASCII/C1 control-character sanitization in PR titles
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/["`$\\]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

/** ja / en 以外のロケールの見出し語を、空白の揺れを許容する正規表現の選択肢へ変換する（ja / en は既存の受理範囲を維持）。 */
const extraHeadingAlternatives = (
  key: "overview" | "decomposedSubIssues",
): string =>
  [
    ...new Set(
      Object.entries(SECTION_HEADINGS)
        .filter(([locale]) => locale !== "ja" && locale !== "en")
        .map(([, headings]) =>
          headings[key]
            .trim()
            .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
            .replace(/\s+/g, "\\s+"),
        ),
    ),
  ]
    .map((alt) => `|${alt}`)
    .join("");

const OVERVIEW_HEADING_RE = new RegExp(
  `^##\\s+(?:\\d+\\.\\s*)?(?:概要(?:・目的)?|Overview(?:\\s*(?:&|and)\\s*Purpose)?${extraHeadingAlternatives("overview")})\\s*$`,
  "i",
);
const SUB_ISSUES_HEADING_RE = new RegExp(
  `^##\\s+(?:分割された子\\s*Issue|Decomposed\\s+Sub-issues${extraHeadingAlternatives("decomposedSubIssues")})\\b`,
  "i",
);

const FENCE_RE = /^\s*(`{3,}|~{3,})/;

function stripMarkerRange(
  source: string,
  startMarker: string,
  endMarker: string,
): string {
  let cur = source;
  while (true) {
    const s = cur.indexOf(startMarker),
      e = cur.indexOf(endMarker);
    if (s === -1 || e === -1 || e <= s) break;
    cur = `${cur.slice(0, s)}${cur.slice(e + endMarker.length)}`;
  }
  return cur;
}

function stripProjectIntegrationPrEntries(source: string): string {
  let withoutPairs = stripMarkerRange(
    source,
    UNIFIED_PR_SECTION_START_MARKER,
    UNIFIED_PR_SECTION_END_MARKER,
  );
  withoutPairs = stripMarkerRange(
    withoutPairs,
    PR_SECTION_START_MARKER,
    PR_SECTION_END_MARKER,
  );
  withoutPairs = stripMarkerRange(
    withoutPairs,
    CHILD_PR_LINKS_START_MARKER,
    CHILD_PR_LINKS_END_MARKER,
  );
  const rawLines = withoutPairs.split("\n"),
    lineAt = (idx: number): string => rawLines[idx] ?? "",
    kept: string[] = [];
  let inFence = false,
    i = 0;
  while (i < rawLines.length) {
    const l = lineAt(i);
    if (FENCE_RE.test(l)) {
      inFence = !inFence;
      kept.push(l);
      i += 1;
      continue;
    }
    if (!inFence && !/^\s*>/.test(l)) {
      if (l.trim() === PROJECT_INTEGRATION_PR_LINE_MARKER) {
        let cursor = i + 1;
        if (
          cursor < rawLines.length &&
          !FENCE_RE.test(lineAt(cursor)) &&
          !/^\s*>/.test(lineAt(cursor)) &&
          /^##\s+Pull\s+Request\s*$/i.test(lineAt(cursor).trim())
        ) {
          cursor += 1;
          let afterBlanks = cursor;
          while (
            afterBlanks < rawLines.length &&
            lineAt(afterBlanks).trim() === ""
          ) {
            afterBlanks += 1;
          }
          if (
            afterBlanks < rawLines.length &&
            !FENCE_RE.test(lineAt(afterBlanks)) &&
            !/^\s*>/.test(lineAt(afterBlanks)) &&
            /^\s*-\s+/.test(lineAt(afterBlanks))
          ) {
            cursor = afterBlanks;
            while (
              cursor < rawLines.length &&
              !FENCE_RE.test(lineAt(cursor)) &&
              !/^\s*>/.test(lineAt(cursor)) &&
              /^\s*-\s+/.test(lineAt(cursor))
            ) {
              cursor += 1;
            }
          }
        }
        i = cursor;
        continue;
      }
      if (l.trimEnd().endsWith(PROJECT_INTEGRATION_PR_LINE_MARKER)) {
        i += 1;
        continue;
      }
    }
    kept.push(l);
    i += 1;
  }
  return kept.join("\n");
}

export function extractOverview(
  body: string | null | undefined,
  maxChars = 1500,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  // 親 Issue 先頭の統合 PR ブロック（および旧 1 行形式）は概要ではないため、統合 PR 本文へ転記しない。
  const cleaned = stripProjectIntegrationPrEntries(
      String(body ?? "").replace(/\r\n?/g, "\n"),
    ).replace(/<!--[\s\S]*?-->/g, ""),
    lines = cleaned.split("\n"),
    h = lines.findIndex((l) => OVERVIEW_HEADING_RE.test(l.trim()));
  let sec = cleaned;
  if (h >= 0) {
    const rest = lines.slice(h + 1),
      end = rest.findIndex((l) => /^#{1,2}\s/.test(l.trim()));
    sec = (end >= 0 ? rest.slice(0, end) : rest).join("\n");
  } else {
    const subIdx = lines.findIndex((l) => SUB_ISSUES_HEADING_RE.test(l.trim()));
    if (subIdx >= 0) {
      sec = lines
        .slice(0, subIdx)
        .join("\n")
        .replace(/(?:^|\n)---\s*$/, "");
    }
  }
  const secLines = sec.split("\n");
  let i = 0;
  while (i < secLines.length && secLines[i].trim() === "") i++;
  if (i < secLines.length && secLines[i].trim().startsWith("|"))
    while (i < secLines.length && secLines[i].trim().startsWith("|")) i++;
  const text = secLines.slice(i).join("\n").trim(),
    chars = Array.from(text);
  return !text
    ? getMessages(locale).noOverview
    : chars.length <= maxChars
      ? text
      : `${chars
          .slice(0, maxChars - 1)
          .join("")
          .trimEnd()}…`;
}

@injectable()
export class PullRequestPresenter implements IPullRequestPresenter {
  constructor(
    @inject(DI_TYPES.TemplateRenderer) private readonly tpl: ITemplateRenderer,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
    @inject(DI_TYPES.ClientLabelApi)
    private readonly ticketLabelApi: IClientLabelApi,
    @inject(DI_TYPES.ClientCheckRunApi)
    @optional()
    private readonly checkRunApi?: IClientCheckRunApi,
    @inject(DI_TYPES.ClientPullRequestLabelApi)
    @optional()
    private readonly pullRequestLabelApi?: IClientPullRequestLabelApi,
    @inject(DI_TYPES.Logger)
    private readonly logger: ILogger = new Logger(),
  ) {}

  /** PR 自体のラベル操作はコードリポジトリ側（`RepositorySlug`）の PR 専用経路を使う。未バインド時は従来経路へ。 */
  private get labelApi(): IClientPullRequestLabelApi {
    return (this.pullRequestLabelApi ??
      this.ticketLabelApi) as IClientPullRequestLabelApi;
  }

  renderTitle(
    template: TitleVo | string | null | undefined,
    vars: {
      readonly ISSUE_NUMBER: number;
      readonly ISSUE_TITLE: string;
      readonly HEAD_BRANCH?: string;
      readonly BASE_BRANCH?: string;
    },
    fallbackTemplate: string,
  ): string {
    const v = {
      ISSUE_NUMBER: vars.ISSUE_NUMBER,
      ISSUE_TITLE: vars.ISSUE_TITLE,
      HEAD_BRANCH: vars.HEAD_BRANCH ?? "",
      BASE_BRANCH: vars.BASE_BRANCH ?? "",
    };
    return (
      sanitizeTitle(this.tpl.renderTemplateString(String(template ?? ""), v)) ||
      sanitizeTitle(this.tpl.renderTemplateString(fallbackTemplate, v))
    );
  }
  private formatIssueReferenceText(
    issueNumber: number,
    keyword: "Refs" | "Closes",
    issueKeyPrefix?: string,
    issueTitle?: string,
  ): string {
    const prefix = String(issueKeyPrefix ?? "").trim(),
      ref = IssueKeyVo.formatWithPrefix(issueNumber, prefix),
      cleanTitle = String(issueTitle ?? "")
        .replace(/\s+/g, " ")
        .trim();
    return cleanTitle ? `${keyword} ${ref} ${cleanTitle}` : `${keyword} ${ref}`;
  }
  ensureLinkedIssueReference(
    body: string,
    issueNumber: IssueNumber,
    keyword: "Refs" | "Closes" = "Refs",
    issueKeyPrefix?: string,
    issueTitle?: string,
  ): string {
    const num = issueNumber.getValue(),
      cur = String(body ?? ""),
      prefix = String(issueKeyPrefix ?? "").trim(),
      pattern = IssueKeyVo.linkedReferencePattern(prefix),
      m = cur.matchAll(pattern).next().value;
    if (m && Number(m[1]) === num) return cur;
    const line = `- ${this.formatIssueReferenceText(num, keyword, prefix, issueTitle)}`,
      rest = cur.replace(/^\s*\n/, "");
    return rest ? `${line}\n\n${rest}` : line;
  }
  renderIssuePr(
    {
      issueNumber,
      issueTitle,
      headBranch,
      baseBranch,
      parentProjectIssueNumber,
      template,
      repoRoot,
      locale: inputLocale,
      issueKeyPrefix,
      repositoryRole,
    }: IssuePrRenderInputDto,
    locale?: SupportedLocale,
  ): RenderedPullRequestDto {
    const resolvedLocale = locale ?? inputLocale?.getValue() ?? DEFAULT_LOCALE,
      role = repositoryRole ?? RepositoryHierarchyRoleVo.Child,
      msg = getMessages(resolvedLocale),
      num = issueNumber.getValue(),
      rawTitle = issueTitle.getValue(),
      prefix = issueKeyPrefix?.getValue(),
      issueRef = this.formatIssueReferenceText(num, "Refs", prefix, rawTitle),
      repoRootStr = repoRoot?.getValue(),
      note = parentProjectIssueNumber?.isValid()
        ? `\n\n${role.localizeTerms(msg.parentProjectBaseBranchNote(parentProjectIssueNumber.getValue(), baseBranch.getValue()))}`
        : "";
    const title = this.renderTitle(
      template?.titleTemplate,
      {
        ISSUE_NUMBER: num,
        ISSUE_TITLE: rawTitle,
        HEAD_BRANCH: headBranch.getValue(),
        BASE_BRANCH: baseBranch.getValue(),
      },
      DEFAULT_ISSUE_PR_TITLE_TEMPLATE,
    );
    return {
      title: new TitleVo(title),
      body: new BodyVo(
        this.ensureLinkedIssueReference(
          this.tpl.renderMarkdownTemplateWithOverride(
            "github/pull-request/body.md",
            template?.bodyTemplatePath?.getValue(),
            {
              ISSUE_NUMBER: num,
              ISSUE_TITLE: rawTitle,
              ISSUE_REFERENCE: issueRef,
              HEAD_BRANCH: headBranch.getValue(),
              BASE_BRANCH: baseBranch.getValue(),
              BASE_BRANCH_NOTE: note,
            },
            resolvedLocale !== DEFAULT_LOCALE
              ? { repoRoot: repoRootStr, locale: resolvedLocale }
              : { repoRoot: repoRootStr },
          ),
          issueNumber,
          "Refs",
          prefix,
          rawTitle,
        ),
      ),
    };
  }
  renderProjectIntegrationPr(
    {
      parentIssueNumber,
      parentTitle,
      parentBody,
      subIssues,
      headBranch,
      baseBranch,
      template,
      repoRoot,
      locale: inputLocale,
      issueKeyPrefix,
      repositoryRole,
    }: ProjectIntegrationPrRenderInputDto,
    locale?: SupportedLocale,
  ): RenderedPullRequestDto {
    const resolvedLocale = locale ?? inputLocale?.getValue() ?? DEFAULT_LOCALE,
      role = repositoryRole ?? RepositoryHierarchyRoleVo.Child,
      msg = getMessages(resolvedLocale),
      num = parentIssueNumber.getValue(),
      prefix = issueKeyPrefix?.getValue(),
      repoRootStr = repoRoot?.getValue(),
      cleanTitle = parentTitle.getValue().replace(/\s+/g, " ").trim(),
      issueRef = this.formatIssueReferenceText(
        num,
        "Closes",
        prefix,
        cleanTitle,
      ),
      sorted = [...subIssues].sort(
        (a, b) => a.issueNumber.getValue() - b.issueNumber.getValue(),
      );
    const baseSubIssueList =
      sorted.length === 0
        ? msg.noSubIssues
        : sorted
            .map((s) => {
              const t = (s.title?.getValue() ?? "").replace(/\s+/g, " ").trim(),
                subNum = s.issueNumber.getValue();
              return `- ${this.formatIssueReferenceText(subNum, "Refs", prefix, t)}`;
            })
            .join("\n");
    const hasSubIssueBodies = sorted.some(
        (s) => s.body !== undefined && s.body !== null,
      ),
      uncheckedPerSubIssue = hasSubIssueBodies
        ? sorted.flatMap((s) => {
            const items = s.body
              ? extractUnsatisfiedAcceptanceCriteria(s.body.getValue())
              : [];
            if (items.length === 0) return [];
            const t = (s.title?.getValue() ?? "").replace(/\s+/g, " ").trim(),
              ref = IssueKeyVo.formatWithPrefix(
                s.issueNumber.getValue(),
                String(prefix ?? "").trim(),
              ),
              header = t ? `- ${ref} ${t}` : `- ${ref}`,
              lines = items
                .map((item) => `  - [ ] ${item.text.getValue()}`)
                .join("\n");
            return [`${header}\n${lines}`];
          })
        : [],
      uncheckedHeading =
        resolvedLocale === "ja"
          ? "### 子 Issue の未チェック受け入れ条件"
          : "### Unchecked Acceptance Criteria in Sub-issues",
      uncheckedSection = hasSubIssueBodies
        ? `${uncheckedHeading}\n\n${
            uncheckedPerSubIssue.length > 0
              ? uncheckedPerSubIssue.join("\n")
              : msg.none
          }`
        : "",
      list = uncheckedSection
        ? `${baseSubIssueList}\n\n${uncheckedSection}`
        : baseSubIssueList;
    const overview = extractOverview(
      parentBody?.getValue(),
      1500,
      resolvedLocale,
    );
    const vars = {
      ISSUE_NUMBER: num,
      ISSUE_TITLE: cleanTitle,
      ISSUE_REFERENCE: issueRef,
      PROJECT_OVERVIEW: overview,
      SUB_ISSUE_LIST: list,
      HEAD_BRANCH: headBranch.getValue(),
      BASE_BRANCH: baseBranch.getValue(),
    };
    const tokenTitle = "\u0000ISSUE_TITLE\u0000",
      tokenRef = "\u0000ISSUE_REFERENCE\u0000",
      tokenOverview = "\u0000PROJECT_OVERVIEW\u0000",
      tokenSubList = "\u0000SUB_ISSUE_LIST\u0000",
      rawBody = this.tpl.renderMarkdownTemplateWithOverride(
        "github/pull-request/project-body.md",
        template?.bodyTemplatePath?.getValue(),
        {
          ...vars,
          ISSUE_TITLE: tokenTitle,
          ISSUE_REFERENCE: tokenRef,
          PROJECT_OVERVIEW: tokenOverview,
          SUB_ISSUE_LIST: tokenSubList,
        },
        resolvedLocale !== DEFAULT_LOCALE
          ? { repoRoot: repoRootStr, locale: resolvedLocale }
          : { repoRoot: repoRootStr },
      ),
      localizedBody = role
        .localizeTerms(rawBody)
        .replaceAll(tokenTitle, () => cleanTitle)
        .replaceAll(tokenRef, () => issueRef)
        .replaceAll(tokenOverview, () => overview)
        .replaceAll(tokenSubList, () => list);
    const fallbackTitle = role.isParent
      ? resolvedLocale !== "ja"
        ? DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN
        : DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE
      : resolvedLocale !== "ja"
        ? DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN
        : DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE;
    return {
      title: new TitleVo(
        this.renderTitle(template?.titleTemplate, vars, fallbackTitle),
      ),
      body: new BodyVo(
        this.ensureLinkedIssueReference(
          localizedBody,
          parentIssueNumber,
          "Closes",
          prefix,
          cleanTitle,
        ),
      ),
    };
  }
  /**
   * 収録 PR を バージョン → 親 PR → 子 PR のネストリストに整形する。
   * parentNumber を持つ PR が無い場合は従来どおりフラットな一覧とする。
   */
  private renderIncludedPrList(
    version: string,
    prs: ReleaseCandidatePrRenderInput["includedPullRequests"],
  ): string {
    const sorted = [...prs].sort((a, b) => a.number - b.number),
      line = (s: { number: number; title?: string | null }, indent: string) => {
        const t = String(s.title ?? "")
          .replace(/\s+/g, " ")
          .trim();
        return t
          ? `${indent}- Refs #${s.number} ${t}`
          : `${indent}- Refs #${s.number}`;
      };
    if (!sorted.some((s) => s.parentNumber != null))
      return sorted.map((s) => line(s, "")).join("\n");
    const numbers = new Set(sorted.map((s) => s.number)),
      isChild = (s: { number: number; parentNumber?: number | null }) =>
        s.parentNumber != null &&
        s.parentNumber !== s.number &&
        numbers.has(s.parentNumber),
      lines = [`- v${version.replace(/^v/, "")}`];
    for (const root of sorted.filter((s) => !isChild(s))) {
      lines.push(line(root, "  "));
      for (const child of sorted.filter(
        (c) => isChild(c) && c.parentNumber === root.number,
      ))
        lines.push(line(child, "    "));
    }
    return lines.join("\n");
  }
  renderReleaseCandidatePr(
    {
      version,
      bump,
      headBranch,
      baseBranch,
      includedPullRequests,
      closesIssueNumbers = [],
      template,
      repoRoot,
      locale: inputLocale,
    }: ReleaseCandidatePrRenderInput,
    locale?: SupportedLocale,
  ): {
    readonly title: string;
    readonly body: string;
  } {
    const resolvedLocale = locale ?? inputLocale ?? DEFAULT_LOCALE,
      msg = getMessages(resolvedLocale),
      list =
        includedPullRequests.length === 0
          ? msg.noSubIssues
          : this.renderIncludedPrList(version, includedPullRequests),
      vars = {
        VERSION: version,
        VERSION_LABEL: bump.toLabel(),
        INCLUDED_PR_LIST: list,
        HEAD_BRANCH: headBranch.getValue(),
        BASE_BRANCH: baseBranch.getValue(),
      };
    const renderedBody = this.tpl.renderMarkdownTemplateWithOverride(
        "github/pull-request/release-body.md",
        typeof template?.bodyTemplatePath === "string"
          ? template.bodyTemplatePath
          : template?.bodyTemplatePath?.getValue(),
        vars,
        resolvedLocale !== DEFAULT_LOCALE
          ? { repoRoot, locale: resolvedLocale }
          : { repoRoot },
      ),
      closesLines = [...new Set(closesIssueNumbers)]
        .filter((n) => Number.isSafeInteger(n) && n > 0)
        .sort((a, b) => a - b)
        .map((n) => `- Closes #${n}`);
    return {
      title: this.renderTitle(
        template?.titleTemplate,
        { ISSUE_NUMBER: 0, ISSUE_TITLE: version, ...vars },
        `release: v${version}`,
      ),
      body:
        closesLines.length > 0
          ? `${closesLines.join("\n")}\n\n${renderedBody}`
          : renderedBody,
    };
  }
  private parseExistingReleaseCandidateBody(existingBody: string): {
    readonly prs: ReadonlyArray<{ number: number; title?: string | null }>;
    readonly closes: readonly number[];
  } {
    const prs: Array<{ number: number; title?: string | null }> = [],
      closes: number[] = [];
    for (const rawLine of existingBody.split(/\r?\n/)) {
      const closeMatch = /^\s*(?:[-*]\s+)?Closes\s+#(\d+)(?:\s+.*)?$/i.exec(
        rawLine,
      );
      if (closeMatch) {
        closes.push(Number(closeMatch[1]));
        continue;
      }
      const prMatch = /^\s*-\s+(?:Refs\s+)?#(\d+)(?:\s+(.*))?$/i.exec(rawLine);
      if (prMatch) {
        prs.push({
          number: Number(prMatch[1]),
          title: prMatch[2]?.trim() || null,
        });
      }
    }
    return { prs, closes };
  }

  async createOrUpdateReleaseCandidatePr(
    repository: RepositorySlug,
    input: ReleaseCandidatePrRenderInput & {
      readonly reviewers?: readonly string[];
    },
  ): Promise<{
    readonly pullRequestNumber: PullRequestNumber;
    readonly htmlUrl: string;
    readonly created?: boolean;
  }> {
    const existing = await this.prApi.findOpenByHead(
      repository,
      input.headBranch,
    );
    let mergedInput: ReleaseCandidatePrRenderInput = input;
    if (existing && typeof this.prApi.get === "function") {
      const current = await this.prApi
        .get(repository, existing.pullRequestNumber)
        .catch(() => null);
      if (current) {
        const parsed = this.parseExistingReleaseCandidateBody(
            current.body.getValue(),
          ),
          byNum = new Map<
            number,
            {
              number: number;
              title?: string | null;
              parentNumber?: number | null;
            }
          >();
        for (const p of parsed.prs) byNum.set(p.number, p);
        for (const p of input.includedPullRequests) byNum.set(p.number, p);
        mergedInput = {
          ...input,
          includedPullRequests: [...byNum.values()],
          closesIssueNumbers: [
            ...parsed.closes,
            ...(input.closesIssueNumbers ?? []),
          ],
        };
      }
    }
    const { title, body } = this.renderReleaseCandidatePr(mergedInput);
    let result: {
      readonly pullRequestNumber: PullRequestNumber;
      readonly htmlUrl: string;
      readonly created?: boolean;
    };
    if (existing) {
      const updated = await this.prApi.update(
        repository,
        existing.pullRequestNumber,
        {
          title: new TitleVo(title),
          body: new BodyVo(body),
          baseBranch: input.baseBranch,
        },
      );
      result = {
        pullRequestNumber: updated.pullRequestNumber,
        htmlUrl: updated.htmlUrl.getValue(),
        created: false,
      };
    } else {
      const createdRes = await this.createOrUpdatePullRequest(repository, {
          headBranch: input.headBranch,
          baseBranch: input.baseBranch,
          title,
          body,
          skipExistingLookup: true,
        }),
        pr = createdRes.pullRequest;
      if (!pr)
        throw new Error("Release candidate pull request was not returned.");
      result = {
        pullRequestNumber: pr.pullRequestNumber,
        htmlUrl: pr.htmlUrl.getValue(),
        created: createdRes.created.getValue(),
      };
    }
    await this.requestReviewers(
      repository,
      result.pullRequestNumber,
      input.reviewers ?? [],
    );
    await this.syncVersionLabel(
      repository,
      result.pullRequestNumber,
      input.bump,
    );
    return result;
  }
  async syncVersionLabel(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    bump: VersionBumpVo,
  ): Promise<void> {
    await this.kanbanPresenter.syncVersionLabel(
      repository,
      pullRequestNumber,
      bump,
      { target: "pull_request" },
    );
  }
  async updatePullRequestBase(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    baseBranch: BranchName,
  ): Promise<void> {
    const current = await this.prApi.get(repository, pullRequestNumber);
    await this.prApi.update(repository, pullRequestNumber, {
      title: new TitleVo(current.title.getValue()),
      body: current.body,
      baseBranch,
    });
  }
  async listTags(repository: RepositorySlug): Promise<string[]> {
    return this.prApi.listTags(repository);
  }
  async remoteBranchExists(
    repository: RepositorySlug,
    branch: BranchName,
  ): Promise<boolean> {
    return this.prApi.branchExists(repository, branch);
  }
  async createRemoteBranchFromBase(
    repository: RepositorySlug,
    branch: BranchName,
    baseBranch: BranchName,
  ): Promise<{ readonly created: boolean }> {
    const outcome = await this.prApi.createBranchFromBase(
      repository,
      branch,
      baseBranch,
    );
    return { created: outcome.equals(BranchCreateResultVo.Created) };
  }
  pushBranch(
    branch: BranchName,
    options: { readonly forceWithLease?: boolean; readonly cwd?: string } = {},
  ): void {
    this.shell.run(
      `git push ${options.forceWithLease ? "--force-with-lease " : ""}-u origin ${shellQuote(branch.getValue())}`,
      { cwd: options.cwd },
    );
  }
  async createOrUpdatePullRequest(
    repository: RepositorySlug,
    {
      headBranch,
      baseBranch,
      title,
      body,
      skipExistingLookup,
      draft,
    }: Parameters<IPullRequestPresenter["createOrUpdatePullRequest"]>[1],
  ): Promise<ClientCreatePullRequestResultDto> {
    const titleVo = title instanceof TitleVo ? title : new TitleVo(title),
      bodyVo = body instanceof BodyVo ? body : new BodyVo(body),
      wantDraft = draft === true;
    if (!skipExistingLookup) {
      const existing = await this.prApi.findOpenByHead(
        repository,
        headBranch,
        baseBranch,
      );
      if (existing) {
        const updated = await this.prApi.update(
          repository,
          existing.pullRequestNumber,
          { title: titleVo, body: bodyVo },
        );
        if (wantDraft && existing.draft?.getValue() !== true) {
          await this.convertToDraft(repository, existing.pullRequestNumber);
        }
        return {
          created: new FlagVo(false),
          pullRequest: wantDraft
            ? { ...updated, draft: new FlagVo(true) }
            : updated,
          conflictReason: null,
        };
      }
    }
    const res = await this.prApi.create(repository, {
      headBranch,
      baseBranch,
      title: titleVo,
      body: bodyVo,
      ...(wantDraft ? { draft: new FlagVo(true) } : {}),
    });
    if (res.created.getValue() && res.pullRequest) {
      return res;
    }
    const raced = await this.prApi.findOpenByHead(
      repository,
      headBranch,
      baseBranch,
    );
    if (raced) {
      if (wantDraft && raced.draft?.getValue() !== true) {
        await this.convertToDraft(repository, raced.pullRequestNumber);
      }
      return {
        created: new FlagVo(false),
        pullRequest: wantDraft ? { ...raced, draft: new FlagVo(true) } : raced,
        conflictReason: res.conflictReason,
      };
    }
    throw new Error(
      res.conflictReason?.getValue() ||
        `Pull request conflict for "${headBranch.getValue()}" -> "${baseBranch.getValue()}", and no open pull request was found.`,
    );
  }
  async convertToDraft(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<void> {
    if (typeof this.prApi.convertToDraft === "function") {
      await this.prApi.convertToDraft(repository, pullRequestNumber);
    }
  }
  async removeAiLabel(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    aiLabel: LabelName | string = DEFAULT_AI_LABEL,
  ): Promise<void> {
    const target = (
      typeof aiLabel === "string" ? aiLabel : aiLabel.getValue()
    ).trim();
    if (!target) return;
    if (
      typeof this.labelApi.listLabels !== "function" ||
      typeof this.labelApi.removeLabel !== "function"
    )
      return;
    try {
      const current = await this.labelApi.listLabels(
          repository,
          pullRequestNumber,
        ),
        targetLower = target.toLowerCase();
      for (const label of current) {
        const name = label.getValue().trim();
        if (name.toLowerCase() === targetLower) {
          await this.labelApi.removeLabel(repository, pullRequestNumber, name);
        }
      }
    } catch {
      // 404 等の削除失敗時も後続の Wait 遷移を失敗させない。
    }
  }
  async upsertBodyNotice(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    noticeBlock: string,
  ): Promise<void> {
    if (
      typeof this.prApi.get !== "function" ||
      typeof this.prApi.update !== "function"
    )
      return;
    const current = await this.prApi.get(repository, pullRequestNumber),
      curBody = current.body.getValue(),
      nextBody = upsertMetaPathNoticeInBody(curBody, noticeBlock);
    if (nextBody !== curBody) {
      await this.prApi.update(repository, pullRequestNumber, {
        title: new TitleVo(current.title.getValue()),
        body: new BodyVo(nextBody),
      });
    }
  }
  async requestReviewers(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    reviewers: readonly string[],
  ): Promise<void> {
    const unique = [
      ...new Set(
        reviewers
          .map((r) => r.trim())
          .filter((r) => Boolean(r) && !r.toLowerCase().endsWith("[bot]")),
      ),
    ];
    if (unique.length > 0)
      await this.prApi.requestReviewers(repository, pullRequestNumber, unique);
  }
  async recordCheckRun(
    repository: RepositorySlug,
    input: ClientCreateCheckRunInputDto,
  ): Promise<boolean> {
    if (!this.checkRunApi) return false;
    return this.checkRunApi.create(repository, input).catch((e) => {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.warn(
        `[check-run] Check Run の記録に失敗しました: ${message}`,
        {
          error: new AppError(
            e instanceof AppError ? e.code : ErrorCode.ExternalServiceError,
            message,
            { cause: e },
          ),
        },
      );
      return false;
    });
  }
  recordRevisionCheckRun(
    repository: RepositorySlug,
    headSha: CommitSha,
    reviewId: CountVo | number,
  ): Promise<boolean> {
    const id = reviewId instanceof CountVo ? reviewId.getValue() : reviewId;
    return this.recordCheckRun(repository, {
      name: new TextVo(REVISION_CHECK_RUN_NAME),
      headSha,
      externalId: new TextVo(String(id)),
      conclusion: new TextVo("success"),
      title: new TextVo("Revision completed"),
      summary: new TextVo(`レビュー ${id} への修正対応が完了しました。`),
    });
  }
  async postComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    body: string,
  ): Promise<void> {
    await this.prApi.createComment(repository, pullRequestNumber, body);
  }
  async addLabels(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void> {
    for (const label of labels)
      await this.kanbanPresenter.ensureLabel(repository, label, {
        target: "pull_request",
      });
    await this.labelApi.addLabels(repository, pullRequestNumber, labels);
  }
  async setAutoReleaseGateLabel(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    eligible: boolean,
  ): Promise<void> {
    await this.kanbanPresenter.ensureLabel(
      repository,
      LABEL_AUTO_RELEASE_ELIGIBLE,
      { target: "pull_request" },
    );
    await this.kanbanPresenter.ensureLabel(
      repository,
      LABEL_AUTO_RELEASE_BLOCKED,
      { target: "pull_request" },
    );
    const current = (
        await this.labelApi.listLabels(repository, pullRequestNumber)
      ).map((l) => l.getValue()),
      labels = [
        ...current.filter(
          (l) => Boolean(l) && !l.startsWith(LABEL_PREFIX_AUTO_RELEASE),
        ),
        eligible ? LABEL_AUTO_RELEASE_ELIGIBLE : LABEL_AUTO_RELEASE_BLOCKED,
      ];
    await this.labelApi.setLabels(repository, pullRequestNumber, labels);
  }
  async clearAutoReleaseGateLabels(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<void> {
    const current = await this.labelApi.listLabels(
      repository,
      pullRequestNumber,
    );
    for (const stale of current.filter((l) =>
      l.getValue().toLowerCase().startsWith(LABEL_PREFIX_AUTO_RELEASE),
    ))
      await this.labelApi.removeLabel(repository, pullRequestNumber, stale);
  }
  async replyToReviewComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commentId: number,
    body: string,
  ): Promise<void> {
    await this.prApi.replyToReviewComment(
      repository,
      pullRequestNumber,
      commentId,
      body,
    );
  }
  async squashMerge(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commitTitle?: string,
    expectedHeadSha?: CommitSha,
  ): Promise<void> {
    await this.prApi.squashMerge(
      repository,
      pullRequestNumber,
      commitTitle,
      expectedHeadSha,
    );
  }
}
