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
      c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler).handle({
        issue,
        config,
        eventAction: "labeled",
      }),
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
      "addLabels:human-decision-required",
      "syncIssueLabels",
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
