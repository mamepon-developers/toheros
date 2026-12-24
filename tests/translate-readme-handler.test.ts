import "reflect-metadata";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import type { ToherosConfigDto } from "../core/entities/dto/index.ts";
import type { IShellExecutor } from "../core/entities/utility/index.ts";
import { CommitSha, TextVo, TitleVo } from "../core/entities/vo/index.ts";
import { TranslateReadmeHandler } from "../src/handler/implement/TranslateReadmeHandler.ts";
import { ReadmeTranslationLogic } from "../src/logic/implement/ReadmeTranslationLogic.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";

const config = {
  anthropic: {},
  language: new TitleVo("Japanese"),
} as unknown as ToherosConfigDto;
const LINK = "[English](README.en.md)";
const TRANSLATED_LINK = "[日本語](README.md)";
const SRC = `${LINK}\n\n# 見出し\n\n本文\n`;

const BEFORE_SHA = CommitSha.of("a".repeat(40));
const HEAD_SHA = CommitSha.of("b".repeat(40));

const setup = (opts: { en?: string; diff?: string; output?: string }) => {
  const dir = mkdtempSync(join(tmpdir(), "tr-test-"));
  const ja = join(dir, "README.md");
  const en = join(dir, "README.en.md");
  writeFileSync(ja, SRC);
  if (opts.en !== undefined) writeFileSync(en, opts.en);
  let agentCalls = 0;
  const claude: IClaudeRepository = {
    extractJson: <T>() => ({}) as T,
    runJson: async <T>() => ({}) as T,
    runAgent: async (req) => {
      agentCalls++;
      if (opts.output !== undefined)
        writeFileSync(
          String(req.variables?.get("OUTPUT_PATH")?.getValue()),
          opts.output,
        );
    },
  };
  const shell = { capture: () => opts.diff ?? "" } as unknown as IShellExecutor;
  const handler = new TranslateReadmeHandler(
    new ReadmeTranslationLogic(),
    claude,
    shell,
  );
  const ctx = {
    config,
    beforeSha: BEFORE_SHA,
    headSha: HEAD_SHA,
    readmePath: new TextVo(ja),
    englishReadmePath: new TextVo(en),
  };
  return { handler, ctx, en, calls: () => agentCalls };
};

