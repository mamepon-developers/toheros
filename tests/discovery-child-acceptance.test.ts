import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RepositorySlug } from "../core/entities/vo/index.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { PrMergeLogic } from "../src/logic/implement/PrMergeLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";

const kanban = new KanbanLogic();
const logic = new PrMergeLogic(
  new RiskLogic(kanban),
  kanban,
  new DiffGuardrailLogic(),
);
const configLogic = new ConfigLogic(new BranchLogic());

const parentConfig = (
  children: readonly string[],
  loop: Record<string, unknown> = {},
) =>
  configLogic.normalizeConfig({
    loop,
    repositories: { children: children.map((slug) => ({ slug })) },
  });

const evaluate = (
  config: Parameters<PrMergeLogic["evaluateChildDiscoveryAcceptance"]>[0],
  child: string,
) => {
  const result = logic.evaluateChildDiscoveryAcceptance(
    config,
    new RepositorySlug(child),
  );
  return {
    rejection: result.rejection?.getValue() ?? null,
    applyAiLabel: result.applyAiLabel.getValue(),
  };
};

const accepted = { rejection: null, applyAiLabel: true };
const unregistered = { rejection: "unregistered", applyAiLabel: false };

describe("子からの起票の受け入れ判定", () => {
  it("登録された子は大文字・小文字の違いを無視して許可する", () => {
    const config = parentConfig(["owner/other", "Owner/Child"]);
    assert.deepEqual(evaluate(config, "Owner/Child"), accepted);
    assert.deepEqual(evaluate(config, "owner/CHILD"), accepted);
  });

  it("owner 違い・repo 名違い・部分一致は unregistered になる", () => {
    const config = parentConfig(["owner/child"]);
    for (const child of [
      "other/child",
      "owner/other",
      "owner/chil",
      "owner/child2",
      "wner/child",
    ]) {
      assert.deepEqual(evaluate(config, child), unregistered, child);
    }
  });

  it("repositories が未定義、または children が空なら unregistered になる", () => {
    assert.deepEqual(
      evaluate(configLogic.normalizeConfig(), "owner/child"),
      unregistered,
    );
    const emptyChildren = configLogic.normalizeConfig({
      repositories: { role: "parent", children: [] },
    });
    assert.deepEqual(emptyChildren.repositories?.children, []);
    assert.deepEqual(evaluate(emptyChildren, "owner/child"), unregistered);
  });

  it("親設定が null なら unreadable になる", () => {
    assert.deepEqual(evaluate(null, "owner/child"), {
      rejection: "unreadable",
      applyAiLabel: false,
    });
  });

  it("aiLabel は未指定・true なら付与し、false なら付与しない", () => {
    for (const [loop, applyAiLabel] of [
      [{}, true],
      [{ discoveredFromChildren: {} }, true],
      [{ discoveredFromChildren: { aiLabel: true } }, true],
      [{ discoveredFromChildren: { aiLabel: false } }, false],
    ] as const) {
      assert.deepEqual(
        evaluate(parentConfig(["owner/child"], loop), "owner/child"),
        { rejection: null, applyAiLabel },
        JSON.stringify(loop),
      );
    }
  });
});

describe("loop.discoveredFromChildren の正規化", () => {
  const normalize = (discoveredFromChildren: unknown) =>
    configLogic.normalizeConfig({ loop: { discoveredFromChildren } });

  it("指定がなければ未設定のままになる", () => {
    assert.equal(
      configLogic.normalizeConfig({ loop: {} }).loop.discoveredFromChildren,
      undefined,
    );
  });

  it("真偽値でない aiLabel は指定値を含まないメッセージで例外になる", () => {
    for (const aiLabel of ["false", "secret-value", 0, 1, null, [], {}]) {
      assert.throws(() => normalize({ aiLabel }), {
        message:
          "Invalid loop.discoveredFromChildren.aiLabel: must be a boolean",
      });
    }
  });

  it("オブジェクトでない discoveredFromChildren は例外になる", () => {
    for (const value of ["secret-value", false, 0, null, []]) {
      assert.throws(() => normalize(value), {
        message: "Invalid loop.discoveredFromChildren: must be an object",
      });
    }
  });
});
