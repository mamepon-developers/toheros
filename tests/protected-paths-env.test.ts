import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ShellExecutor } from "../core/entities/utility/ShellExecutor.ts";
import { TextVo } from "../core/entities/vo/index.ts";

describe("保護パスの env 引き継ぎ (#443)", () => {
  it("runUntrusted / runQualityGates は ANTHROPIC_API_KEY など *_API_KEY を除去する", () => {
    const keys = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GITHUB_TOKEN"];
    const saved = keys.map((k) => process.env[k]);
    for (const k of keys) process.env[k] = "v";
    const seen: NodeJS.ProcessEnv[] = [];
    try {
      const sh = new ShellExecutor({
        runFn: (_c, o) => {
          seen.push(o?.env ?? process.env);
        },
      });
      sh.runUntrusted("x");
      sh.runQualityGates({ lint: new TextVo("x") });
    } finally {
      keys.forEach((k, i) => {
        if (saved[i] === undefined) delete process.env[k];
        else process.env[k] = saved[i];
      });
    }
    assert.equal(seen.length, 2);
    for (const env of seen)
      for (const k of keys) assert.equal(env[k], undefined);
  });

  it("setupPackageManager（install）は GitHub トークンを除去し、レジストリ用トークンのみ引き継ぐ", () => {
    const keys = ["GITHUB_TOKEN", "GH_TOKEN", "ANTHROPIC_API_KEY", "NPM_TOKEN"];
    const saved = keys.map((k) => process.env[k]);
    for (const k of keys) process.env[k] = "v";
    const seen: NodeJS.ProcessEnv[] = [];
    try {
      new ShellExecutor({
        runFn: (_c, o) => {
          seen.push(o?.env ?? process.env);
        },
      }).setupPackageManager({
        packageManager: "npm",
        commands: { install: "npm ci" },
      } as never);
    } finally {
      keys.forEach((k, i) => {
        if (saved[i] === undefined) delete process.env[k];
        else process.env[k] = saved[i];
      });
    }
    assert.ok(seen.length > 0);
    for (const env of seen) {
      assert.equal(env.GITHUB_TOKEN, undefined);
      assert.equal(env.GH_TOKEN, undefined);
      assert.equal(env.ANTHROPIC_API_KEY, undefined);
      assert.equal(env.NPM_TOKEN, "v");
      assert.equal(env.COREPACK_ENABLE_DOWNLOAD_PROMPT, "0");
    }
  });

  it("setupPackageManager（commands.setup / 非 Node）でも GitHub トークンと *_API_KEY を除去する", () => {
    const keys = [
      "GITHUB_TOKEN",
      "GH_TOKEN",
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
    ];
    const saved = keys.map((k) => process.env[k]);
    for (const k of keys) process.env[k] = "secret";
    const ran: Array<{ cmd: string; env: NodeJS.ProcessEnv }> = [];
    try {
      new ShellExecutor({
        runFn: (cmd, o) => {
          ran.push({ cmd, env: o?.env ?? process.env });
        },
      }).setupPackageManager({
        packageManager: "",
        commands: {
          setup: new TextVo("rustup component add clippy"),
          install: new TextVo("cargo fetch --locked"),
        },
      });
    } finally {
      keys.forEach((k, i) => {
        if (saved[i] === undefined) delete process.env[k];
        else process.env[k] = saved[i];
      });
    }
    assert.deepEqual(
      ran.map((r) => r.cmd),
      ["rustup component add clippy", "cargo fetch --locked"],
    );
    for (const { env } of ran)
      for (const k of keys) assert.equal(env[k], undefined);
  });
});
