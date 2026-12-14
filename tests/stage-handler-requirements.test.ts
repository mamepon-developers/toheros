import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Container } from "inversify";
import {
  buildApplyContainer,
  buildDecideContainer,
  buildThinkContainer,
  createContainer,
} from "../src/di.config.ts";
import { STAGE_HANDLER_REQUIREMENTS } from "../src/router/implement/StageHandlerRequirements.ts";
import { WORKFLOW_STAGES } from "../src/router/interfaces/IWorkflowRouter.ts";

/** runWorkflowStage と同じ規則でステージ別のコンテナを構築する。 */
const buildContainerFor = (stage: string): Container => {
  if (stage === "implement-decide" || stage === "revise-pr-decide") {
    return buildDecideContainer({});
  }
  if (
    stage === "implement-think" ||
    stage === "revise-pr-think" ||
    stage === "promote-release-think" ||
    stage === "evaluate-gate-think"
  ) {
    return buildThinkContainer({});
  }
  if (
    stage === "implement-apply" ||
    stage === "revise-pr-apply" ||
    stage === "evaluate-gate-apply"
  ) {
    return buildApplyContainer({});
  }
  return createContainer({});
};

describe("StageHandlerRequirements", () => {
  it("WORKFLOW_STAGES の全ステージが対応表に含まれる", () => {
    for (const stage of WORKFLOW_STAGES) {
      assert.ok(
        Object.hasOwn(STAGE_HANDLER_REQUIREMENTS, stage),
        `対応表に未定義のステージ: ${stage}`,
      );
    }
  });

  it("対応表に未知のステージが残っていない", () => {
    const known = new Set<string>(WORKFLOW_STAGES);
    for (const stage of Object.keys(STAGE_HANDLER_REQUIREMENTS)) {
      assert.ok(known.has(stage), `未知のステージ: ${stage}`);
    }
  });

  for (const stage of WORKFLOW_STAGES) {
    it(`${stage}: 必要な Handler を DI コンテナから解決できる`, () => {
      const container = buildContainerFor(stage);
      for (const token of STAGE_HANDLER_REQUIREMENTS[stage]) {
        assert.ok(
          container.isBound(token),
          `${stage}: ${String(token.description)} が未バインド`,
        );
        assert.ok(
          container.get(token),
          `${stage}: ${String(token.description)} を解決できない`,
        );
      }
    });
  }
});
