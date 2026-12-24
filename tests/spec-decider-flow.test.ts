import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IWriteSpecHandler } from "../src/handler/interfaces/IWriteSpecHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { renderPrompt } from "./helpers/di-policy-adapters.ts";
import { createWriteSpecContext } from "./helpers/mocks.ts";

const REPO = new vo.RepositorySlug("mamepon-developers/toheros");

const build = (responses: Record<string, unknown>, failDecider = false) => {
  const c = createContainer({}),
    reqs: Array<Parameters<IClaudeRepository["runJson"]>[0]> = [],
    bodies: string[] = [],
    comments: string[] = [],
    labels: string[] = [],
    syncs: Array<Record<string, unknown>> = [],
    order: string[] = [];
  c.rebind(DI_TYPES.KanbanPresenter).toConstantValue({
    ensureLabel: async () => {},
    syncVersionLabel: async () => {},
    syncIssueLabels: async (r: Record<string, unknown>) => {
      order.push("syncIssueLabels");
      syncs.push(r);
    },
    syncIssueKanban: async () => ({ projectItemId: "P1" }),
  });
  c.rebind(DI_TYPES.ClientLabelApi).toConstantValue({
    addLabels: async (_r: unknown, _i: unknown, l: string[]) => {
      order.push(`addLabels:${l.join(",")}`);
      labels.push(...l);
    },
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
      reqs.push(req);
      const name = req.promptFileName?.getValue() ?? "";
      if (failDecider && name === "spec-decider.md")
        throw new Error("decider failed");
      return responses[name] as T;
    },
    runAgent: async () => {},
  });
  const issue: IssueContextDto = {
    repository: REPO,
    issueNumber: new vo.IssueNumber(700),
    state: vo.ItemStateVo.Open,
    title: new vo.TextVo("Spec"),
    body: new vo.BodyVo(""),
    labels: [new vo.LabelName("AI")],
    status: vo.KanbanStatus.Backlog,
    impact: null,
    severity: null,
  };
  const cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic);
  return {
    reqs,
    bodies,
    comments,
    labels,
    syncs,
    order,
    issue,
    cfg,
    run: (config: ReturnType<IConfigLogic["normalizeConfig"]>) =>
      c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler).handle(
        createWriteSpecContext({
          issue,
          config,
          eventAction: "labeled",
        }),
      ),
  };
};

const SPEC = { impact: "Low", severity: "Low", overview: "O" };

describe("spec-decider フロー (#634)", () => {
  it("haiku・ツール無し・1 ターンで実行し、needs_human_decision: true では spec-writer を起動せず Backlog + human-decision-required で終了する", async () => {
    const h = build({
      "spec-decider.md": {
        impact: "Medium",
        severity: "Low",
        needs_human_decision: true,
        reason: "要確認",
      },
      "spec-writer.md": SPEC,
    });
    const res = await h.run(h.cfg.normalizeConfig({}));
    assert.equal(
      res.success && res.data?.outcome.getValue(),
      "deferred_blank_human_decision",
    );
    assert.deepEqual(
      h.reqs.map((r) => r.promptFileName?.getValue()),
      ["spec-decider.md"],
    );
    const r = h.reqs[0];
    assert.equal(r.model?.getValue(), "haiku");
    assert.equal(r.tools?.getValue(), "");
    assert.equal(r.maxTurns?.getValue(), 1);
    assert.equal(h.bodies.length, 0);
    assert.ok(h.labels.includes("human-decision-required"));
    assert.deepEqual(h.order, [
      "syncIssueLabels",
      "addLabels:human-decision-required",
    ]);
    const rendered = renderPrompt("spec-decider.md", r.variables?.toPlain());
    assert.equal(rendered.includes("{{"), false);
    assert.match(h.comments[0], /要確認/);
    assert.equal(String(h.syncs[0]?.status), String(vo.KanbanStatus.Backlog));
    assert.equal(
      (h.syncs[0]?.impact as vo.RiskImpact | undefined)?.getValue(),
      "Medium",
    );
  });

  it("needs_human_decision: false のときのみ従来どおり spec-writer を実行する", async () => {
    const h = build({
      "spec-decider.md": {
        impact: "Low",
        severity: "Low",
        needs_human_decision: false,
        reason: "",
      },
      "spec-writer.md": SPEC,
    });
    const res = await h.run(h.cfg.normalizeConfig({}));
    assert.equal(res.success && res.data?.outcome.getValue(), "written");
    assert.deepEqual(
      h.reqs.map((r) => r.promptFileName?.getValue()),
      ["spec-decider.md", "spec-writer.md"],
    );
    assert.equal(h.bodies.length, 1);
  });

  it("spec-decider のエラー時は spec-writer を起動せず human-decision-required に退避する", async () => {
    const h = build({ "spec-writer.md": SPEC }, true);
    const res = await h.run(h.cfg.normalizeConfig({}));
    assert.equal(res.success, false);
    assert.deepEqual(
      h.reqs.map((r) => r.promptFileName?.getValue()),
      ["spec-decider.md"],
    );
    assert.ok(h.labels.includes("human-decision-required"));
    assert.equal(h.bodies.length, 0);
  });

  it("guardrails.decision.enabled: false では spec-decider をバイパスする", async () => {
    const h = build({
      "spec-decider.md": { needs_human_decision: true },
      "spec-writer.md": SPEC,
    });
    await h.run(
      h.cfg.normalizeConfig({ guardrails: { decision: { enabled: false } } }),
    );
    assert.deepEqual(
      h.reqs.map((r) => r.promptFileName?.getValue()),
      ["spec-writer.md"],
    );
  });
});