describe("TranslateReadmeHandler (#414)", () => {
  it("差分がない場合は Claude を呼ばず README.en.md を変更しない", async () => {
    const s = setup({ en: "EN\n", diff: "" });
    const r = await s.handler.handle(s.ctx);
    assert.ok(r.success);
    assert.equal(s.calls(), 0);
    assert.equal(readFileSync(s.en, "utf8"), "EN\n");
  });

  it("差分ありで翻訳が検証を通れば README.en.md を更新する", async () => {
    const out = `${TRANSLATED_LINK}\n\n# Heading\n\nBody\n`;
    const s = setup({
      en: `${TRANSLATED_LINK}\n\n# Heading\n\nOld\n`,
      diff: "@@ -5 +5 @@\n-旧\n+本文\n",
      output: out,
    });
    const r = await s.handler.handle(s.ctx);
    assert.ok(r.success);
    assert.equal(readFileSync(s.en, "utf8"), out);
  });

  it("README.en.md が無い場合は全文翻訳モードで動作する", async () => {
    const out = `${TRANSLATED_LINK}\n\n# Heading\n\nBody\n`;
    const s = setup({ output: out });
    const r = await s.handler.handle(s.ctx);
    assert.ok(r.success);
    assert.equal(r.success && r.data?.fullTranslation.getValue(), true);
    assert.equal(readFileSync(s.en, "utf8"), out);
  });

  it("runAgent の variables は小さく README 本文を含まず、一時ファイル経由で渡す", async () => {
    const big = `${LINK}\n\n# 見出し\n\n${"あ".repeat(40000)}\n`;
    const bigEn = `${TRANSLATED_LINK}\n\n# Heading\n\n${"a".repeat(115000)}\n`;
    const dir = mkdtempSync(join(tmpdir(), "tr-big-"));
    const ja = join(dir, "README.md");
    const en = join(dir, "README.en.md");
    writeFileSync(ja, big);
    writeFileSync(en, bigEn);
    let vars: Record<string, string> = {};
    let jaFile = "";
    let workDir = "";
    const claude: IClaudeRepository = {
      extractJson: <T>() => ({}) as T,
      runJson: async <T>() => ({}) as T,
      runAgent: async (req) => {
        const plain = req.variables?.toPlain() ?? {};
        vars = plain;
        jaFile = readFileSync(plain.README_JA_PATH ?? "", "utf8");
        workDir = dirname(plain.README_JA_PATH ?? "");
        writeFileSync(plain.OUTPUT_PATH ?? "", "# Heading\n");
      },
    };
    const shell = {
      capture: () => "@@ -5 +5 @@\n-旧\n+新\n",
    } as unknown as IShellExecutor;
    const handler = new TranslateReadmeHandler(
      new ReadmeTranslationLogic(),
      claude,
      shell,
    );
    await handler.handle({
      config,
      beforeSha: BEFORE_SHA,
      headSha: HEAD_SHA,
      readmePath: new TextVo(ja),
      englishReadmePath: new TextVo(en),
    });
    for (const v of Object.values(vars)) assert.ok(v.length < 4096);
    assert.ok(!("README_JA" in vars) && !("README_EN" in vars));
    assert.equal(jaFile, big);
    assert.equal(existsSync(workDir), false);
  });

  it("README.en.md を最後に更新したコミットを差分の起点にする", async () => {
    const s = setup({ en: `${TRANSLATED_LINK}\n`, diff: "" });
    const cmds: string[] = [];
    const lastSha = "1234567890abcdef1234567890abcdef12345678";
    const shell = {
      capture: (cmd: string) => {
        cmds.push(cmd);
        return cmd.startsWith("git log") ? `${lastSha}\n` : "";
      },
    } as unknown as IShellExecutor;
    const handler = new TranslateReadmeHandler(
      new ReadmeTranslationLogic(),
      { runAgent: async () => {} } as unknown as IClaudeRepository,
      shell,
    );
    await handler.handle({
      config,
      beforeSha: BEFORE_SHA,
      headSha: HEAD_SHA,
      readmePath: s.ctx.readmePath,
      englishReadmePath: new TextVo(s.en),
    });
    assert.ok(
      cmds.some((c) =>
        c.includes(`git diff --unified=0 ${lastSha} ${HEAD_SHA.getValue()}`),
      ),
    );
  });

  it("README.en.md が無い場合は README_EN_PATH が空ファイルで FULL_TRANSLATION が true", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tr-noen-"));
    const ja = join(dir, "README.md");
    writeFileSync(ja, SRC);
    let vars: Record<string, string> = {};
    let enContent = "x";
    const claude: IClaudeRepository = {
      extractJson: <T>() => ({}) as T,
      runJson: async <T>() => ({}) as T,
      runAgent: async (req) => {
        const plain = req.variables?.toPlain() ?? {};
        vars = plain;
        enContent = readFileSync(plain.README_EN_PATH ?? "", "utf8");
      },
    };
    const handler = new TranslateReadmeHandler(
      new ReadmeTranslationLogic(),
      claude,
      { capture: () => "" } as unknown as IShellExecutor,
    );
    await handler.handle({
      config,
      beforeSha: BEFORE_SHA,
      headSha: HEAD_SHA,
      readmePath: new TextVo(ja),
      englishReadmePath: new TextVo(join(dir, "README.en.md")),
    });
    assert.equal(enContent, "");
    assert.equal(vars.FULL_TRANSLATION, "true");
  });

  it("検証失敗時は README.en.md を書き換えずエラー終了する", async () => {
    const s = setup({
      en: "EN\n",
      diff: "@@ -5 +5 @@\n-旧\n+本文\n",
      output: "# Heading\n",
    });
    const r = await s.handler.handle(s.ctx);
    assert.equal(r.success, false);
    assert.equal(readFileSync(s.en, "utf8"), "EN\n");
  });

  it("beforeSha が zero-SHA で git log が取れない場合は EMPTY_TREE SHA へフォールバックし、不正 SHA / head zero-SHA は拒否する (#649)", async () => {
    const s = setup({ en: `${TRANSLATED_LINK}\n`, diff: "" });
    const cmds: string[] = [];
    const handler = new TranslateReadmeHandler(
      new ReadmeTranslationLogic(),
      { runAgent: async () => {} } as unknown as IClaudeRepository,
      {
        capture: (cmd: string) => {
          cmds.push(cmd);
          if (cmd.startsWith("git log")) return "";
          return "";
        },
      } as unknown as IShellExecutor,
    );

    const zeroBefore = await handler.handle({
      config,
      beforeSha: CommitSha.ZERO,
      headSha: HEAD_SHA,
      readmePath: s.ctx.readmePath,
      englishReadmePath: new TextVo(s.en),
    });
    assert.equal(zeroBefore.success, true);
    assert.ok(
      cmds.some((c) =>
        c.includes(
          `git diff --unified=0 ${CommitSha.EMPTY_TREE.getValue()} ${HEAD_SHA.getValue()}`,
        ),
      ),
    );

    const badBefore = await handler.handle({
      config,
      beforeSha: CommitSha.of("not-a-sha"),
      headSha: HEAD_SHA,
      readmePath: s.ctx.readmePath,
      englishReadmePath: new TextVo(s.en),
    });
    assert.equal(badBefore.success, false);

    const zeroHead = await handler.handle({
      config,
      beforeSha: BEFORE_SHA,
      headSha: CommitSha.ZERO,
      readmePath: s.ctx.readmePath,
      englishReadmePath: new TextVo(s.en),
    });
    assert.equal(zeroHead.success, false);
  });
});
