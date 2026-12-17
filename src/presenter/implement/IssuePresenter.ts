import { inject, injectable } from "inversify";
import {
  CHILD_PR_LINKS_END_MARKER,
  CHILD_PR_LINKS_START_MARKER,
  DEFAULT_AI_LABEL,
  LABEL_HUMAN_DECISION_REQUIRED,
  PR_SECTION_END_MARKER,
  PR_SECTION_START_MARKER,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
} from "../../../core/entities/constants/index.ts";
import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  ChecklistItemDto,
  ClientCreatedIssueDto,
  ReviewGateCommentInputDto,
} from "../../../core/entities/dto/index.ts";
import {
  DEFAULT_LOCALE,
  getMessages,
  type SupportedLocale,
} from "../../../core/entities/i18n/index.ts";
import type {
  ITemplateRenderer,
  TemplateVariables,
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
import type { IIssuePresenter } from "../interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../interfaces/IKanbanPresenter.ts";

const strOf = (l: LabelName | string): string =>
    l instanceof LabelName ? l.getValue() : String(l),
  FENCE_RE = /^\s*(`{3,}|~{3,})/,
  UNCHECKED_RE = /^(\s*[-*]\s+)\[ \](\s+.+)$/;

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
      block = `${PR_SECTION_START_MARKER}\n## Pull Request\n${line}\n${PR_SECTION_END_MARKER}`,
      cur = String(issueBody ?? ""),
      s = cur.indexOf(PR_SECTION_START_MARKER),
      e = cur.indexOf(PR_SECTION_END_MARKER);
    if (s !== -1 && e !== -1 && e > s) {
      const before = cur.slice(0, s),
        after = cur
          .slice(e + PR_SECTION_END_MARKER.length)
          .replace(/^\r?\n+/, "");
      return after ? `${before}${block}\n\n${after}` : `${before}${block}`;
    }
    const rest = cur.replace(/^\r?\n+/, "");
    return rest ? `${block}\n\n${rest}` : block;
  }
  upsertChildPullRequestLink(
    parentBody: string,
    childIssueNumber: number,
    prUrl: string,
    prTitle?: string,
    prNumber?: number,
  ): string {
    const cur = String(parentBody ?? ""),
      trimmedUrl = String(prUrl ?? "").trim(),
      cleanTitle = String(prTitle ?? "")
        .replace(/\s+/g, " ")
        .trim(),
      resolvedPrNum =
        typeof prNumber === "number" &&
        Number.isSafeInteger(prNumber) &&
        prNumber > 0
          ? prNumber
          : Number(/\/pull\/(\d+)(?:[/?#]|$)/.exec(trimmedUrl)?.[1] ?? 0),
      prDisplay =
        resolvedPrNum > 0
          ? cleanTitle
            ? `Refs #${resolvedPrNum} ${cleanTitle}`
            : `Refs #${resolvedPrNum}`
          : cleanTitle
            ? `${trimmedUrl} ${cleanTitle}`
            : trimmedUrl,
      legacyPrefix = `- #${childIssueNumber}:`,
      newPrefix = `- Refs #${childIssueNumber}:`,
      line = `${newPrefix} ${prDisplay}`,
      s = cur.indexOf(CHILD_PR_LINKS_START_MARKER),
      e = cur.indexOf(CHILD_PR_LINKS_END_MARKER);
    if (s !== -1 && e !== -1 && e > s) {
      const inner = cur
          .slice(s + CHILD_PR_LINKS_START_MARKER.length, e)
          .split(/\r?\n/)
          .filter(
            (l) =>
              l.trim() !== "" &&
              l.trim() !== "## Child Pull Requests" &&
              l.trim() !== "## Pull Request",
          ),
        idx = inner.findIndex((l) => {
          const t = l.trim();
          return t.startsWith(newPrefix) || t.startsWith(legacyPrefix);
        });
      if (idx === -1) inner.push(line);
      else inner[idx] = line;
      return `${cur.slice(0, s)}${CHILD_PR_LINKS_START_MARKER}\n## Pull Request\n${inner.join("\n")}\n${cur.slice(e)}`;
    }
    const block = `${CHILD_PR_LINKS_START_MARKER}\n## Pull Request\n${line}\n${CHILD_PR_LINKS_END_MARKER}`,
      trimmed = cur.replace(/\s+$/, "");
    return trimmed ? `${trimmed}\n\n${block}` : block;
  }
  async linkChildPullRequestToParent(
    repository: RepositorySlug,
    parentIssueNumber: IssueNumber,
    childIssueNumber: IssueNumber,
    prUrl: string,
    prTitle?: string,
    prNumber?: number,
    trackerScope?: TrackerScopeVo,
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
      );
    if (next !== current)
      await this.issueApi.updateBody(scope, parentIssueNumber, next);
  }
  extractUncheckedChecklist(markdown: string): readonly ChecklistItemDto[] {
    const lines = String(markdown ?? "").split(/\r?\n/),
      items: ChecklistItemDto[] = [];
    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (FENCE_RE.test(line)) {
        inFence = !inFence;
        continue;
      }
      const m = !inFence ? line.match(UNCHECKED_RE) : null;
      if (!m) continue;
      const indent = m[1].match(/^\s*/)?.[0].length ?? 0,
        details: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j];
        if (!next.trim() || FENCE_RE.test(next) || /^\s*#{1,6}\s+/.test(next))
          break;
        const lm = next.match(/^(\s*)[-*]\s+/),
          nextIndent = next.match(/^\s*/)?.[0].length ?? 0;
        if ((lm && lm[1].length <= indent) || (!lm && nextIndent <= indent))
          break;
        details.push(next.trim());
      }
      items.push({
        index: new CountVo(items.length),
        text: new TextVo(m[2].trim()),
        details: new TextVo(details.join("\n")),
      });
    }
    return items;
  }
  applyVerifiedChecklist(
    markdown: string,
    verifiedIndices: readonly number[],
  ): string {
    const set = new Set(verifiedIndices);
    if (set.size === 0) return String(markdown ?? "");
    let inFence = false,
      idx = 0;
    return String(markdown ?? "")
      .split("\n")
      .map((line) => {
        // CRLF 行の末尾 `\r` を分離して判定し、書き換え時に元の改行コードを保持する。
        const eol = line.endsWith("\r") ? "\r" : "",
          content = eol ? line.slice(0, -1) : line;
        if (FENCE_RE.test(content)) {
          inFence = !inFence;
          return line;
        }
        const m = !inFence ? content.match(UNCHECKED_RE) : null;
        return m ? (set.has(idx++) ? `${m[1]}[x]${m[2]}${eol}` : line) : line;
      })
      .join("\n");
  }
  formatProjectIntegrationPrLine(
    pr?: { readonly number: number; readonly htmlUrl?: string | null } | null,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    const msg = getMessages(locale),
      url = String(pr?.htmlUrl ?? "").trim();
    return pr
      ? msg.projectIntegrationPrCreatedLine(
          url || `#${pr.number}`,
          PROJECT_INTEGRATION_PR_LINE_MARKER,
        )
      : msg.projectIntegrationPrPendingLine(PROJECT_INTEGRATION_PR_LINE_MARKER);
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
    pr?: { readonly number: number; readonly htmlUrl?: string | null } | null,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    // 統合 PR ブロックは Issue を開いた直後に目に入るよう、常に本文の先頭へ配置する。
    // 既存のマーカーブロックおよび旧 1 行形式（本文下部にあるものを含む）は除去してから先頭へ再挿入するため、
    // 何度 upsert しても 1 ブロックだけになる（冪等）。フェンス内・引用内のマーカーは対象外。
    const cur = String(body ?? ""),
      eol = cur.includes("\r\n") ? "\r\n" : "\n",
      block = this.formatProjectIntegrationPrLine(pr, locale).replace(
        /\r?\n/g,
        eol,
      ),
      rawLines = cur.split("\n"),
      lineAt = (idx: number): string =>
        (rawLines[idx] ?? "").replace(/\r$/, ""),
      kept: string[] = [];
    let inFence = false,
      dropNextBlank = false,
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
          const prev = kept[kept.length - 1];
          dropNextBlank = prev === undefined || prev.trim() === "";
          i = cursor;
          continue;
        }
        if (l.trimEnd().endsWith(PROJECT_INTEGRATION_PR_LINE_MARKER)) {
          // 除去した旧 1 行形式の前後が空行なら空行が二重にならないよう後ろ側を詰める。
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
    const rest = kept.join("\n").replace(/^\s+/, "").replace(/\s+$/, "");
    return rest ? `${block}${eol}${eol}${rest}${eol}` : `${block}${eol}`;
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
  ): Promise<void> {
    await this.addLabels(
      repository,
      issueNumber,
      [LABEL_HUMAN_DECISION_REQUIRED],
      trackerScope,
    );
    await this.removeAiLabel(repository, issueNumber, aiLabel, trackerScope);
    const msgs = getMessages(locale);
    const body = category
      ? `${msgs.waitReasonLabels[category]}\n\n${reason}`
      : reason;
    await this.postComment(
      repository,
      issueNumber,
      msgs.waitEscalationComment(body),
      trackerScope,
    );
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
