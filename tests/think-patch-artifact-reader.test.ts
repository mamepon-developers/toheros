import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ThinkPatchArtifactReader } from "../src/router/implement/shared/ThinkPatchArtifactReader.ts";

const SHA = "a".repeat(40);
const setup = (think: string | null, patch: string | null) => {
  const dir = mkdtempSync(join(tmpdir(), "tpar-"));
  const thinkPath = join(dir, "think.json");
  const patchPath = join(dir, "patch.json");
  if (think !== null) writeFileSync(thinkPath, think);
  if (patch !== null) writeFileSync(patchPath, patch);
  return { thinkPath, patchPath };
};
const validPatch = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    baseSha: SHA,
    patch: "diff",
    changedFiles: ["a.ts"],
    modeChanges: [],
    ...extra,
  });
const validThink = JSON.stringify({
  schemaVersion: 1,
  status: "success",
  qualityGates: [],
  acceptanceCriteria: [],
});
const reader = new ThinkPatchArtifactReader();

describe("ThinkPatchArtifactReader", () => {
  it("成果物が欠落していれば理由を返す", () => {
    const { thinkPath, patchPath } = setup(null, null);
    const r = reader.read(patchPath, thinkPath);
    assert.equal(r.ok, false);
    if (!r.ok)
      assert.equal(r.reason, "Missing Think patch or result JSON artifact.");
  });

  it("不正 JSON は JSON.parse のエラーメッセージを返す", () => {
    const { thinkPath, patchPath } = setup("{not json", validPatch());
    const r = reader.read(patchPath, thinkPath);
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.reason.length > 0);
  });

  it("Patch が JSON オブジェクトでなければ失敗する", () => {
    const { thinkPath, patchPath } = setup(validThink, "[]");
    const r = reader.read(patchPath, thinkPath);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "Patch artifact must be a JSON object.");
  });

  it("必須フィールド欠落（baseSha なし）は構造エラー", () => {
    const { thinkPath, patchPath } = setup(
      validThink,
      JSON.stringify({ patch: "d", changedFiles: [], modeChanges: [] }),
    );
    const r = reader.read(patchPath, thinkPath);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "Invalid PatchArtifact JSON structure.");
  });

  it("modeChanges エントリ不正は専用メッセージを返す", () => {
    const { thinkPath, patchPath } = setup(
      validThink,
      validPatch({ modeChanges: [{ path: "a" }] }),
    );
    const r = reader.read(patchPath, thinkPath);
    assert.equal(r.ok, false);
    if (!r.ok)
      assert.equal(r.reason, "Invalid modeChanges entry in PatchArtifact.");
  });

  it("正常な成果物を読み取り原文テキストと生レコードを返す", () => {
    const { thinkPath, patchPath } = setup(
      validThink,
      validPatch({
        modeChanges: [{ path: "a.sh", oldMode: "100644", newMode: "100755" }],
        revisionSummary: { summary: "s" },
      }),
    );
    const r = reader.read(patchPath, thinkPath);
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.artifact.baseSha.getValue(), SHA);
      assert.equal(r.artifact.patch.getValue(), "diff");
      assert.equal(r.artifact.changedFiles.length, 1);
      assert.equal(r.artifact.modeChanges[0]?.newMode.getValue(), "100755");
      assert.equal(r.resultJsonText, validThink);
      assert.ok("revisionSummary" in r.rawPatchRecord);
    }
  });

  it("RevisionSummary が未指定・不正なら null", () => {
    assert.equal(reader.parseRevisionSummaryOrNull(undefined, []), null);
    assert.equal(reader.parseRevisionSummaryOrNull("x", [1]), null);
    const ok = reader.parseRevisionSummaryOrNull(
      {
        summary: "done",
        replies: [
          { comment_id: 1, reply: "ok" },
          { comment_id: 2, reply: "no" },
        ],
      },
      [1],
    );
    assert.equal(ok?.replies.length, 1);
  });
});
