import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WaitReasonCategory } from "../core/entities/constants/index.ts";
import {
  getMessages,
  renderUnifiedHumanDecisionComment,
  SUPPORTED_LOCALES,
} from "../core/entities/i18n/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";

describe("Wait reason category", () => {
  it("has a non-empty label for every category in every locale", () => {
    for (const locale of SUPPORTED_LOCALES)
      for (const cat of Object.values(WaitReasonCategory))
        assert.ok(getMessages(locale).waitReasonLabels[cat].trim().length > 0);
  });

  it("is deterministic and inserts the label only when a category is given", async () => {
    const c = createContainer({}),
      comments: string[] = [];
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      ensureLabel: async () => {},
    } as unknown as IKanbanPresenter);
    c.rebind<IClientLabelApi>(DI_TYPES.ClientLabelApi).toConstantValue({
      addLabels: async () => {},
    } as unknown as IClientLabelApi);
    c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
      createComment: async (_r: unknown, _n: unknown, b: string) => {
        comments.push(b);
      },
    } as unknown as IClientIssueApi);
    const iss = c.get<IIssuePresenter>(DI_TYPES.IssuePresenter),
      repo = new vo.RepositorySlug("mamepon-developers/toheros"),
      n = new vo.IssueNumber(1);
    await iss.postWaitComment(repo, n, "R", "ja");
    await iss.postWaitComment(
      repo,
      n,
      "R",
      "ja",
      WaitReasonCategory.GateRejected,
    );
    await iss.postWaitComment(
      repo,
      n,
      "R",
      "ja",
      WaitReasonCategory.GateRejected,
    );
    const label = getMessages("ja").waitReasonLabels.gate_rejected;
    assert.equal(
      comments[0],
      renderUnifiedHumanDecisionComment({ locale: "ja", reason: "R" }),
    );
    assert.equal(
      comments[1],
      renderUnifiedHumanDecisionComment({
        locale: "ja",
        categoryLabel: label,
        reason: "R",
      }),
    );
    assert.equal(comments[1], comments[2]);
  });
});
