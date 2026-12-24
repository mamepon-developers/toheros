import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type GuardrailsPlain,
  guardrailsToPlain,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";

describe("ConfigLogic.buildPromptRepoConfigJson", () => {
  const container = createContainer({});
  const configLogic = container.get<IConfigLogic>(DI_TYPES.ConfigLogic);

  it("includes only aiLabel, language, commands, and guardrails in serialized JSON", () => {
    const config = configLogic.normalizeConfig({
      aiLabel: "CustomAI",
      language: "English",
      board: { owner: "org", projectNumber: 42 },
      anthropic: {
        oidc: {
          federationRuleId: "fdrl_secret",
          organizationId: "org_secret",
        },
        models: { implementer: "opus" },
      },
      reviewers: ["alice", "bob"],
      loop: { enabled: true, maxOpenAiBacklogIssues: 5, focusAreas: ["src"] },
      commands: {
        setup: "uv python install 3.12",
        install: "uv sync --frozen",
      },
    });

    const json = configLogic.buildPromptRepoConfigJson(config);
    const parsed = JSON.parse(json) as Record<string, unknown>;

    assert.deepEqual(Object.keys(parsed).sort(), [
      "aiLabel",
      "commands",
      "guardrails",
      "language",
    ]);
    assert.equal(parsed.aiLabel, "CustomAI");
    assert.equal(parsed.language, "English");
    assert.deepEqual(parsed.commands, config.commands.toPlain());
    assert.equal(
      (parsed.commands as Record<string, string>).setup,
      "uv python install 3.12",
    );
    assert.deepEqual(parsed.guardrails, guardrailsToPlain(config.guardrails));

    for (const excluded of [
      "board",
      "anthropic",
      "branches",
      "pullRequest",
      "reviewers",
      "nodeVersion",
      "packageManager",
      "locale",
      "loop",
    ]) {
      assert.equal(excluded in parsed, false, `${excluded} must be excluded`);
    }
  });

  it("preserves guardrails details and produces fewer characters than full config JSON", () => {
    const config = configLogic.normalizeConfig({
      guardrails: {
        maxChangedFiles: 8,
        maxChangedLines: 250,
        protectedGlobs: [".github/**", "package.json"],
        riskMatrix: {
          Low: { Low: true, Medium: false, High: false },
          Medium: { Low: true, Medium: false, High: false },
          High: { Low: false, Medium: false, High: false },
        },
      },
    });

    const slimJson = configLogic.buildPromptRepoConfigJson(config);
    const fullJson = JSON.stringify({
      ...config,
      aiLabel: config.aiLabel.getValue(),
    });

    assert.ok(slimJson.length < fullJson.length);

    const plainGuardrails = guardrailsToPlain(config.guardrails);
    const parsed = JSON.parse(slimJson) as {
      guardrails: GuardrailsPlain;
    };
    assert.deepEqual(
      parsed.guardrails.protectedGlobs,
      plainGuardrails.protectedGlobs,
    );
    assert.deepEqual(
      parsed.guardrails.gate1.riskMatrix,
      plainGuardrails.gate1.riskMatrix,
    );
    assert.equal(
      parsed.guardrails.gate2.maxChangedFiles,
      plainGuardrails.gate2.maxChangedFiles,
    );
    assert.equal(
      parsed.guardrails.gate2.maxChangedLines,
      plainGuardrails.gate2.maxChangedLines,
    );
    assert.equal("maxChangedFiles" in parsed.guardrails, false);
    assert.equal("maxChangedLines" in parsed.guardrails, false);
  });
});
