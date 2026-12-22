import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HUMAN_DECISION_COMMENT_MARKER,
  LABEL_HUMAN_DECISION_REQUIRED,
  UNIFIED_PR_SECTION_END_MARKER,
  UNIFIED_PR_SECTION_START_MARKER,
} from "../core/entities/constants/index.ts";
import {
  getDecisionItemsText,
  SUPPORTED_LOCALES,
} from "../core/entities/i18n/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { extractOverview } from "../src/presenter/implement/PullRequestPresenter.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";

describe("IssuePresenter and PullRequestPresenter i18n (ja / en)", () => {
  it("renders spec body, review gate comment, and Wait comments in ja and en", async () => {
    const c = createContainer({}),
      comments: string[] = [],
      added: string[][] = [];
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      ensureLabel: async () => {},
    } as unknown as IKanbanPresenter);
    c.rebind<IClientLabelApi>(DI_TYPES.ClientLabelApi).toConstantValue({
      addLabels: async (_r: unknown, _n: unknown, l: readonly string[]) => {
        added.push([...l]);
      },
    } as unknown as IClientLabelApi);
    c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
      createComment: async (_r: unknown, _n: unknown, b: string) => {
        comments.push(b);
      },
    } as unknown as IClientIssueApi);
    const iss = c.get<IIssuePresenter>(DI_TYPES.IssuePresenter),
      vars = { IMPACT: "Low", SEVERITY: "Low", AI_LABEL: "AI" };
    assert.equal(iss.renderSpecBody(vars), iss.renderSpecBody(vars, "ja"));
    assert.match(iss.renderSpecBody(vars, "en"), /## 1\. Overview/);

    const gate = {
      pullRequestNumber: new vo.PullRequestNumber(318),
      aiReason: new vo.TextVo("Reason"),
      guardrail: {
        passed: new vo.FlagVo(false),
        changedFilesCount: new vo.CountVo(2),
        totalLinesChanged: new vo.CountVo(12),
        changedFiles: [new vo.TextVo("a.ts")],
        violations: [new vo.TextVo("Violation A")],
      },
      verdict: {
        eligible: new vo.FlagVo(false),
        nextStatus: vo.KanbanStatus.Wait,
        impact: vo.RiskImpact.Low,
        severity: vo.RiskSeverity.Low,
        specAligned: new vo.FlagVo(true),
        hardPassed: new vo.FlagVo(false),
        verdictHeader: new vo.TextVo("VH"),
        nextStepGuide: new vo.TextVo("NSG"),
      },
    };
    assert.equal(
      iss.renderReviewGateComment(gate),
      iss.renderReviewGateComment(gate, "ja"),
    );
    assert.match(
      iss.renderReviewGateComment(gate, "en"),
      /\*\*Detected Hard Guardrail Violations\*\*:/,
    );

    const repo = new vo.RepositorySlug("mamepon-developers/toheros");
    await iss.postWaitComment(repo, new vo.IssueNumber(299), "R-JA");
    await iss.postWaitComment(repo, new vo.IssueNumber(299), "R-EN", "en");
    assert.equal(added[0][0], LABEL_HUMAN_DECISION_REQUIRED);
    assert.ok(comments[0].startsWith(HUMAN_DECISION_COMMENT_MARKER));
    assert.match(comments[0], /⏸️ \*\*人間の判断が必要です/);
    assert.ok(comments[1].startsWith(HUMAN_DECISION_COMMENT_MARKER));
    assert.match(comments[1], /⏸️ \*\*Human decision required/);
  });

  it("renders Issue/Project PRs, extracts ja/en overview, and replaces integration PR lines", () => {
    const c = createContainer({}),
      pr = c.get<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter),
      iss = c.get<IIssuePresenter>(DI_TYPES.IssuePresenter),
      parent = new vo.IssueNumber(264),
      base = new vo.BranchName("feature/base-issue-264"),
      args = {
        issueNumber: new vo.IssueNumber(299),
        issueTitle: new vo.TextVo("Localize"),
        headBranch: new vo.BranchName("feature/issue-299"),
        baseBranch: base,
        parentProjectIssueNumber: parent,
      };
    assert.deepEqual(pr.renderIssuePr(args), pr.renderIssuePr(args, "ja"));
    assert.match(
      pr.renderIssuePr(args, "en").body.getValue(),
      /parent TaskGroup #264/,
    );
    assert.match(
      pr
        .renderIssuePr(
          {
            ...args,
            repositoryRole: vo.RepositoryHierarchyRoleVo.Parent,
          },
          "en",
        )
        .body.getValue(),
      /parent ProjectGroup #264/,
    );

    const projEn = pr.renderProjectIntegrationPr(
      {
        parentIssueNumber: parent,
        parentTitle: new vo.TextVo("Project i18n"),
        parentBody: new vo.BodyVo(
          "## 1. Overview\nInternationalize.\n\n## 2. Next\nSkip",
        ),
        subIssues: [],
        headBranch: base,
        baseBranch: new vo.BranchName("develop"),
      },
      "en",
    );
    assert.match(projEn.title.getValue(), /Merge integration branch/);
    assert.match(projEn.body.getValue(), /\(no sub-issues\)/);

    for (const h of [
      "## 1. 概要・目的",
      "## 概要",
      "## 1. Overview",
      "## Overview",
    ])
      assert.equal(
        extractOverview(`${h}\nSum.\n\n## 2. X\nY`, 1500, "en"),
        "Sum.",
      );
    assert.equal(extractOverview("", 1500, "ja"), "(概要なし)");
    assert.equal(extractOverview("", 1500, "en"), "(no overview)");

    const jaLine = iss.formatProjectIntegrationPrLine(null, "ja"),
      enBody = iss.upsertProjectIntegrationPrLine(
        `Top\n\n${jaLine}\n`,
        { number: 350 },
        "en",
      );
    assert.ok(enBody.includes(UNIFIED_PR_SECTION_START_MARKER));
    assert.match(
      enBody,
      /^<!-- toheros:pr-section:start -->\n## Pull Request\n- Integration PR: Refs #350\n<!-- toheros:pr-section:end -->\n\nTop\n$/,
    );
    assert.equal(enBody.includes("未作成"), false);
    assert.ok(
      iss
        .upsertProjectIntegrationPrLine("Top\n", { number: 351 }, "ja")
        .startsWith(
          `${UNIFIED_PR_SECTION_START_MARKER}\n## Pull Request\n- 統合 PR: Refs #351\n${UNIFIED_PR_SECTION_END_MARKER}\n\nTop`,
        ),
    );

    const urlPr = {
      number: 1151,
      htmlUrl: "https://github.com/mamepon-developers/toheros/pull/1151",
    };
    for (const loc of SUPPORTED_LOCALES) {
      const pending = iss.formatProjectIntegrationPrLine(null, loc),
        created = iss.formatProjectIntegrationPrLine(urlPr, loc),
        label = getDecisionItemsText(loc).prSectionIntegrationPrefix;
      assert.match(
        pending,
        /^<!-- toheros:pr-section:start -->\n## Pull Request\n- .+\n<!-- toheros:pr-section:end -->$/,
        `pending format for ${loc}`,
      );
      assert.equal(
        created,
        `${UNIFIED_PR_SECTION_START_MARKER}\n## Pull Request\n- ${label}: https://github.com/mamepon-developers/toheros/pull/1151\n${UNIFIED_PR_SECTION_END_MARKER}`,
        `created format for ${loc}`,
      );
    }

    assert.equal(
      extractOverview(
        `${iss.formatProjectIntegrationPrLine(urlPr, "ja")}\n\n親 Project の概要テキスト\n\n---\n\n## 分割された子 Issue（Sub-issues）\n1. #1 child`,
        1500,
        "ja",
      ),
      "親 Project の概要テキスト",
    );
    assert.equal(
      extractOverview(
        `${iss.formatProjectIntegrationPrLine(null, "en")}\n\nParent overview text\n\n---\n\n## Decomposed Sub-issues\n1. #1 child`,
        1500,
        "en",
      ),
      "Parent overview text",
    );
  });
});