const buildWithLabelRemoval = (
  responses: Record<string, unknown>,
  opts: {
    initialLabels?: readonly string[];
    failRemove?: boolean;
  } = {},
) => {
  const c = createContainer({}),
    currentLabels = [...(opts.initialLabels ?? ["AI"])],
    bodies: string[] = [],
    comments: string[] = [],
    addedLabels: string[] = [],
    removedLabels: string[] = [],
    order: string[] = [];
  c.rebind(DI_TYPES.KanbanPresenter).toConstantValue({
    ensureLabel: async () => {},
    syncVersionLabel: async () => {},
    syncIssueLabels: async () => {
      order.push("syncIssueLabels");
    },
    syncIssueKanban: async () => ({ projectItemId: "P1" }),
  });
  c.rebind(DI_TYPES.ClientLabelApi).toConstantValue({
    addLabels: async (_r: unknown, _i: unknown, l: readonly string[]) => {
      const names = l.map((x) => String(x));
      order.push(`addLabels:${names.join(",")}`);
      addedLabels.push(...names);
      for (const n of names) {
        if (!currentLabels.some((cur) => cur.toLowerCase() === n.toLowerCase()))
          currentLabels.push(n);
      }
    },
    listLabels: async () => currentLabels.map((n) => new vo.LabelName(n)),
    removeLabel: async (_r: unknown, _i: unknown, label: unknown) => {
      const name =
        label instanceof vo.LabelName ? label.getValue() : String(label);
      order.push(`removeLabel:${name}`);
      removedLabels.push(name);
      if (opts.failRemove) throw new Error("HTTP 404 Not Found");
      const idx = currentLabels.findIndex(
        (cur) => cur.toLowerCase() === name.toLowerCase(),
      );
      if (idx !== -1) currentLabels.splice(idx, 1);
    },
  });
  c.rebind(DI_TYPES.ClientIssueApi).toConstantValue({
    updateBody: async (_r: unknown, _i: unknown, b: string) =>
      void bodies.push(b),
    createComment: async (_r: unknown, _i: unknown, b: string) => {
      order.push("postComment");
      comments.push(b);
    },
  });
  c.rebind(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) =>
      responses[req.promptFileName?.getValue() ?? ""] as T,
    runAgent: async () => {},
  });
  const issue: IssueContextDto = {
    repository: REPO,
    issueNumber: new vo.IssueNumber(701),
    state: vo.ItemStateVo.Open,
    title: new vo.TextVo("Spec"),
    body: new vo.BodyVo(""),
    labels: currentLabels.map((n) => new vo.LabelName(n)),
    status: vo.KanbanStatus.Backlog,
    impact: null,
    severity: null,
  };
  const cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic);
  return {
    currentLabels,
    bodies,
    comments,
    addedLabels,
    removedLabels,
    order,
    cfg,
    run: (config: ReturnType<IConfigLogic["normalizeConfig"]>) =>
      c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler).handle(
        createWriteSpecContext({
          issue,
          config,
          eventAction: "labeled",
        }),
      ),
  };
};

