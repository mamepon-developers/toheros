import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  LABEL_COLORS,
  LABEL_DESCRIPTIONS,
} from "../core/entities/constants/index.ts";

const script = readFileSync(
  "templates/caller-repo/child/.github/scripts/setup-labels.sh",
  "utf8",
);
const starterConfig = JSON.parse(
  readFileSync(
    "templates/caller-repo/child/.github/toheros.config.json",
    "utf8",
  ),
) as { branches: Record<string, string> };

function scriptLabels(): Map<string, { color: string; desc: string }> {
  const map = new Map<string, { color: string; desc: string }>();
  for (const m of script.matchAll(
    /^create_label\s+"([^"]+)"\s+"([^"]+)"\s+"([^"]*)"/gm,
  )) {
    map.set(m[1], { color: m[2], desc: m[3] });
  }
  return map;
}

describe("導入先スターターの整合", () => {
  it("setup-labels.sh に version:major/minor/patch が含まれる", () => {
    const labels = scriptLabels();
    for (const n of ["version:major", "version:minor", "version:patch"]) {
      assert.ok(labels.has(n), `${n} が未定義`);
    }
  });

  it("LabelsConst に version:* の色・説明が定義されている", () => {
    for (const n of ["version:major", "version:minor", "version:patch"]) {
      assert.ok(LABEL_COLORS[n], `${n} の色が未定義`);
      assert.ok(LABEL_DESCRIPTIONS[n], `${n} の説明が未定義`);
    }
  });

  it("setup-labels.sh の既存ラベルが LabelsConst の色・説明と一致する", () => {
    for (const [name, { color, desc }] of scriptLabels()) {
      if (name in LABEL_COLORS) assert.equal(color, LABEL_COLORS[name], name);
      if (name in LABEL_DESCRIPTIONS)
        assert.equal(desc, LABEL_DESCRIPTIONS[name], name);
    }
  });

  it("スターター設定の branches.tag が {{VERSION}} をちょうど1回含む", () => {
    const tag = starterConfig.branches.tag;
    assert.equal(tag, "feature/tag-{{VERSION}}");
    assert.equal(tag.split("{{VERSION}}").length - 1, 1);
  });

  it("スターター CLAUDE.md に 4 階層ブランチ運用が記載されている", () => {
    const md = readFileSync("templates/caller-repo/child/CLAUDE.md", "utf8");
    assert.match(md, /feature\/tag-<x\.y\.z>/);
    assert.match(md, /version:major/);
    assert.match(md, /人間/);
  });
});
