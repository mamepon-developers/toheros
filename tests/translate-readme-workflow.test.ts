import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const WORKFLOW = readFileSync(
  join(
    import.meta.dirname,
    "..",
    ".github",
    "workflows",
    "translate-readme.yml",
  ),
  "utf8",
);

/** 行頭のコメントを除いた本文（コメント内の語に誤反応しないため）。 */
const BODY = WORKFLOW.split("\n")
  .filter((l) => !l.trimStart().startsWith("#"))
  .join("\n");

describe("translate-readme.yml (#416 / #1269)", () => {
  it("triggers only on push to feature/tag-* that touches README.md", () => {
    assert.match(
      BODY,
      /on:\s+push:\s+branches: \["feature\/tag-\*"\]\s+paths:\s+- README\.md\s/,
    );
    assert.doesNotMatch(BODY, /^\s+pull_request/m);
    assert.doesNotMatch(BODY, /workflow_dispatch|schedule:/);
    assert.doesNotMatch(BODY, /branches:.*develop/);
    assert.doesNotMatch(BODY, /branches:.*main/);
    assert.doesNotMatch(BODY, /paths:\s+- README\.md\s+- /);
  });

  it("allows toheros[bot] merges while guarding against github-actions[bot] and Translated-From self-loop, and serializes runs without cancelling", () => {
    assert.match(BODY, /github\.actor != 'github-actions\[bot\]'/);
    assert.match(
      BODY,
      /!contains\(github\.event\.head_commit\.message \|\| '', 'Translated-From:'\)/,
    );
    assert.doesNotMatch(BODY, /github\.actor != 'toheros\[bot\]'/);
    assert.match(
      BODY,
      /concurrency:\s+group: translate-readme\s+cancel-in-progress: false/,
    );
  });

  it("requests contents: write and id-token: write only on the job", () => {
    assert.match(BODY, /^permissions:\s+contents: read\s*$/m);
    assert.match(BODY, /permissions:\s+contents: write\s+id-token: write/);
  });

  it("authenticates the translation step with Anthropic OIDC only (no API key or GitHub secret in agent step)", () => {
    assert.doesNotMatch(BODY, /ANTHROPIC_API_KEY/);
    const translateIdx = BODY.indexOf("- name: Translate README.md");
    const verifyIdx = BODY.indexOf("- name: Verify Translation Output");
    const tokenIdx = BODY.indexOf(
      "- name: Generate GitHub App Installation Token",
    );
    assert.ok(
      translateIdx > 0 && verifyIdx > translateIdx && tokenIdx > verifyIdx,
    );
    const beforeVerify = BODY.slice(0, verifyIdx);
    assert.doesNotMatch(beforeVerify, /secrets\./);
    for (const k of [
      "ANTHROPIC_FEDERATION_RULE_ID",
      "ANTHROPIC_ORGANIZATION_ID",
      "ANTHROPIC_SERVICE_ACCOUNT_ID",
      "ANTHROPIC_WORKSPACE_ID",
    ])
      assert.match(BODY, new RegExp(`${k}: \\$\\{\\{ vars\\.${k} \\}\\}`));
  });

  it("mints a repo-scoped contents:write App token after verification and pushes to feature/tag-x.y.z without [skip ci]", () => {
    const translateStep = BODY.slice(
      BODY.indexOf("- name: Translate README.md"),
      BODY.indexOf("- name: Verify Translation Output"),
    );
    assert.ok(translateStep.includes("translate-readme.ts"));
    assert.doesNotMatch(
      translateStep,
      /GH_TOKEN|github\.token|GITHUB_TOKEN|app-token|secrets\./,
    );
    assert.match(BODY, /persist-credentials: false/);
    assert.match(BODY, /core\.hooksPath=\/dev\/null/);
    assert.match(BODY, /permission-contents: write/);
    assert.match(
      BODY,
      /repositories: \$\{\{ github\.event\.repository\.name \}\}/,
    );
    assert.match(BODY, /user\.name "toheros\[bot\]"/);
    assert.match(
      BODY,
      /-m "docs\(readme\): update README\.en\.md from README\.md"/,
    );
    assert.doesNotMatch(BODY, /\[skip ci\]/);
    assert.match(BODY, /\^feature\/tag-\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$/);
    assert.match(BODY, /HEAD:refs\/heads\/\$\{TARGET_BRANCH\}/);
    assert.doesNotMatch(BODY, /HEAD:develop/);
  });

  it("pins third-party actions to commit SHAs", () => {
    for (const m of BODY.matchAll(/uses:\s+(\S+)/g))
      assert.match(m[1] ?? "", /@[0-9a-f]{40}$/, m[1]);
  });
});
