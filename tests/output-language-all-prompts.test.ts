import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { renderPrompt } from "./helpers/di-policy-adapters.ts";

const ROOT = resolve(import.meta.dirname, "..");

describe("All 9 Claude prompts {{OUTPUT_LANGUAGE}} coverage and handler wiring", () => {
  const promptFiles = readdirSync(join(ROOT, "prompts"))
    .filter((f) => f.endsWith(".md"))
    .sort();

  it("includes {{OUTPUT_LANGUAGE}} in all 14 prompt files and renders cleanly without residual placeholders", () => {
    assert.equal(promptFiles.length, 14);
    for (const file of promptFiles) {
      const raw = readFileSync(join(ROOT, "prompts", file), "utf8");
      assert.ok(
        raw.includes("{{OUTPUT_LANGUAGE}}"),
        `prompts/${file} must include {{OUTPUT_LANGUAGE}}`,
      );
      const rendered = renderPrompt(file, { OUTPUT_LANGUAGE: "English" });
      assert.ok(rendered.includes("English"), `${file} must render English`);
      assert.equal(
        rendered.includes("{{OUTPUT_LANGUAGE}}"),
        false,
        `${file} must not leave unrendered {{OUTPUT_LANGUAGE}}`,
      );
    }
  });

  it("instructs acceptance-checker to write summary in {{OUTPUT_LANGUAGE}} while keeping JSON keys and indices verbatim", () => {
    const src = readFileSync(
      join(ROOT, "prompts", "acceptance-checker.md"),
      "utf8",
    );
    assert.match(src, /"summary":\s*"[^"]*\{\{OUTPUT_LANGUAGE\}\}[^"]*"/);
    assert.ok(src.includes("JSON のキー名"));
    assert.ok(src.includes("原文のまま"));
  });

  it("instructs implementer, pr-reviser, and conflict-resolver on natural-language / user-facing strings vs existing code comments & identifiers", () => {
    for (const file of [
      "implementer.md",
      "pr-reviser.md",
      "conflict-resolver.md",
    ]) {
      const src = readFileSync(join(ROOT, "prompts", file), "utf8");
      assert.ok(src.includes("{{OUTPUT_LANGUAGE}}"), file);
      assert.ok(src.includes("既存コードのコメント・識別子"), file);
      assert.ok(src.includes("原文のまま"), file);
    }
  });

  it("passes OUTPUT_LANGUAGE: config.language at every prompt invocation site across all handlers", () => {
    const handlerDir = join(ROOT, "src", "handler", "implement");
    const handlerFiles = readdirSync(handlerDir)
      .filter((f) => f.endsWith(".ts"))
      .sort();
    const seenPrompts = new Set<string>();

    for (const file of handlerFiles) {
      const src = readFileSync(join(handlerDir, file), "utf8");
      const callRe =
        /promptFileName:\s*(?:new\s+TextVo\(\s*)?"([^"]+\.md)"\)?[\s\S]*?variables:\s*(?:TemplateVariablesVo\.fromPlain\(\s*)?\{([\s\S]*?)\}\s*\)?,\s*\}\)/g;
      for (const match of src.matchAll(callRe)) {
        const promptName = match[1];
        const varsBlock = match[2];
        seenPrompts.add(promptName);
        assert.match(
          varsBlock,
          /\bOUTPUT_LANGUAGE:\s*config\.language\b/,
          `${file} invocation of ${promptName} must pass OUTPUT_LANGUAGE: config.language`,
        );
      }
    }

    for (const target of [
      "implementer.md",
      "pr-reviser.md",
      "acceptance-checker.md",
      "conflict-resolver.md",
    ]) {
      assert.equal(
        seenPrompts.has(target),
        true,
        `expected handler invocation for ${target}`,
      );
    }
    assert.deepEqual([...seenPrompts].sort(), promptFiles);
  });
});
