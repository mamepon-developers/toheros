import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ClaudeCliInstallActionVo,
  PackageManagerNameVo,
} from "../core/entities/vo/index.ts";

describe("PackageManagerNameVo / ClaudeCliInstallActionVo", () => {
  it("PackageManagerNameVo は pnpm / yarn / npm / 空文字のみ有効", () => {
    for (const v of ["pnpm", "yarn", "npm", ""] as const) {
      assert.equal(new PackageManagerNameVo(v).isValid(), true, v);
    }
    assert.equal(new PackageManagerNameVo("bun" as never).isValid(), false);
    assert.equal(
      PackageManagerNameVo.Npm.equals(new PackageManagerNameVo("npm")),
      true,
    );
  });
  it("ClaudeCliInstallActionVo は skip / use-cache / install のみ有効", () => {
    for (const v of ["skip", "use-cache", "install"] as const) {
      assert.equal(new ClaudeCliInstallActionVo(v).isValid(), true, v);
    }
    assert.equal(new ClaudeCliInstallActionVo("x" as never).isValid(), false);
    assert.equal(
      ClaudeCliInstallActionVo.Skip.equals(ClaudeCliInstallActionVo.Install),
      false,
    );
  });
});
