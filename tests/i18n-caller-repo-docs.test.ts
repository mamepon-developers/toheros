import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { SPEC_GENERATED_MARKER } from "../core/entities/constants/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";

const ROOT = resolve(import.meta.dirname, "..");

describe("README and templates/caller-repo i18n documentation & starter templates", () => {
  it("configures locale: ja in templates/caller-repo/.github/toheros.config.json and normalizes via ConfigLogic", () => {
    const raw = readFileSync(
      join(ROOT, "templates", "caller-repo", ".github", "toheros.config.json"),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const parsed = configLogic.parseConfigJson(raw, "caller-repo config");
    assert.equal(parsed.language, "ja");
    assert.ok(!("locale" in parsed));
    const normalized = configLogic.normalizeConfig(parsed);
    assert.equal(normalized.locale.getValue(), "ja");
    assert.equal(normalized.language.getValue(), "Japanese");
  });

  it("スターター設定の gate1/gate2/gate3 変更規模上限が引き上げ後の値で正規化される", () => {
    const raw = readFileSync(
      join(ROOT, "templates", "caller-repo", ".github", "toheros.config.json"),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const g = configLogic.normalizeConfig(
      configLogic.parseConfigJson(raw, "caller-repo config"),
    ).guardrails;
    assert.equal(g.gate1.riskMatrix.toPlain().Medium.Medium, true);
    assert.deepEqual(
      [
        g.gate1.maxChangedFiles?.getValue(),
        g.gate1.maxChangedLines?.getValue(),
      ],
      [25, 500],
    );
    assert.equal(g.gate2.riskMatrix.toPlain().Medium.Medium, false);
    assert.deepEqual(
      [
        g.gate2.maxChangedFiles?.getValue(),
        g.gate2.maxChangedLines?.getValue(),
      ],
      [40, 800],
    );
    assert.equal(g.gate3.enabled.getValue(), true);
    assert.deepEqual(
      [
        g.gate3.maxChangedFiles?.getValue(),
        g.gate3.maxChangedLines?.getValue(),
      ],
      [25, 500],
    );
  });

  it("configures unified language: ja in .github/toheros.config.json and normalizes via ConfigLogic", () => {
    const raw = readFileSync(
      join(ROOT, ".github", "toheros.config.json"),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const parsed = configLogic.parseConfigJson(raw, "repo config");
    assert.equal(parsed.language, "ja");
    assert.ok(!("locale" in parsed));
    const normalized = configLogic.normalizeConfig(parsed);
    assert.equal(normalized.locale.getValue(), "ja");
    assert.equal(normalized.language.getValue(), "Japanese");
  });

  it("documents supported locales, derivation rules, localized template layout, priority order, and Claude language in README.md", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const expected of [
      '"locale": "ja"',
      "`ja`",
      "`en`",
      "templates/locales/<locale>/**",
      "bodyTemplatePath",
      "{{OUTPUT_LANGUAGE}}",
      "templates/locales/en/caller-repo/.github/ISSUE_TEMPLATE/task-spec.md",
    ]) {
      assert.ok(readme.includes(expected), `README should include ${expected}`);
    }
  });

  it("provides an English manual task-spec Issue template with marker, 5 numbered headings, and checklist items", () => {
    const enTaskSpec = readFileSync(
      join(
        ROOT,
        "templates",
        "locales",
        "en",
        "caller-repo",
        ".github",
        "ISSUE_TEMPLATE",
        "task-spec.md",
      ),
      "utf8",
    );
    assert.ok(enTaskSpec.includes(SPEC_GENERATED_MARKER));
    assert.match(enTaskSpec, /^## 1\.\s+Overview/m);
    assert.match(enTaskSpec, /^## 2\.\s+.*Investigation/im);
    assert.match(enTaskSpec, /^## 3\.\s+.*Acceptance Criteria/im);
    assert.match(enTaskSpec, /^## 4\.\s+.*Test Plan/im);
    assert.match(enTaskSpec, /^## 5\.\s+.*Risk Rationale/im);
    assert.match(enTaskSpec, /^- \[ \] /m);
  });

  it("README.md と templates/caller-repo/.github/toheros.config.json で guardrails.testDirs の記載と既定値 [] が整合する (#826)", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const expected of [
      "guardrails.testDirs",
      '"testDirs": []',
      "gate1",
      "gate2",
      "gate3",
      "protectedGlobs",
      "forbidTestDeletion",
    ]) {
      assert.ok(readme.includes(expected), `README should include ${expected}`);
    }

    const raw = readFileSync(
      join(ROOT, "templates", "caller-repo", ".github", "toheros.config.json"),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const parsed = configLogic.parseConfigJson(raw, "caller-repo config") as {
      guardrails?: { testDirs?: unknown };
    };
    assert.deepEqual(parsed.guardrails?.testDirs, []);
    const normalized = configLogic.normalizeConfig(parsed);
    assert.deepEqual(normalized.guardrails.testDirs, []);
  });
});
