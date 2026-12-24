import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getMessages,
  MESSAGES,
  type MessageCatalog,
} from "../core/entities/constants/MessagesConst.ts";
import {
  CommitSha,
  DisplayLocale,
  FlagVo,
  RiskMatrixVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IKanbanLogic } from "../src/logic/interfaces/IKanbanLogic.ts";
import type { IReleasePromotionLogic } from "../src/logic/interfaces/IReleasePromotionLogic.ts";
import type { IRevisionLogic } from "../src/logic/interfaces/IRevisionLogic.ts";
import type { IRiskLogic } from "../src/logic/interfaces/IRiskLogic.ts";

describe("MessagesConst and logic-layer i18n (#308)", () => {
  const container = createContainer({});
  const kanbanLogic = container.get<IKanbanLogic>(DI_TYPES.KanbanLogic);
  const revisionLogic = container.get<IRevisionLogic>(DI_TYPES.RevisionLogic);
  const releasePromotionLogic = container.get<IReleasePromotionLogic>(
    DI_TYPES.ReleasePromotionLogic,
  );
  const riskLogic = container.get<IRiskLogic>(DI_TYPES.RiskLogic);

  it("exposes MESSAGES and getMessages(locale) with identical keys across ja and en", () => {
    const jaKeys = Object.keys(MESSAGES.ja).sort();
    const enKeys = Object.keys(MESSAGES.en).sort();
    assert.deepEqual(jaKeys, enKeys);
    assert.equal(getMessages(), MESSAGES.ja);
    assert.equal(getMessages("ja"), MESSAGES.ja);
    assert.equal(getMessages("en"), MESSAGES.en);
    assert.equal(getMessages(DisplayLocale.Ja), MESSAGES.ja);
    assert.equal(getMessages(DisplayLocale.En), MESSAGES.en);

    const en: MessageCatalog = getMessages("en");
    assert.match(en.revisionMaxIterationsExceededReason(3, 4), /3/);
    assert.match(en.protectedPathConflictReason(".github/a.yml"), /\.github/);
  });

  it("supports trailing optional locale in KanbanLogic, PrMergeLogic, and RiskLogic", () => {
    assert.equal(
      kanbanLogic.formatHumanIssueComments([]),
      kanbanLogic.formatHumanIssueComments([], 6000, "ja"),
    );
    assert.match(
      kanbanLogic.formatHumanIssueComments([], 6000, "en"),
      /no supplemental comments/i,
    );

    const summaryInput = {
      reviewerLogin: "alice",
      iteration: 1,
      maxIterations: 3,
      commitSha: CommitSha.of("abcdef1234560000000000000000000000000000"),
      summary: "Fixed bug",
      changedFiles: ["src/a.ts"],
    };
    assert.equal(
      revisionLogic.buildRevisionSummaryComment(summaryInput),
      revisionLogic.buildRevisionSummaryComment(summaryInput, "ja"),
    );
    const enSummary = revisionLogic.buildRevisionSummaryComment(
      summaryInput,
      "en",
    );
    assert.match(enSummary, /### Revision Summary/);
    assert.match(enSummary, /### Changed Files/);

    const conflictEn = releasePromotionLogic.evaluateMergeConflictAction(
      { mergeable: false, autoRebaseOnConflict: new FlagVo(false) },
      "en",
    );
    assert.equal(conflictEn.action.getValue(), "escalate_wait");
    assert.match(conflictEn.reason.getValue(), /automatic rebase is disabled/i);

    const authEn = releasePromotionLogic.canAttemptAiConflictResolution(
      { conflictedFiles: ["src/a.ts"], hasAnthropicAuth: false },
      "en",
    );
    assert.equal(authEn.allowed, false);
    assert.match(authEn.reason, /Anthropic/i);

    const emptyMatrix = RiskMatrixVo.fromPlain({
      Low: { Low: false, Medium: false, High: false },
      Medium: { Low: false, Medium: false, High: false },
      High: { Low: false, Medium: false, High: false },
    });
    assert.equal(
      riskLogic.formatAllowedRiskCells(emptyMatrix),
      riskLogic.formatAllowedRiskCells(emptyMatrix, "ja"),
    );
    assert.match(riskLogic.formatAllowedRiskCells(emptyMatrix, "en"), /None/i);
  });
});
