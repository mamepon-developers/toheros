import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SPEC_GENERATED_MARKER } from "../core/entities/constants/index.ts";
import {
  getParentSplitMessages,
  SUPPORTED_LOCALES,
} from "../core/entities/i18n/index.ts";

const KEYS = [
  "childIssueBody",
  "emptyUnitsWaitReason",
  "parentSectionHeading",
  "splitCompleteComment",
  "splitErrorWaitReason",
];

describe("親分割の定型文言", () => {
  for (const locale of SUPPORTED_LOCALES) {
    const msg = getParentSplitMessages(locale);

    it(`${locale}: 全キーが定義され、引数が文言に反映される`, () => {
      assert.deepEqual(Object.keys(msg).sort(), KEYS);
      assert.match(msg.parentSectionHeading, /^## \S/);
      const complete = msg.splitCompleteComment(3, "- #11");
      assert.ok(complete.includes("3") && complete.includes("- #11"));
      const error = msg.splitErrorWaitReason("(LOG)", "PARTIAL");
      assert.ok(error.includes("(LOG)") && error.includes("PARTIAL"));
    });

    it(`${locale}: 0 件時の停止理由は追記とラベル再付与の手順を案内する`, () => {
      const reason = msg.emptyUnitsWaitReason("MY-AI");
      for (const token of [
        "`##`",
        "`- [ ]`",
        "`status:projectgroup`",
        "`MY-AI`",
      ]) {
        assert.ok(reason.includes(token), token);
      }
    });

    it(`${locale}: 子 Issue 本文は親参照と内容を含み、仕様生成マーカーを含まない`, () => {
      const body = msg.childIssueBody({
        parentRef: "owner/repo#12",
        title: "認証",
        content: `ログイン画面を追加する\n${SPEC_GENERATED_MARKER}`,
      });
      assert.ok(body.includes("owner/repo#12"));
      assert.ok(body.includes("ログイン画面を追加する"));
      assert.ok(!body.includes(SPEC_GENERATED_MARKER));
    });

    it(`${locale}: 内容が空の分割単位はタイトルを本文にする`, () => {
      const body = msg.childIssueBody({
        parentRef: "#12",
        title: "認証",
        content: "",
      });
      assert.ok(body.endsWith("\n認証"));
    });
  }
});