describe("spec-decider blank decision 時の AI ラベル自動除去 (#1188)", () => {
  it("needs_human_decision: true（および can_proceed: false）のとき addLabels → removeLabel → syncIssueLabels の順で AI ラベルを 1 回削除する", async () => {
    for (const deciderOut of [
      {
        impact: "Medium",
        severity: "Low",
        needs_human_decision: true,
        reason: "要件の明確化が必要",
      },
      {
        impact: "Medium",
        severity: "Low",
        can_proceed: false,
        reason: "判断待ち",
      },
    ]) {
      const h = buildWithLabelRemoval({
        "spec-decider.md": deciderOut,
        "spec-writer.md": SPEC,
      });
      const res = await h.run(h.cfg.normalizeConfig({}));
      assert.equal(
        res.success && res.data?.outcome.getValue(),
        "deferred_blank_human_decision",
      );
      assert.deepEqual(h.addedLabels, ["human-decision-required"]);
      assert.deepEqual(h.removedLabels, ["AI"]);
      assert.equal(h.currentLabels.includes("AI"), false);
      assert.equal(h.currentLabels.includes("human-decision-required"), true);
      assert.deepEqual(h.order, [
        "syncIssueLabels",
        "addLabels:human-decision-required",
        "removeLabel:AI",
        "postComment",
      ]);
    }
  });

  it("config.aiLabel がカスタム値（ai-ok）の場合、大文字小文字を無視して削除する", async () => {
    const h = buildWithLabelRemoval(
      {
        "spec-decider.md": {
          impact: "Low",
          severity: "Medium",
          needs_human_decision: true,
          reason: "カスタムラベル検証",
        },
        "spec-writer.md": SPEC,
      },
      { initialLabels: ["AI-OK", "status:backlog"] },
    );
    const res = await h.run(h.cfg.normalizeConfig({ aiLabel: "ai-ok" }));
    assert.equal(
      res.success && res.data?.outcome.getValue(),
      "deferred_blank_human_decision",
    );
    assert.deepEqual(h.removedLabels, ["AI-OK"]);
    assert.equal(
      h.currentLabels.some((l) => l.toLowerCase() === "ai-ok"),
      false,
    );
  });

  it("removeLabel が 404 等で失敗してもコメント投稿と deferred_blank_human_decision 返却を継続する", async () => {
    const h = buildWithLabelRemoval(
      {
        "spec-decider.md": {
          impact: "Low",
          severity: "Low",
          needs_human_decision: true,
          reason: "404耐性テスト",
        },
        "spec-writer.md": SPEC,
      },
      { failRemove: true },
    );
    const res = await h.run(h.cfg.normalizeConfig({}));
    assert.equal(
      res.success && res.data?.outcome.getValue(),
      "deferred_blank_human_decision",
    );
    assert.deepEqual(h.removedLabels, ["AI"]);
    assert.equal(h.comments.length, 1);
    assert.match(h.comments[0] ?? "", /404耐性テスト/);
  });

  it("needs_human_decision: false で仕様が書き込まれる通常経路では AI ラベルを外さない", async () => {
    const h = buildWithLabelRemoval({
      "spec-decider.md": {
        impact: "Low",
        severity: "Low",
        needs_human_decision: false,
        reason: "",
      },
      "spec-writer.md": SPEC,
    });
    const res = await h.run(h.cfg.normalizeConfig({}));
    assert.equal(res.success && res.data?.outcome.getValue(), "written");
    assert.deepEqual(h.removedLabels, []);
    assert.equal(h.currentLabels.includes("AI"), true);
    assert.equal(h.bodies.length, 1);
  });

  it("spec-writer で needs_human_decision: true の場合も統一ルールに従い human-decision-required 付与・AI ラベル剥奪・統一コメント投稿を行う", async () => {
    const h = buildWithLabelRemoval({
      "spec-decider.md": {
        impact: "Low",
        severity: "Medium",
        needs_human_decision: false,
        reason: "",
      },
      "spec-writer.md": {
        impact: "Low",
        severity: "Medium",
        needs_human_decision: true,
        decision_reason: "詳細方針の確認推奨",
        overview: "仕様ドラフト",
      },
    });
    const res = await h.run(h.cfg.normalizeConfig({}));
    assert.equal(res.success && res.data?.outcome.getValue(), "written");
    assert.deepEqual(h.addedLabels, ["human-decision-required"]);
    assert.deepEqual(h.removedLabels, ["AI"]);
    assert.equal(h.currentLabels.includes("AI"), false);
    assert.equal(h.bodies.length, 1);
    assert.equal(h.comments.length, 1);
    assert.match(h.comments[0] ?? "", /詳細方針の確認推奨/);
  });
});
