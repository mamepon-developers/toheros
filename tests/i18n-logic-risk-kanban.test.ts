import {
  BodyVo,
  ClientActorVo,
  FlagVo,
  ItemStateVo,
  LabelName,
  RiskMatrixVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LABEL_HUMAN_DECISION_REQUIRED } from "../core/entities/constants/index.ts";
import type { RiskMatrixDto } from "../core/entities/dto/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IKanbanLogic } from "../src/logic/interfaces/IKanbanLogic.ts";
import type { IRiskLogic } from "../src/logic/interfaces/IRiskLogic.ts";

const EMPTY_MATRIX: RiskMatrixDto = RiskMatrixVo.fromPlain({
  Low: { Low: false, Medium: false, High: false },
  Medium: { Low: false, Medium: false, High: false },
  High: { Low: false, Medium: false, High: false },
});

describe("RiskLogic and KanbanLogic i18n (ja / en)", () => {
  const c = createContainer({});
  const risk = c.get<IRiskLogic>(DI_TYPES.RiskLogic);
  const kanban = c.get<IKanbanLogic>(DI_TYPES.KanbanLogic);

  it("formats allowed risk cells and Gate 1 / Gate 2 messages in ja and en", () => {
    assert.equal(
      risk.formatAllowedRiskCells(),
      risk.formatAllowedRiskCells(undefined, "ja"),
    );
    assert.equal(
      risk.formatAllowedRiskCells(undefined, "en"),
      "`Low × Low`, `Low × Medium`, `Medium × Low`",
    );
    assert.equal(
      risk.formatAllowedRiskCells(EMPTY_MATRIX),
      "なし（すべて人間判断）",
    );
    assert.equal(
      risk.formatAllowedRiskCells(EMPTY_MATRIX, "en"),
      "none (all require human decision)",
    );

    const g1HumanLabels = [
      new LabelName("AI"),
      new LabelName(LABEL_HUMAN_DECISION_REQUIRED),
    ];
    const g1HumanDefault = risk.evaluateGate1({ labels: g1HumanLabels });
    const g1HumanEn = risk.evaluateGate1({ labels: g1HumanLabels }, "en");
    assert.deepEqual(
      g1HumanDefault,
      risk.evaluateGate1({ labels: g1HumanLabels }, "ja"),
    );
    assert.match(g1HumanDefault.reason, /ラベルが付与されているため/);
    assert.match(g1HumanEn.reason, /Human action is required/);

    const g1RiskEn = risk.evaluateGate1(
      {
        labels: [
          new LabelName("AI"),
          new LabelName("impact:high"),
          new LabelName("severity:high"),
        ],
      },
      "en",
    );
    assert.equal(g1RiskEn.eligible, false);
    assert.match(g1RiskEn.reason, /outside the allowed matrix/);

    const passInput = {
      guardrailResult: { passed: new FlagVo(true) },
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
    };
    const g2PassDefault = risk.evaluateGate2(passInput);
    const g2PassEn = risk.evaluateGate2(passInput, "en");
    assert.match(g2PassDefault.nextStepGuide.getValue(), /人間のレビュアー/);
    assert.match(g2PassEn.verdictHeader.getValue(), /^✅ \*\*AI Review Gate/);
    assert.match(g2PassEn.nextStepGuide.getValue(), /Once a human reviewer/);

    const g2WaitEn = risk.evaluateGate2(
      {
        guardrailResult: { passed: new FlagVo(false) },
        aiJudgeResult: { impact: "High", severity: "Low", spec_aligned: false },
      },
      "en",
    );
    assert.match(g2WaitEn.verdictHeader.getValue(), /^🛑 \*\*AI Review Gate/);
    assert.match(
      g2WaitEn.nextStepGuide.getValue(),
      /Moved Kanban status to \*\*`Wait`\*\*/,
    );

    const specRes = risk.evaluateSpecWriteEligibility(
      {
        eventAction: "labeled",
        issueState: ItemStateVo.Open,
        issueBody: new BodyVo(""),
        currentLabels: [new LabelName("AI"), new LabelName("status:backlog")],
      },
      "en",
    );
    assert.equal(specRes.eligible, true);
  });

  it("formats human Issue comments with localized headings, truncation, and omission notices", () => {
    assert.equal(kanban.formatHumanIssueComments([]), "(補足コメントなし)");
    assert.equal(
      kanban.formatHumanIssueComments([], 12_000, "en"),
      "(no supplemental comments)",
    );

    const longBody = "x".repeat(4_005);
    const singleEn = kanban.formatHumanIssueComments(
      [
        {
          body: new BodyVo(longBody),
          createdAt: new TextVo("2026-12-09T00:00:00Z"),
          user: ClientActorVo.fromPlain({ login: "alice" }),
        },
      ],
      12_000,
      "en",
    );
    assert.match(singleEn, /^### Comment 1: @alice \(2026-12-09T00:00:00Z\)/);
    assert.ok(singleEn.endsWith("...(truncated due to length)"));

    const singleDefault = kanban.formatHumanIssueComments([
      {
        body: new BodyVo(longBody),
        user: ClientActorVo.fromPlain({ login: "alice" }),
      },
    ]);
    assert.match(singleDefault, /^### コメント 1: @alice/);
    assert.ok(singleDefault.endsWith("...(長文のため省略)"));

    const many = [
      {
        body: new BodyVo("first comment body"),
        user: ClientActorVo.fromPlain({ login: "u1" }),
      },
      {
        body: new BodyVo("second comment body"),
        user: ClientActorVo.fromPlain({ login: "u2" }),
      },
      {
        body: new BodyVo("third comment body"),
        user: ClientActorVo.fromPlain({ login: "u3" }),
      },
    ];
    const omittedEn = kanban.formatHumanIssueComments(many, 50, "en");
    assert.match(
      omittedEn,
      /^\*\(2 older comment\(s\) omitted due to character limit\)\*/,
    );
    assert.match(omittedEn, /### Comment 3: @u3/);
  });
});
