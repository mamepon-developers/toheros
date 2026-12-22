import { inject, injectable } from "inversify";
import {
  CHILD_PR_LINKS_END_MARKER,
  CHILD_PR_LINKS_START_MARKER,
  DEFAULT_AI_LABEL,
  LABEL_HUMAN_DECISION_REQUIRED,
  PR_SECTION_END_MARKER,
  PR_SECTION_START_MARKER,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
  UNIFIED_PR_SECTION_END_MARKER,
  UNIFIED_PR_SECTION_START_MARKER,
} from "../../../core/entities/constants/index.ts";
import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  ChecklistItemDto,
  ClientCreatedIssueDto,
  ReviewGateCommentInputDto,
} from "../../../core/entities/dto/index.ts";
import {
  DEFAULT_LOCALE,
  getDecisionItemsText,
  getMessages,
  renderUnifiedHumanDecisionComment,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "../../../core/entities/i18n/index.ts";
import type {
  ITemplateRenderer,
  TemplateVariables,
} from "../../../core/entities/utility/index.ts";
import {
  applyVerifiedChecklistItems,
  extractUncheckedChecklistItems,
} from "../../../core/entities/utility/index.ts";
import type {
  IssueNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import {
  BodyVo,
  CountVo,
  LabelName,
  TextVo,
  TitleVo,
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../../client/interfaces/IClientLabelApi.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type {
  HumanDecisionCommentOptions,
  IIssuePresenter,
  ProjectIntegrationPrRef,
} from "../interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../interfaces/IKanbanPresenter.ts";

const strOf = (l: LabelName | string): string =>
    l instanceof LabelName ? l.getValue() : String(l),
  FENCE_RE = /^\s*(`{3,}|~{3,})/;

const INTEGRATION_PREFIXES = SUPPORTED_LOCALES.map(
  (loc) => `${getDecisionItemsText(loc).prSectionIntegrationPrefix}:`,
);
const CHILD_HEADINGS = new Set(
  SUPPORTED_LOCALES.map(
    (loc) => `${getDecisionItemsText(loc).prSectionChildHeading}:`,
  ),
);

interface ParsedPrSectionState {
  readonly restBody: string;
  readonly selfPrLines: string[];
  readonly integrationLine: string | null;
  readonly childLines: Array<{ childNum: number; text: string }>;
  readonly eol: string;
}

const parseChildEntryNum = (line: string): number | null => {
  const m = /^\s*[-*]\s+(?:Refs\s+)?#(\d+)\s*:/i.exec(line);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

function stripPairBlock(
  source: string,
  startMarker: string,
  endMarker: string,
): { readonly stripped: string; readonly extractedLines: string[] } {
  const eol = source.includes("\r\n") ? "\r\n" : "\n",
    rawLines = source.split(/\r?\n/),
    kept: string[] = [],
    extractedLines: string[] = [];
  let inFence = false,
    dropNextBlank = false,
    i = 0;
  while (i < rawLines.length) {
    const l = rawLines[i] ?? "";
    if (FENCE_RE.test(l)) {
      inFence = !inFence;
      kept.push(l);
      dropNextBlank = false;
      i += 1;
      continue;
    }
    if (!inFence && !/^\s*>/.test(l) && l.trim() === startMarker) {
      let endIdx = i + 1,
        blockFence = false;
      while (endIdx < rawLines.length) {
        const curLine = rawLines[endIdx] ?? "";
        if (FENCE_RE.test(curLine)) blockFence = !blockFence;
        if (
          !blockFence &&
          !/^\s*>/.test(curLine) &&
          curLine.trim() === endMarker
        )
          break;
        endIdx += 1;
      }
      if (endIdx < rawLines.length) {
        for (let k = i + 1; k < endIdx; k += 1) {
          const cleaned = rawLines[k] ?? "";
          if (
            cleaned.trim() !== "" &&
            !/^##\s+(?:Child\s+)?Pull\s+Requests?\s*$/i.test(cleaned.trim())
          ) {
            extractedLines.push(cleaned);
          }
        }
        const prev = kept[kept.length - 1];
        dropNextBlank = prev === undefined || prev.trim() === "";
        i = endIdx + 1;
        continue;
      }
    }
    if (dropNextBlank && l.trim() === "") {
      dropNextBlank = false;
      i += 1;
      continue;
    }
    dropNextBlank = false;
    kept.push(l);
    i += 1;
  }
  return { stripped: kept.join(eol), extractedLines };
}

function stripLegacyIntegrationBlock(source: string): {
  readonly stripped: string;
  readonly integrationBullet: string | null;
} {
  const rawLines = source.split("\n"),
    lineAt = (idx: number): string => (rawLines[idx] ?? "").replace(/\r$/, ""),
    kept: string[] = [];
  let inFence = false,
    dropNextBlank = false,
    integrationBullet: string | null = null,
    i = 0;
  while (i < rawLines.length) {
    const raw = rawLines[i] ?? "",
      l = raw.replace(/\r$/, "");
    if (FENCE_RE.test(l)) {
      inFence = !inFence;
      kept.push(raw);
      dropNextBlank = false;
      i += 1;
      continue;
    }
    if (!inFence && !/^\s*>/.test(l)) {
      const trimmed = l.trim();
      if (trimmed === PROJECT_INTEGRATION_PR_LINE_MARKER) {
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
            integrationBullet = lineAt(afterBlanks).trim().replace(/^-\s+/, "");
            cursor = afterBlanks + 1;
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
        const prev = kept[kept.length - 1];
        dropNextBlank = prev === undefined || prev.trim() === "";
        i = cursor;
        continue;
      }
      if (l.trimEnd().endsWith(PROJECT_INTEGRATION_PR_LINE_MARKER)) {
        const inline = l
          .replace(PROJECT_INTEGRATION_PR_LINE_MARKER, "")
          .trim()
          .replace(/^-\s+/, "");
        if (inline) integrationBullet = inline;
        const prev = kept[kept.length - 1];
        dropNextBlank = prev === undefined || prev.trim() === "";
        i += 1;
        continue;
      }
    }
    if (dropNextBlank && l.trim() === "") {
      dropNextBlank = false;
      i += 1;
      continue;
    }
    dropNextBlank = false;
    kept.push(raw);
    i += 1;
  }
  return { stripped: kept.join("\n"), integrationBullet };
}

function extractUnifiedPrSectionState(
  rawBody: string,
  locale: SupportedLocale = DEFAULT_LOCALE,
): ParsedPrSectionState {
  const cur = String(rawBody ?? ""),
    eol = cur.includes("\r\n") ? "\r\n" : "\n",
    u = stripPairBlock(
      cur,
      UNIFIED_PR_SECTION_START_MARKER,
      UNIFIED_PR_SECTION_END_MARKER,
    ),
    p = stripPairBlock(
      u.stripped,
      PR_SECTION_START_MARKER,
      PR_SECTION_END_MARKER,
    ),
    c = stripPairBlock(
      p.stripped,
      CHILD_PR_LINKS_START_MARKER,
      CHILD_PR_LINKS_END_MARKER,
    ),
    leg = stripLegacyIntegrationBlock(c.stripped);

  const selfPrLines: string[] = [];
  let integrationLine: string | null = null;
  const childMap = new Map<number, string>();

  const recordChild = (line: string) => {
    const n = parseChildEntryNum(line);
    if (n !== null) {
      const normalized = line.trim().replace(/^[-*]\s+/, "");
      childMap.set(n, normalized);
    }
  };

  for (const line of u.extractedLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const bulletContent = trimmed.replace(/^[-*]\s+/, "");
    if (CHILD_HEADINGS.has(bulletContent)) continue;
    if (/^\s{2,}[-*]\s+/.test(line) || parseChildEntryNum(line) !== null) {
      recordChild(line);
      continue;
    }
    if (INTEGRATION_PREFIXES.some((pfx) => bulletContent.startsWith(pfx))) {
      integrationLine = `- ${bulletContent}`;
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      selfPrLines.push(trimmed);
    }
  }
  for (const line of p.extractedLines) {
    const trimmed = line.trim();
    if (/^[-*]\s+/.test(trimmed) && !selfPrLines.includes(trimmed)) {
      selfPrLines.push(trimmed);
    }
  }
  for (const line of c.extractedLines) {
    recordChild(line);
  }
  if (!integrationLine && leg.integrationBullet) {
    const t = getDecisionItemsText(locale);
    const hasPrefix = INTEGRATION_PREFIXES.some((pfx) =>
      leg.integrationBullet?.startsWith(pfx),
    );
    integrationLine = hasPrefix
      ? `- ${leg.integrationBullet}`
      : `- ${t.prSectionIntegrationPrefix}: ${leg.integrationBullet}`;
  }

  const childLines = [...childMap.entries()].map(([childNum, text]) => ({
    childNum,
    text,
  }));
  const restBody = leg.stripped.replace(/^\s+/, "").replace(/\s+$/, "");
  return { restBody, selfPrLines, integrationLine, childLines, eol };
}

function buildUnifiedPrBlock(lines: readonly string[], eol: string): string {
  return [
    UNIFIED_PR_SECTION_START_MARKER,
    "## Pull Request",
    ...lines,
    UNIFIED_PR_SECTION_END_MARKER,
  ].join(eol);
}

const scopeOf = (
  repository: RepositorySlug,
  trackerScope?: TrackerScopeVo,
): TrackerScopeVo => trackerScope ?? TrackerScopeVo.fromRepository(repository);

@injectable()
export class IssuePresenter implements IIssuePresenter {
  constructor(
    @inject(DI_TYPES.TemplateRenderer) private readonly tpl: ITemplateRenderer,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.ClientIssueApi)
    private readonly issueApi: IClientIssueApi,
    @inject(DI_TYPES.ClientLabelApi)
    private readonly labelApi: IClientLabelApi,
  ) {}

  renderSpecBody(
    variables: TemplateVariables,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    return this.tpl.renderLocalizedMarkdownTemplate(
      "github/issue/spec-body.md",
      locale,
      variables,
    );
  }
  renderReviewGateComment(
    {
      pullRequestNumber,
      guardrail,
      verdict,
      aiReason,
      locale: inputLocale,
    }: ReviewGateCommentInputDto,
    locale?: SupportedLocale,
  ): string {
    const resolvedLocale = locale ?? inputLocale?.getValue() ?? DEFAULT_LOCALE,
      msg = getMessages(resolvedLocale),
      violations =
        guardrail.violations.length > 0
          ? `\n${msg.detectedHardViolationsHeader}\n${guardrail.violations.map((v) => `- ${v.getValue()}`).join("\n")}\n`
          : "";
    return this.tpl.renderLocalizedMarkdownTemplate(
      "github/issue/review-gate-comment.md",
      resolvedLocale,
      {
        VERDICT_HEADER: verdict.verdictHeader.getValue(),
        PR_NUMBER: pullRequestNumber.getValue(),
        CHANGED_FILES_COUNT: guardrail.changedFilesCount.getValue(),
        TOTAL_LINES_CHANGED: guardrail.totalLinesChanged.getValue(),
        HARD_GUARDRAIL_PASSED: String(verdict.hardPassed.getValue()),
        AI_IMPACT: verdict.impact.getValue(),
        AI_SEVERITY: verdict.severity.getValue(),
        SPEC_ALIGNED: String(verdict.specAligned.getValue()),
        AI_REASON: aiReason.getValue(),
        VIOLATIONS_SECTION: violations,
        NEXT_STEP_GUIDE: verdict.nextStepGuide.getValue(),
      },
    );
  }
  private formatPullRequestLinkLine(
    prUrl: string,
    prTitle?: string,
    prNumber?: number,
  ): string {
    const trimmedUrl = String(prUrl ?? "").trim(),
      cleanTitle = String(prTitle ?? "")
        .replace(/\s+/g, " ")
        .trim(),
      resolvedNum =
        typeof prNumber === "number" &&
        Number.isSafeInteger(prNumber) &&
        prNumber > 0
          ? prNumber
          : Number(/\/pull\/(\d+)(?:[/?#]|$)/.exec(trimmedUrl)?.[1] ?? 0),
      ref = resolvedNum > 0 ? `#${resolvedNum}` : trimmedUrl;
    return cleanTitle ? `- Refs ${ref} ${cleanTitle}` : `- Refs ${ref}`;
  }
  upsertPullRequestSection(
    issueBody: string,
    prUrl: string,
    prTitle?: string,
    prNumber?: number,
  ): string {
    const line = this.formatPullRequestLinkLine(prUrl, prTitle, prNumber),
      state = extractUnifiedPrSectionState(issueBody),
      block = buildUnifiedPrBlock([line], state.eol);
    return state.restBody
      ? `${block}${state.eol}${state.eol}${state.restBody}`
      : block;
  }
  upsertChildPullRequestLink(
    parentBody: string,
    childIssueNumber: number,
    prUrl: string,
    prTitle?: string,
    prNumber?: number,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    const trimmedUrl = String(prUrl ?? "").trim(),
      cleanTitle = String(prTitle ?? "")
        .replace(/\s+/g, " ")
        .trim(),
      resolvedPrNum =
        typeof prNumber === "number" &&
        Number.isSafeInteger(prNumber) &&
        prNumber > 0
          ? prNumber
          : Number(
              /\/(?:pull|pr)\/(\d+)(?:[/?#]|$)/.exec(trimmedUrl)?.[1] ?? 0,
            ),
      prDisplay =
        resolvedPrNum > 0
          ? cleanTitle
            ? `Refs #${resolvedPrNum} ${cleanTitle}`
            : `Refs #${resolvedPrNum}`
          : cleanTitle
            ? `${trimmedUrl} ${cleanTitle}`
            : trimmedUrl,
      entryText = `Refs #${childIssueNumber}: ${prDisplay}`,
      state = extractUnifiedPrSectionState(parentBody, locale),
      t = getDecisionItemsText(locale),
      updatedChildren = [...state.childLines];
    const idx = updatedChildren.findIndex(
      (c) => c.childNum === childIssueNumber,
    );
    if (idx === -1)
      updatedChildren.push({ childNum: childIssueNumber, text: entryText });
    else updatedChildren[idx] = { childNum: childIssueNumber, text: entryText };

    const lines: string[] = [];
    if (state.integrationLine) lines.push(state.integrationLine);
    lines.push(`- ${t.prSectionChildHeading}:`);
    for (const c of updatedChildren) {
      lines.push(`  - ${c.text}`);
    }
    const block = buildUnifiedPrBlock(lines, state.eol);
    return state.restBody
      ? `${block}${state.eol}${state.eol}${state.restBody}`
      : block;
  }
  async linkChildPullRequestToParent(
    repository: RepositorySlug,
    parentIssueNumber: IssueNumber,
    childIssueNumber: IssueNumber,
    prUrl: string,
    prTitle?: string,
    prNumber?: number,
    trackerScope?: TrackerScopeVo,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): Promise<void> {
    const scope = scopeOf(repository, trackerScope),
      parent = await this.issueApi.getIssue(scope, parentIssueNumber),
      current = parent.body?.getValue() ?? "",
      next = this.upsertChildPullRequestLink(
        current,
        childIssueNumber.getValue(),
        prUrl,
        prTitle,
        prNumber,
        locale,
      );
    if (next !== current)
      await this.issueApi.updateBody(scope, parentIssueNumber, next);
  }
  extractUncheckedChecklist(markdown: string): readonly ChecklistItemDto[] {
    return extractUncheckedChecklistItems(markdown);
  }
  applyVerifiedChecklist(
    markdown: string,
    verifiedIndices: readonly number[],
  ): string {
    return applyVerifiedChecklistItems(markdown, verifiedIndices);
  }
  private formatIntegrationBulletLine(
    pr?: ProjectIntegrationPrRef | null,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    const t = getDecisionItemsText(locale);
    if (!pr) {
      return `- ${t.prSectionIntegrationPrefix}: ${t.prSectionIntegrationPending}`;
    }
    const cleanTitle = String(pr.title ?? "")
        .replace(/\s+/g, " ")
        .trim(),
      url = String(pr.htmlUrl ?? "").trim();
    if (cleanTitle) {
      return `- ${t.prSectionIntegrationPrefix}: Refs #${pr.number} ${cleanTitle}`;
    }
    if (url) {
      return `- ${t.prSectionIntegrationPrefix}: ${url}`;
    }
    return `- ${t.prSectionIntegrationPrefix}: Refs #${pr.number}`;
  }
  formatProjectIntegrationPrLine(
    pr?: ProjectIntegrationPrRef | null,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    return buildUnifiedPrBlock(
      [this.formatIntegrationBulletLine(pr, locale)],
      "\n",
    );
  }
  upsertSubIssueProgressLinks(
    body: string,
    subIssues: readonly {
      readonly issueNumber: number;
      readonly repository?: string;
      readonly title?: string;
    }[],
  ): string {
    const start = "<!-- toheros:sub-issue-progress:start -->",
      end = "<!-- toheros:sub-issue-progress:end -->",
      cur = String(body ?? ""),
      eol = cur.includes("\r\n") ? "\r\n" : "\n",
      list = subIssues.map(
        (s) =>
          `- [x] ${s.repository ? `${s.repository}` : ""}#${s.issueNumber}${s.title ? ` ${s.title}` : ""}`,
      ),
      block = [start, ...list, end].join(eol),
      from = cur.indexOf(start),
      to = cur.indexOf(end);
    if (from >= 0 && to > from)
      return cur.slice(0, from) + block + cur.slice(to + end.length);
    return cur.trimEnd() === ""
      ? block
      : `${cur.trimEnd()}${eol}${eol}${block}`;
  }
  upsertProjectIntegrationPrLine(
    body: string,
    pr?: ProjectIntegrationPrRef | null,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    const state = extractUnifiedPrSectionState(body, locale),
      t = getDecisionItemsText(locale),
      integrationLine = this.formatIntegrationBulletLine(pr, locale),
      lines: string[] = [integrationLine];
    if (state.childLines.length > 0) {
      lines.push(`- ${t.prSectionChildHeading}:`);
      for (const c of state.childLines) {
        lines.push(`  - ${c.text}`);
      }
    }
    const block = buildUnifiedPrBlock(lines, state.eol);
    return state.restBody
      ? `${block}${state.eol}${state.eol}${state.restBody}${state.eol}`
      : `${block}${state.eol}`;
  }
  async postComment(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
    trackerScope?: TrackerScopeVo,
  ): Promise<void> {
    await this.issueApi.createComment(
      scopeOf(repository, trackerScope),
      issueNumber,
      body,
    );
  }
  async postWaitComment(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    reason: string,
    locale: SupportedLocale = DEFAULT_LOCALE,
    category?: WaitReasonCategory,
    aiLabel: LabelName | string = DEFAULT_AI_LABEL,
    trackerScope?: TrackerScopeVo,
    options?: HumanDecisionCommentOptions,
  ): Promise<void> {
    await this.addLabels(
      repository,
      issueNumber,
      [LABEL_HUMAN_DECISION_REQUIRED],
      trackerScope,
    );
    await this.removeAiLabel(repository, issueNumber, aiLabel, trackerScope);
    const msgs = getMessages(locale),
      commentBody = renderUnifiedHumanDecisionComment({
        locale,
        reason,
        statusLabel: options?.statusLabel,
        categoryLabel: category ? msgs.waitReasonLabels[category] : null,
        pullRequestNumber: options?.pullRequestNumber ?? null,
        decisionItems: options?.decisionItems,
        humanDecisionLabel: LABEL_HUMAN_DECISION_REQUIRED,
        aiLabel: strOf(aiLabel).trim() || DEFAULT_AI_LABEL,
        resumeStatusLabel: options?.resumeStatusLabel,
      });
    await this.postComment(repository, issueNumber, commentBody, trackerScope);
  }
  async removeAiLabel(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    aiLabel: LabelName | string = DEFAULT_AI_LABEL,
    trackerScope?: TrackerScopeVo,
  ): Promise<void> {
    const scope = scopeOf(repository, trackerScope),
      target = strOf(aiLabel).trim();
    if (!target) return;
    if (
      typeof this.labelApi.listLabels !== "function" ||
      typeof this.labelApi.removeLabel !== "function"
    )
      return;
    try {
      const current = await this.labelApi.listLabels(scope, issueNumber),
        targetLower = target.toLowerCase();
      for (const label of current) {
        const name = label.getValue().trim();
        if (name.toLowerCase() === targetLower)
          await this.labelApi.removeLabel(scope, issueNumber, name);
      }
    } catch {
      // 404 等の削除失敗時も Wait 退避や後続コメント投稿を失敗させない。
    }
  }
  async updateIssueBody(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
    trackerScope?: TrackerScopeVo,
  ): Promise<void> {
    await this.issueApi.updateBody(
      scopeOf(repository, trackerScope),
      issueNumber,
      body,
    );
  }
  async closeIssue(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    trackerScope?: TrackerScopeVo,
  ): Promise<void> {
    await this.issueApi.close(scopeOf(repository, trackerScope), issueNumber);
  }
  async createIssue(
    repository: RepositorySlug,
    {
      title,
      body = "",
      labels = [],
    }: {
      readonly title: string;
      readonly body?: string;
      readonly labels?: readonly (LabelName | string)[];
    },
    trackerScope?: TrackerScopeVo,
  ): Promise<ClientCreatedIssueDto> {
    const scope = scopeOf(repository, trackerScope),
      names = labels.map((l) => strOf(l).trim()).filter(Boolean);
    for (const l of names)
      await this.kanbanPresenter.ensureLabel(repository, l, {
        trackerScope: scope,
      });
    return this.issueApi.create(scope, {
      title: new TitleVo(title),
      body: new BodyVo(body),
      labels: names.map((n) => new LabelName(n)),
    });
  }
  async addLabels(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    labels: readonly (LabelName | string)[],
    trackerScope?: TrackerScopeVo,
  ): Promise<void> {
    const scope = scopeOf(repository, trackerScope),
      names = labels.map((l) => strOf(l).trim()).filter(Boolean);
    if (names.length === 0) return;
    for (const l of names)
      await this.kanbanPresenter.ensureLabel(repository, l, {
        trackerScope: scope,
      });
    await this.labelApi.addLabels(scope, issueNumber, names);
  }
  async linkSubIssue(
    repository: RepositorySlug,
    input: Parameters<IIssuePresenter["linkSubIssue"]>[1],
    trackerScope?: TrackerScopeVo,
  ): Promise<void> {
    await this.issueApi.linkSubIssue(scopeOf(repository, trackerScope), {
      parentIssueNumber: input.parentIssueNumber,
      ...(input.parentNodeId !== undefined
        ? {
            parentNodeId:
              input.parentNodeId instanceof TextVo
                ? input.parentNodeId
                : new TextVo(input.parentNodeId),
          }
        : {}),
      childIssueNumber: input.childIssueNumber,
      ...(input.childNodeId !== undefined
        ? {
            childNodeId:
              input.childNodeId instanceof TextVo
                ? input.childNodeId
                : new TextVo(input.childNodeId),
          }
        : {}),
      ...(input.childDatabaseId !== undefined
        ? {
            childDatabaseId:
              input.childDatabaseId instanceof CountVo
                ? input.childDatabaseId
                : new CountVo(input.childDatabaseId),
          }
        : {}),
      ...(input.childRepository !== undefined
        ? { childRepository: input.childRepository }
        : {}),
    });
  }
}
