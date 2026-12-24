import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  type IssueContextDto,
  parseDecisionItems,
  parseSpecWriterOutput,
  unwrapParsed,
} from "../core/entities/dto/index.ts";
import { renderDecisionItems } from "../core/entities/i18n/DecisionItemsRenderer.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IWriteSpecHandler } from "../src/handler/interfaces/IWriteSpecHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { createWriteSpecContext } from "./helpers/mocks.ts";

const ROOT = join(import.meta.dirname, "..");
const REPO = new vo.RepositorySlug("mamepon-developers/toheros");

function readPrompt(fileName: string): string {
  return readFileSync(join(ROOT, "prompts", fileName), "utf8");
}

function extractExampleJson(promptSource: string): Record<string, unknown> {
  const blocks = [...promptSource.matchAll(/```json\r?\n([\s\S]*?)```/g)].map(
    (m) => m[1]?.trim() ?? "",
  );
  const exampleBlock = blocks.find((b) =>
    b.includes('"needs_human_decision": true'),
  );
  assert.ok(
    exampleBlock,
    "needs_human_decision: true の JSON 出力例が存在すること",
  );
  return JSON.parse(exampleBlock) as Record<string, unknown>;
}

describe("仕様策定プロンプトの decision_items スキーマとパーサ整合 (#1279)", () => {
  for (const file of ["spec-writer.md", "spec-decider.md"]) {
    it(`prompts/${file} に固定4カテゴリ・選択肢・推奨・推奨理由・false時空配列・OUTPUT_LANGUAGE指示が記載されている`, () => {
      const src = readPrompt(file);
      for (const catId of vo.DECISION_ITEM_CATEGORY_VALUES) {
        assert.ok(src.includes(`"${catId}"`), `${file}: missing ${catId}`);
      }
      for (const jaLabel of [
        "仕様の曖昧さ",
        "設計の選択",
        "考えうるリスク",
        "対象となるスコープ",
      ]) {
        assert.ok(src.includes(jaLabel), `${file}: missing ${jaLabel}`);
      }
      for (const keyword of [
        "decision_items",
        "question",
        "options",
        "label",
        "description",
        "追加で実装してもよい内容",
        "recommendation",
        "recommendation_reason",
        "{{OUTPUT_LANGUAGE}}",
      ]) {
        assert.ok(src.includes(keyword), `${file}: missing ${keyword}`);
      }
      assert.match(
        src,
        /needs_human_decision:\s*false[\s\S]*?空配列\s*`\[\]`\s*または省略/,
        `${file}: needs_human_decision: false 時の空配列または省略指示があること`,
      );
    });
  }

  it("prompts/spec-writer.md に decision_reason を要約として併記する指示が残っている", () => {
    const src = readPrompt("spec-writer.md");
    assert.ok(src.includes("`decision_reason`"));
    assert.match(src, /`decision_reason`.*要約.*従来どおり/);
  });

  it("prompts/spec-writer.md の出力例 JSON が parseSpecWriterOutput で正しくパース・描画される", () => {
    const example = extractExampleJson(readPrompt("spec-writer.md"));
    const parsed = unwrapParsed(parseSpecWriterOutput(example));
    assert.equal(parsed.needsHumanDecision.getValue(), true);
    assert.ok((parsed.decisionReason?.getValue().length ?? 0) > 0);
    assert.equal(parsed.decisionItems.length, 2);
    assert.deepEqual(
      parsed.decisionItems.map((i) => i.category.getValue()),
      ["spec_ambiguity", "scope"],
    );
    for (const item of parsed.decisionItems) {
      assert.ok(item.options.length >= 2);
      assert.equal(item.recommendedIndex?.getValue(), 0);
      assert.ok((item.recommendationReason?.getValue().length ?? 0) > 0);
    }

    const md = renderDecisionItems(parsed.decisionItems, "ja");
    assert.ok(md.includes("#### 仕様の曖昧さ"));
    assert.ok(md.includes("#### 対象となるスコープ"));
    assert.equal(md.match(/✅ 推奨/g)?.length, 2);
    assert.equal(md.match(/推奨理由:/g)?.length, 2);
  });

  it("prompts/spec-decider.md の出力例 JSON が parseDecisionItems と WriteSpecHandler の判断コメント投稿で正しく描画される", async () => {
    const deciderExample = extractExampleJson(readPrompt("spec-decider.md"));
    const items = parseDecisionItems(deciderExample.decision_items);
    assert.equal(items.length, 2);
    assert.deepEqual(
      items.map((i) => i.category.getValue()),
      ["design_choice", "scope"],
    );

    const c = createContainer({});
    const comments: string[] = [];
    const bodies: string[] = [];
    c.rebind(DI_TYPES.KanbanPresenter).toConstantValue({
      ensureLabel: async () => {},
      syncVersionLabel: async () => {},
      syncIssueLabels: async () => {},
      syncIssueKanban: async () => ({ projectItemId: "P1" }),
    });
    c.rebind(DI_TYPES.ClientLabelApi).toConstantValue({
      addLabels: async () => {},
      removeLabel: async () => {},
    });
    c.rebind(DI_TYPES.ClientIssueApi).toConstantValue({
      updateBody: async (_r: unknown, _i: unknown, b: string) =>
        void bodies.push(b),
      createComment: async (_r: unknown, _i: unknown, b: string) =>
        void comments.push(b),
    });
    c.rebind(DI_TYPES.ClaudeRepository).toConstantValue({
      extractJson: <T>(s: string) => JSON.parse(s) as T,
      runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
        if (req.promptFileName?.getValue() === "spec-decider.md") {
          return deciderExample as T;
        }
        throw new Error("spec-writer should not be called");
      },
      runAgent: async () => {},
    });

    const issue: IssueContextDto = {
      repository: REPO,
      issueNumber: new vo.IssueNumber(1279),
      state: vo.ItemStateVo.Open,
      title: new vo.TextVo("feat: 通知機能の追加"),
      body: new vo.BodyVo(""),
      labels: [new vo.LabelName("AI")],
      status: vo.KanbanStatus.Backlog,
      impact: null,
      severity: null,
    };
    const cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic);
    const handler = c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler);

    const resJa = await handler.handle(
      createWriteSpecContext({
        issue,
        config: cfg.normalizeConfig({ language: "ja" }),
        eventAction: "labeled",
      }),
    );
    assert.equal(
      resJa.success && resJa.data?.outcome.getValue(),
      "deferred_blank_human_decision",
    );
    assert.equal(bodies.length, 0);
    assert.equal(comments.length, 1);
    const commentJa = comments[0] ?? "";
    assert.ok(commentJa.includes("⏸️ **人間の判断が必要です"));
    assert.ok(
      commentJa.includes(
        "通知チャネルの設計方式と再送処理の対象スコープについて人間の判断が必要です。",
      ),
    );
    assert.ok(commentJa.includes("#### 設計の選択"));
    assert.ok(commentJa.includes("#### 対象となるスコープ"));
    assert.equal(commentJa.match(/✅ 推奨/g)?.length, 2);
    assert.equal(commentJa.match(/推奨理由:/g)?.length, 2);

    const resEn = await handler.handle(
      createWriteSpecContext({
        issue,
        config: cfg.normalizeConfig({ language: "en" }),
        eventAction: "labeled",
      }),
    );
    assert.equal(
      resEn.success && resEn.data?.outcome.getValue(),
      "deferred_blank_human_decision",
    );
    const commentEn = comments[1] ?? "";
    assert.ok(commentEn.includes("⏸️ **Human decision required"));
    assert.ok(commentEn.includes("#### Design choice"));
    assert.ok(commentEn.includes("#### Target scope"));
    assert.equal(commentEn.match(/✅ Recommended/g)?.length, 2);
  });

  it("WriteSpecHandler の spec-writer 経路でも出力例 JSON から本文バナーではなく Issue コメントに decision_reason と decision_items の両方が描画される", async () => {
    const writerExample = extractExampleJson(readPrompt("spec-writer.md"));
    const c = createContainer({});
    const bodies: string[] = [];
    const comments: string[] = [];
    c.rebind(DI_TYPES.KanbanPresenter).toConstantValue({
      ensureLabel: async () => {},
      syncVersionLabel: async () => {},
      syncIssueLabels: async () => {},
      syncIssueKanban: async () => ({ projectItemId: "P1" }),
    });
    c.rebind(DI_TYPES.ClientLabelApi).toConstantValue({
      addLabels: async () => {},
    });
    c.rebind(DI_TYPES.ClientIssueApi).toConstantValue({
      updateBody: async (_r: unknown, _i: unknown, b: string) =>
        void bodies.push(b),
      createComment: async (_r: unknown, _i: unknown, b: string) =>
        void comments.push(b),
    });
    c.rebind(DI_TYPES.ClaudeRepository).toConstantValue({
      extractJson: <T>(s: string) => JSON.parse(s) as T,
      runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
        if (req.promptFileName?.getValue() === "spec-decider.md") {
          return {
            can_proceed: true,
            needs_human_decision: false,
            impact: "Low",
            severity: "Low",
            reason: "",
            decision_items: [],
          } as T;
        }
        return writerExample as T;
      },
      runAgent: async () => {},
    });

    const issue: IssueContextDto = {
      repository: REPO,
      issueNumber: new vo.IssueNumber(1280),
      state: vo.ItemStateVo.Open,
      title: new vo.TextVo("feat: セッション有効期限管理"),
      body: new vo.BodyVo(""),
      labels: [new vo.LabelName("AI")],
      status: vo.KanbanStatus.Backlog,
      impact: null,
      severity: null,
    };
    const cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic);
    const res = await c
      .get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler)
      .handle(
        createWriteSpecContext({
          issue,
          config: cfg.normalizeConfig({ language: "ja" }),
          eventAction: "labeled",
        }),
      );
    assert.equal(res.success && res.data?.outcome.getValue(), "written");
    assert.equal(bodies.length, 1);
    const body = bodies[0] ?? "";
    assert.equal(
      body.includes(
        "セッション有効期限の仕様と管理画面への適用スコープについて人間の判断が必要です。",
      ),
      false,
    );
    assert.equal(comments.length, 1);
    const comment = comments[0] ?? "";
    assert.ok(comment.includes("⏸️ **人間の判断が必要です"));
    assert.ok(
      comment.includes(
        "セッション有効期限の仕様と管理画面への適用スコープについて人間の判断が必要です。",
      ),
    );
    assert.ok(comment.includes("#### 仕様の曖昧さ"));
    assert.ok(comment.includes("#### 対象となるスコープ"));
    assert.equal(comment.match(/✅ 推奨/g)?.length, 2);
  });
});
