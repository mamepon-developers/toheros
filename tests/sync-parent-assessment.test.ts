import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SyncParentAssessmentDto } from "../core/entities/dto/index.ts";
import {
  getMessages,
  renderSyncAssessmentBlock,
  renderSyncedChildIssueBody,
  SUPPORTED_LOCALES,
} from "../core/entities/i18n/index.ts";
import {
  toLabelNameList,
  toOptionalBodyVo,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  RiskImpact,
  RiskSeverity,
  VersionBumpVo,
} from "../core/entities/vo/index.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { SyncLogic } from "../src/logic/implement/SyncLogic.ts";

const kanban = new KanbanLogic();
const risk = new RiskLogic(kanban);
const logic = new SyncLogic(kanban, risk, new DecompositionLogic(kanban, risk));

const table = (impact: string, severity: string): string =>
  `| 初期 Impact | 初期 Severity | 次のアクション（人間） |\n| :---: | :---: | :--- |\n| **${impact}** | **${severity}** | x |`;

function resolve(
  parentBody: BodyVo | string | null,
  parentLabels: readonly string[] = [],
): readonly (string | null)[] {
  const r = logic.resolveSyncParentAssessment({
    parentBody: toOptionalBodyVo(parentBody),
    parentLabels: toLabelNameList(parentLabels),
  });
  return [
    r.impact?.getValue() ?? null,
    r.severity?.getValue() ?? null,
    r.versionBump?.getValue() ?? null,
  ];
}

const EMPTY: SyncParentAssessmentDto = {
  impact: null,
  severity: null,
  versionBump: null,
};

describe("親 Issue の評価解決", () => {
  it("本文の表をラベルより優先する", () => {
    assert.deepEqual(
      resolve(new BodyVo(table("High", "Medium")), [
        "impact:low",
        "severity:low",
      ]),
      ["High", "Medium", null],
    );
  });

  it("不正な値と欠損は項目ごとにラベルで補う", () => {
    assert.deepEqual(resolve(table("-", "Low"), ["impact:medium"]), [
      "Medium",
      "Low",
      null,
    ]);
    assert.deepEqual(resolve("本文のみ", ["severity:high"]), [
      null,
      "High",
      null,
    ]);
  });

  it("HTML コメントやコードブロック内の表は読まない", () => {
    const t = table("High", "High");
    for (const body of [
      `<!--\n${t}\n-->`,
      `\`\`\`md\n${t}\n\`\`\``,
      `~~~\n${t}\n~~~`,
    ]) {
      assert.deepEqual(resolve(body), [null, null, null]);
      assert.deepEqual(resolve(`${body}\n\n${table("Low", "Medium")}`), [
        "Low",
        "Medium",
        null,
      ]);
    }
  });

  it("バージョンラベルは最大値を取り、なければ未設定", () => {
    for (const bump of ["patch", "minor", "major"]) {
      assert.equal(resolve("", [`version:${bump}`])[2], bump);
    }
    assert.equal(resolve("", ["version:major", "version:patch"])[2], "major");
    assert.equal(resolve("", ["version:unknown"])[2], null);
  });

  it("空や壊れた表でも例外を投げない", () => {
    for (const body of [
      null,
      "",
      "| Impact | Severity |",
      "| Impact | Severity |\n| --- | --- |",
      "| Impact | Severity |\n| --- | --- |\n壊れた行",
      "<!--\n```",
    ]) {
      assert.deepEqual(resolve(body), [null, null, null]);
    }
  });
});

describe("同期子 Issue の表示ブロック", () => {
  it("全ロケールで表・次のアクション・バージョン行を生成し、読み戻せる", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const block = renderSyncAssessmentBlock({
        assessment: {
          impact: RiskImpact.High,
          severity: RiskSeverity.Low,
          versionBump: new VersionBumpVo("major"),
        },
        aiLabel: "Bot",
        locale,
      });
      assert.match(block, /\| \*\*High\*\* \| \*\*Low\*\* \|/);
      assert.match(block, /`Bot`/);
      assert.match(block, /`status:ready`/);
      assert.match(block, /\(SemVer\)\*\*: `version:major`/);
      assert.doesNotMatch(block, /ai-spec-generated|\{\{/);
      assert.deepEqual(resolve(block), ["High", "Low", null], locale);
    }
  });

  it("未設定の値は - と表示する", () => {
    const block = renderSyncAssessmentBlock({
      assessment: EMPTY,
      aiLabel: "AI",
      locale: "ja",
    });
    assert.match(block, /\| \*\*-\*\* \| \*\*-\*\* \|/);
    assert.match(block, /\(SemVer\)\*\*: `-`/);
  });

  it("ブロックは指定時のみ親マーカーの直後に 1 回挿入する", () => {
    const input = {
      parentRef: "o/r#1",
      overview: "概要本文",
      acceptanceCriteria: "条件",
      msg: getMessages("ja"),
    };
    const base = renderSyncedChildIssueBody(input);
    const [marker, ...rest] = base.split("\n");
    assert.equal(
      renderSyncedChildIssueBody({ ...input, assessmentBlock: "BLOCK" }),
      `${marker}\nBLOCK\n\n${rest.join("\n")}`,
    );
    assert.equal(
      base,
      `<!-- ai-sync-parent: o/r#1 -->\n${input.msg.decomposeChildRepositoryRequirementBody("o/r#1", "概要本文", "条件")}`,
    );
  });
});
