import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  CLAUDE_DEFAULT_MODELS,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  DEFAULT_OUTPUT_LANGUAGE,
} from "../core/entities/constants/index.ts";
import {
  DEFAULT_RISK_MATRIX_DTO,
  guardrailsToPlain,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IRouterConfigSource } from "../src/router/interfaces/shared/IRouterConfigSource.ts";
import {
  DEFAULT_CONFIG,
  formatLimitForPrompt,
  loadRepoConfig,
  normalizeConfig,
  normalizeMaxReviewIterations,
  normalizeOutputLanguage,
  normalizeTemplatePath,
  type PartialAiLoopConfig,
  parseConfigJson,
} from "./helpers/di-policy-adapters.ts";

function withTempConfig(content: string, fn: (path: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "toheros-config-"));
  try {
    const path = join(dir, "toheros.config.json");
    writeFileSync(path, content, "utf8");
    fn(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function captureError(fn: () => unknown): Error {
  try {
    fn();
  } catch (error: unknown) {
    assert.ok(error instanceof Error);
    return error;
  }
  assert.fail("expected function to throw");
}

describe("parseConfigJson", () => {
  it("returns the parsed object for valid JSON", () => {
    const parsed = parseConfigJson('{ "aiLabel": "MyAI" }', "cfg.json");
    assert.deepEqual(parsed, { aiLabel: "MyAI" });
  });

  it("wraps syntax errors with the source path and original message", () => {
    const text = '{ "aiLabel": "AI", }';
    let original: unknown;
    try {
      JSON.parse(text);
    } catch (error: unknown) {
      original = error;
    }
    assert.ok(original instanceof SyntaxError);

    const error = captureError(() => parseConfigJson(text, "some/cfg.json"));
    assert.ok(error.message.includes("some/cfg.json"));
    assert.ok(error.message.includes(original.message));
    assert.ok(error.cause instanceof SyntaxError);
  });

  it("rejects non-object roots with the source path", () => {
    for (const text of ["null", "[]", "42", '"str"', "true"]) {
      const error = captureError(() => parseConfigJson(text, "x/cfg.json"));
      assert.ok(!(error instanceof TypeError));
      assert.ok(error.message.includes("x/cfg.json"));
      assert.ok(error.message.includes("root must be a JSON object"));
    }
  });
});

describe("loadRepoConfig", () => {
  it("throws an error containing the path and SyntaxError message for malformed JSON", () => {
    withTempConfig('{ "aiLabel": "AI", }', (path) => {
      const error = captureError(() => loadRepoConfig(path));
      assert.ok(error.message.includes(path));
      assert.ok(error.cause instanceof SyntaxError);
      assert.ok(error.message.includes(error.cause.message));
    });
  });

  it("throws a path-bearing error (not TypeError) when the root is null", () => {
    withTempConfig("null", (path) => {
      const error = captureError(() => loadRepoConfig(path));
      assert.ok(!(error instanceof TypeError));
      assert.ok(error.message.includes(path));
      assert.ok(error.message.includes("root must be a JSON object"));
    });
  });

  it("throws a path-bearing error when the root is an array", () => {
    withTempConfig("[]", (path) => {
      const error = captureError(() => loadRepoConfig(path));
      assert.ok(error.message.includes(path));
      assert.ok(error.message.includes("root must be a JSON object"));
    });
  });

  it("merges a valid config with defaults", () => {
    withTempConfig(
      '{ "aiLabel": "MyAI", "guardrails": { "maxChangedFiles": 5 } }',
      (path) => {
        const config = loadRepoConfig(path);
        assert.equal(config.aiLabel, "MyAI");
        assert.equal(config.guardrails.maxChangedFiles, 5);
        assert.equal(
          config.guardrails.maxChangedLines,
          DEFAULT_CONFIG.guardrails.maxChangedLines,
        );
      },
    );
  });

  it("returns defaults for a missing path or empty string", () => {
    const dir = mkdtempSync(join(tmpdir(), "toheros-config-"));
    try {
      const missing = join(dir, "does-not-exist.json");
      assert.deepEqual(loadRepoConfig(missing), normalizeConfig({}));
      assert.deepEqual(loadRepoConfig(""), normalizeConfig({}));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("normalizeOutputLanguage", () => {
  it("returns the default language when undefined", () => {
    assert.equal(normalizeOutputLanguage(undefined), "Japanese");
    assert.equal(normalizeOutputLanguage(), "Japanese");
  });

  it("returns the given language string", () => {
    assert.equal(normalizeOutputLanguage("English"), "English");
  });

  it("trims surrounding whitespace", () => {
    assert.equal(normalizeOutputLanguage("  English  "), "English");
  });

  it("falls back to the default for empty, blank, or non-string values", () => {
    assert.equal(normalizeOutputLanguage(""), "Japanese");
    assert.equal(normalizeOutputLanguage("   "), "Japanese");
    assert.equal(normalizeOutputLanguage(123), "Japanese");
    assert.equal(normalizeOutputLanguage(null), "Japanese");
  });
});

describe("normalizeConfig language", () => {
  it("DEFAULT_CONFIG.language equals DEFAULT_OUTPUT_LANGUAGE", () => {
    assert.equal(DEFAULT_OUTPUT_LANGUAGE, "Japanese");
    assert.equal(DEFAULT_CONFIG.language, DEFAULT_OUTPUT_LANGUAGE);
  });

  it("defaults to Japanese when language is omitted", () => {
    assert.equal(normalizeConfig({}).language, "Japanese");
  });

  it("keeps a configured language", () => {
    assert.equal(normalizeConfig({ language: "English" }).language, "English");
  });

  it("trims surrounding whitespace", () => {
    assert.equal(
      normalizeConfig({ language: "  English  " }).language,
      "English",
    );
  });

  it("falls back to Japanese for empty or blank strings", () => {
    assert.equal(normalizeConfig({ language: "" }).language, "Japanese");
    assert.equal(normalizeConfig({ language: "   " }).language, "Japanese");
  });

  it("falls back to Japanese for non-string values", () => {
    assert.equal(
      normalizeConfig({ language: 123 as unknown as string }).language,
      "Japanese",
    );
  });
});

describe("normalizeConfig branches", () => {
  it("fills default branch naming patterns when omitted", () => {
    const config = normalizeConfig({});
    assert.equal(config.branches.projectBase, "ai/project-{{ISSUE_NUMBER}}");
    assert.equal(config.branches.issue, "ai/issue-{{ISSUE_NUMBER}}");
    assert.equal(config.branches.childIssue, "ai/issue-{{ISSUE_NUMBER}}");
  });

  it("applies user-specified patterns", () => {
    const config = normalizeConfig({
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        issue: "feature/issue-{{ISSUE_NUMBER}}",
        childIssue: "feature/child-{{ISSUE_NUMBER}}",
      },
    });
    assert.equal(
      config.branches.projectBase,
      "feature/base-issue-{{ISSUE_NUMBER}}",
    );
    assert.equal(config.branches.issue, "feature/issue-{{ISSUE_NUMBER}}");
    assert.equal(config.branches.childIssue, "feature/child-{{ISSUE_NUMBER}}");
  });

  it("inherits the normalized issue pattern when childIssue is omitted", () => {
    const config = normalizeConfig({
      branches: { issue: "  feature/issue-{{ISSUE_NUMBER}}  " },
    });
    assert.equal(config.branches.issue, "feature/issue-{{ISSUE_NUMBER}}");
    assert.equal(config.branches.childIssue, "feature/issue-{{ISSUE_NUMBER}}");
    assert.equal(config.branches.projectBase, "ai/project-{{ISSUE_NUMBER}}");
  });

  it("trims surrounding whitespace", () => {
    const config = normalizeConfig({
      branches: { projectBase: "  feature/base-issue-{{ISSUE_NUMBER}}\t" },
    });
    assert.equal(
      config.branches.projectBase,
      "feature/base-issue-{{ISSUE_NUMBER}}",
    );
  });

  it("falls back to defaults for empty, placeholder-less, invalid, or non-string values", () => {
    const config = normalizeConfig({
      branches: {
        projectBase: "   ",
        issue: "feature/issue",
        childIssue: "bad..name-{{ISSUE_NUMBER}}",
      },
    });
    assert.equal(config.branches.projectBase, "ai/project-{{ISSUE_NUMBER}}");
    assert.equal(config.branches.issue, "ai/issue-{{ISSUE_NUMBER}}");
    assert.equal(config.branches.childIssue, "ai/issue-{{ISSUE_NUMBER}}");

    const nonString = normalizeConfig({
      branches: { projectBase: 123, issue: null, childIssue: ["x"] },
    } as unknown as PartialAiLoopConfig);
    assert.equal(nonString.branches.projectBase, "ai/project-{{ISSUE_NUMBER}}");
    assert.equal(nonString.branches.issue, "ai/issue-{{ISSUE_NUMBER}}");
    assert.equal(nonString.branches.childIssue, "ai/issue-{{ISSUE_NUMBER}}");
  });

  it("falls back invalid childIssue to the normalized issue pattern", () => {
    const config = normalizeConfig({
      branches: {
        issue: "feature/issue-{{ISSUE_NUMBER}}",
        childIssue: "feature child {{ISSUE_NUMBER}}",
      },
    });
    assert.equal(config.branches.childIssue, "feature/issue-{{ISSUE_NUMBER}}");
  });

  it("fills default branches.tag when omitted and rejects values without {{VERSION}}", () => {
    assert.equal(normalizeConfig({}).branches.tag, "feature/tag-{{VERSION}}");
    const repoCfg = loadRepoConfig(
      join(import.meta.dirname, "..", ".github", "toheros.config.json"),
    );
    assert.equal(repoCfg.branches.tag, "feature/tag-{{VERSION}}");
    assert.equal(
      normalizeConfig({ branches: { tag: "  release/tag-{{VERSION}}  " } })
        .branches.tag,
      "release/tag-{{VERSION}}",
    );
    for (const tag of [
      "",
      "feature/tag",
      "feature/tag-1.0.0",
      "feature/tag-{{ISSUE_NUMBER}}",
      "feature/tag-{{VERSION}}-{{VERSION}}",
      "feature/bad..{{VERSION}}",
      123,
      null,
    ]) {
      assert.throws(
        () => normalizeConfig({ branches: { tag } } as PartialAiLoopConfig),
        /branches\.tag/,
      );
    }
  });
});

describe("normalizeConfig pullRequest", () => {
  it("fills default title templates and empty body template paths", () => {
    const config = normalizeConfig({});
    assert.equal(
      config.pullRequest.issue.titleTemplate,
      "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})",
    );
    assert.equal(
      config.pullRequest.projectIntegration.titleTemplate,
      "TaskGroup #{{ISSUE_NUMBER}}: 統合ブランチ {{HEAD_BRANCH}} を {{BASE_BRANCH}} へマージ",
    );
    assert.equal(config.pullRequest.issue.bodyTemplatePath, "");
    assert.equal(config.pullRequest.projectIntegration.bodyTemplatePath, "");
  });

  it("applies user-specified templates and trims body template paths", () => {
    const config = normalizeConfig({
      pullRequest: {
        issue: {
          titleTemplate: "fix: {{ISSUE_TITLE}}",
          bodyTemplatePath: "  .github/toheros/pr-body.md  ",
        },
        projectIntegration: {
          titleTemplate: "Integrate #{{ISSUE_NUMBER}}",
          bodyTemplatePath: "templates/integration.md",
        },
      },
    });
    assert.equal(
      config.pullRequest.issue.titleTemplate,
      "fix: {{ISSUE_TITLE}}",
    );
    assert.equal(
      config.pullRequest.issue.bodyTemplatePath,
      ".github/toheros/pr-body.md",
    );
    assert.equal(
      config.pullRequest.projectIntegration.titleTemplate,
      "Integrate #{{ISSUE_NUMBER}}",
    );
    assert.equal(
      config.pullRequest.projectIntegration.bodyTemplatePath,
      "templates/integration.md",
    );
  });

  it("falls back title templates for empty or non-string values", () => {
    const config = normalizeConfig({
      pullRequest: {
        issue: { titleTemplate: "" },
        projectIntegration: { titleTemplate: 42 },
      },
    } as unknown as PartialAiLoopConfig);
    assert.equal(
      config.pullRequest.issue.titleTemplate,
      DEFAULT_CONFIG.pullRequest.issue.titleTemplate,
    );
    assert.equal(
      config.pullRequest.projectIntegration.titleTemplate,
      DEFAULT_CONFIG.pullRequest.projectIntegration.titleTemplate,
    );
  });

  it("falls back body template paths that are absolute or contain .. segments", () => {
    const config = normalizeConfig({
      pullRequest: {
        issue: { bodyTemplatePath: "/etc/passwd" },
        projectIntegration: { bodyTemplatePath: "templates/../../secret.md" },
      },
    });
    assert.equal(config.pullRequest.issue.bodyTemplatePath, "");
    assert.equal(config.pullRequest.projectIntegration.bodyTemplatePath, "");
  });
});

describe("normalizeTemplatePath", () => {
  it("returns empty string for unset, blank, or non-string values", () => {
    assert.equal(normalizeTemplatePath(undefined), "");
    assert.equal(normalizeTemplatePath("   "), "");
    assert.equal(normalizeTemplatePath(1), "");
  });

  it("rejects absolute paths and parent directory segments", () => {
    assert.equal(normalizeTemplatePath("/abs/path.md"), "");
    assert.equal(normalizeTemplatePath("C:\\templates\\body.md"), "");
    assert.equal(normalizeTemplatePath("../body.md"), "");
    assert.equal(normalizeTemplatePath("a\\..\\body.md"), "");
  });

  it("keeps relative paths including names that merely contain dots", () => {
    assert.equal(normalizeTemplatePath(" docs/..body.md "), "docs/..body.md");
    assert.equal(
      normalizeTemplatePath("./templates/pr.md"),
      "./templates/pr.md",
    );
  });
});

describe("normalizeConfig existing sections", () => {
  it("keeps existing sections unchanged when branches / pullRequest are added", () => {
    const config = normalizeConfig({
      branches: { issue: "feature/issue-{{ISSUE_NUMBER}}" },
    });
    assert.deepEqual(config.board, DEFAULT_CONFIG.board);
    assert.deepEqual(config.guardrails, DEFAULT_CONFIG.guardrails);
    assert.deepEqual(config.loop, DEFAULT_CONFIG.loop);
  });
});

describe("normalizeMaxReviewIterations", () => {
  it("accepts positive integers", () => {
    assert.equal(normalizeMaxReviewIterations(5), 5);
    assert.equal(normalizeMaxReviewIterations(1), 1);
  });

  it("accepts numeric strings (trimmed)", () => {
    assert.equal(normalizeMaxReviewIterations("5"), 5);
    assert.equal(normalizeMaxReviewIterations(" 7 "), 7);
  });

  it("falls back to the default for invalid values", () => {
    for (const raw of [
      0,
      -1,
      2.5,
      Number.NaN,
      "abc",
      "",
      null,
      undefined,
      true,
      {},
    ]) {
      assert.equal(
        normalizeMaxReviewIterations(raw),
        DEFAULT_MAX_REVIEW_ITERATIONS,
        `raw=${String(raw)}`,
      );
    }
    assert.equal(DEFAULT_MAX_REVIEW_ITERATIONS, 3);
  });

  it("is applied by normalizeConfig to guardrails.maxReviewIterations", () => {
    assert.equal(
      normalizeConfig({ guardrails: { maxReviewIterations: 5 } }).guardrails
        .maxReviewIterations,
      5,
    );
    assert.equal(
      normalizeConfig({
        guardrails: { maxReviewIterations: "abc" as any },
      }).guardrails.maxReviewIterations,
      3,
    );
    assert.equal(normalizeConfig({}).guardrails.maxReviewIterations, 3);
  });
});

describe("gate1 / gate2 maxChangedLines normalization", () => {
  function lines(
    raw: PartialAiLoopConfig,
  ): [number | null, number | null, number | null] {
    const g = normalizeConfig(raw).guardrails;
    return [
      g.gate1.maxChangedLines,
      g.gate2.maxChangedLines,
      g.maxChangedLines,
    ];
  }

  it("defaults both gates (and the legacy key) to 400", () => {
    assert.deepEqual(lines({}), [400, 400, 400]);
  });

  it("allows gate1 and gate2 to be configured separately", () => {
    assert.deepEqual(
      lines({
        guardrails: {
          gate1: { maxChangedLines: 300 },
          gate2: { maxChangedLines: 500 },
        },
      }),
      [300, 500, 500],
    );
  });

  it("clamps gate1 to gate2 when gate1 exceeds gate2", () => {
    assert.deepEqual(
      lines({
        guardrails: {
          gate1: { maxChangedLines: 600 },
          gate2: { maxChangedLines: 500 },
        },
      }),
      [500, 500, 500],
    );
  });

  it("does not allow gate1 to be unlimited when gate2 has a limit", () => {
    assert.deepEqual(
      lines({
        guardrails: {
          gate1: { maxChangedLines: null },
          gate2: { maxChangedLines: 500 },
        },
      }),
      [500, 500, 500],
    );
    assert.deepEqual(
      lines({
        guardrails: {
          gate1: { maxChangedLines: 0 },
          gate2: { maxChangedLines: 500 },
        },
      }),
      [500, 500, 500],
    );
  });

  it("treats gate2 = 0 / null as unlimited, and gate1 follows when omitted", () => {
    assert.deepEqual(lines({ guardrails: { gate2: { maxChangedLines: 0 } } }), [
      null,
      null,
      null,
    ]);
    assert.deepEqual(
      lines({ guardrails: { gate2: { maxChangedLines: null } } }),
      [null, null, null],
    );
  });

  it("keeps gate1 as-is when gate2 is unlimited", () => {
    assert.deepEqual(
      lines({
        guardrails: {
          gate1: { maxChangedLines: 200 },
          gate2: { maxChangedLines: null },
        },
      }),
      [200, null, null],
    );
  });

  it("falls back to the legacy guardrails.maxChangedLines", () => {
    assert.deepEqual(
      lines({ guardrails: { maxChangedLines: 250 } }),
      [250, 250, 250],
    );
    assert.deepEqual(
      lines({
        guardrails: { maxChangedLines: 250, gate1: { maxChangedLines: 100 } },
      }),
      [100, 250, 250],
    );
    assert.deepEqual(
      lines({
        guardrails: { maxChangedLines: 250, gate2: { maxChangedLines: 500 } },
      }),
      [500, 500, 500],
    );
  });

  it("treats negative, fractional and non-numeric values as unspecified", () => {
    for (const invalid of [-1, 1.5, "abc"] as unknown[]) {
      const bad = invalid as number;
      assert.deepEqual(
        lines({
          guardrails: {
            gate1: { maxChangedLines: bad },
            gate2: { maxChangedLines: bad },
          },
        }),
        [400, 400, 400],
      );
      assert.deepEqual(
        lines({
          guardrails: { maxChangedLines: 250, gate2: { maxChangedLines: bad } },
        }),
        [250, 250, 250],
      );
      assert.deepEqual(
        lines({
          guardrails: { maxChangedLines: bad, gate1: { maxChangedLines: bad } },
        }),
        [400, 400, 400],
      );
    }
  });

  it("accepts numeric strings for maxChangedLines like maxReviewIterations", () => {
    const raw = {
      guardrails: {
        gate1: { maxChangedLines: " 300 " },
        gate2: { maxChangedLines: "500" },
      },
    } as unknown as PartialAiLoopConfig;
    assert.deepEqual(lines(raw), [300, 500, 500]);
    const legacy = {
      guardrails: { maxChangedLines: "0" },
    } as unknown as PartialAiLoopConfig;
    assert.deepEqual(lines(legacy), [null, null, null]);
  });

  it("ignores non-plain-object gate1 / gate2 values instead of spreading them", () => {
    for (const bad of ["off", ["x", "y"], 42]) {
      const g = normalizeConfig({
        guardrails: { gate1: bad, gate2: bad, maxChangedLines: 250 },
      } as unknown as PartialAiLoopConfig).guardrails;
      assert.deepEqual(g.gate1, {
        ...DEFAULT_CONFIG.guardrails.gate1,
        maxChangedLines: 250,
      });
      assert.deepEqual(g.gate2, {
        ...DEFAULT_CONFIG.guardrails.gate2,
        maxChangedLines: 250,
      });
      assert.ok(!("0" in g.gate1) && !("0" in g.gate2));
    }
  });
});

describe("formatLimitForPrompt", () => {
  it("stringifies positive limits and renders null / 0 as 上限なし", () => {
    assert.equal(formatLimitForPrompt(400), "400");
    assert.equal(formatLimitForPrompt(null), "上限なし");
    assert.equal(formatLimitForPrompt(0), "上限なし");
  });
});

describe("maxChangedFiles normalization", () => {
  function files(value: unknown): number | null {
    return normalizeConfig({
      guardrails: { maxChangedFiles: value },
    } as unknown as PartialAiLoopConfig).guardrails.maxChangedFiles;
  }

  it("未指定時はデフォルト 12 を返す", () => {
    assert.equal(normalizeConfig({}).guardrails.maxChangedFiles, 12);
  });

  it("正の整数はそのまま受け付ける", () => {
    assert.equal(files(5), 5);
  });

  it("null と 0 は無制限（null）として扱う", () => {
    assert.equal(files(null), null);
    assert.equal(files(0), null);
  });

  it("不正値（負数・小数・数字以外）はデフォルト 12 にフォールバックする", () => {
    for (const invalid of [-1, 1.5, "abc", "", true, {}, []] as unknown[]) {
      assert.equal(files(invalid), 12, `input: ${JSON.stringify(invalid)}`);
    }
  });

  it("数値文字列を整数として受け付ける", () => {
    assert.equal(files(" 8 "), 8);
    assert.equal(files("0"), null);
  });

  it("maxChangedFiles の不正値は maxChangedLines の正規化に影響しない", () => {
    const g = normalizeConfig({
      guardrails: {
        maxChangedFiles: -1,
        gate1: { maxChangedLines: 300 },
        gate2: { maxChangedLines: 500 },
      },
    } as unknown as PartialAiLoopConfig).guardrails;
    assert.deepEqual(
      [g.gate1.maxChangedLines, g.gate2.maxChangedLines, g.maxChangedLines],
      [300, 500, 500],
    );
    const legacy = normalizeConfig({
      guardrails: { maxChangedFiles: "abc", maxChangedLines: 250 },
    } as unknown as PartialAiLoopConfig).guardrails;
    assert.deepEqual(
      [
        legacy.gate1.maxChangedLines,
        legacy.gate2.maxChangedLines,
        legacy.maxChangedLines,
      ],
      [250, 250, 250],
    );
  });

  it("board.projectNumber の正規化挙動は変わらない", () => {
    assert.equal(
      normalizeConfig({ board: { projectNumber: 7 } } as PartialAiLoopConfig)
        .board.projectNumber,
      7,
    );
    assert.equal(
      normalizeConfig({
        board: { projectNumber: null },
      } as unknown as PartialAiLoopConfig).board.projectNumber,
      null,
    );
  });
});

describe("gate1 / gate2 maxChangedFiles normalization (#401)", () => {
  function gateFiles(
    raw: PartialAiLoopConfig,
  ): [number | null, number | null, number | null] {
    const g = normalizeConfig(raw).guardrails;
    return [
      g.gate1.maxChangedFiles,
      g.gate2.maxChangedFiles,
      g.maxChangedFiles,
    ];
  }

  it("defaults gate1, gate2, and legacy maxChangedFiles to 12", () => {
    assert.deepEqual(gateFiles({}), [12, 12, 12]);
  });

  it("falls back to legacy guardrails.maxChangedFiles for both gates", () => {
    assert.deepEqual(
      gateFiles({ guardrails: { maxChangedFiles: 5 } }),
      [5, 5, 5],
    );
    assert.deepEqual(
      gateFiles({
        guardrails: { maxChangedFiles: 8, gate1: { maxChangedFiles: 5 } },
      }),
      [5, 8, 8],
    );
    assert.deepEqual(
      gateFiles({
        guardrails: { maxChangedFiles: 5, gate2: { maxChangedFiles: 8 } },
      }),
      [8, 8, 8],
    );
  });

  it("allows gate1 and gate2 maxChangedFiles to be configured separately", () => {
    assert.deepEqual(
      gateFiles({
        guardrails: {
          gate1: { maxChangedFiles: 5 },
          gate2: { maxChangedFiles: 8 },
        },
      }),
      [5, 8, 8],
    );
  });

  it("clamps gate1.maxChangedFiles to gate2.maxChangedFiles when gate1 exceeds gate2", () => {
    assert.deepEqual(
      gateFiles({
        guardrails: {
          gate1: { maxChangedFiles: 20 },
          gate2: { maxChangedFiles: 8 },
        },
      }),
      [8, 8, 8],
    );
  });

  it("inherits gate2.maxChangedFiles when gate1 is omitted", () => {
    assert.deepEqual(
      gateFiles({ guardrails: { gate2: { maxChangedFiles: 8 } } }),
      [8, 8, 8],
    );
  });

  it("treats gate2.maxChangedFiles = 0 / null as unlimited and preserves finite gate1", () => {
    assert.deepEqual(
      gateFiles({ guardrails: { gate2: { maxChangedFiles: 0 } } }),
      [null, null, null],
    );
    assert.deepEqual(
      gateFiles({ guardrails: { gate2: { maxChangedFiles: null } } }),
      [null, null, null],
    );
    assert.deepEqual(
      gateFiles({
        guardrails: {
          gate1: { maxChangedFiles: 5 },
          gate2: { maxChangedFiles: 0 },
        },
      }),
      [5, null, null],
    );
    assert.deepEqual(
      gateFiles({
        guardrails: {
          gate1: { maxChangedFiles: 5 },
          gate2: { maxChangedFiles: null },
        },
      }),
      [5, null, null],
    );
  });

  it("clamps gate1.maxChangedFiles to gate2 when gate2 is finite and gate1 is null or 0", () => {
    assert.deepEqual(
      gateFiles({
        guardrails: {
          gate1: { maxChangedFiles: null },
          gate2: { maxChangedFiles: 8 },
        },
      }),
      [8, 8, 8],
    );
    assert.deepEqual(
      gateFiles({
        guardrails: {
          gate1: { maxChangedFiles: 0 },
          gate2: { maxChangedFiles: 8 },
        },
      }),
      [8, 8, 8],
    );
  });

  it("treats invalid gate*.maxChangedFiles as unspecified without affecting maxChangedLines", () => {
    for (const invalid of [-1, 1.5, "abc", "", true, {}, []] as unknown[]) {
      const bad = invalid as number;
      const g = normalizeConfig({
        guardrails: {
          gate1: { maxChangedFiles: bad, maxChangedLines: 300 },
          gate2: { maxChangedFiles: bad, maxChangedLines: 500 },
        },
      }).guardrails;
      assert.deepEqual(
        [g.gate1.maxChangedFiles, g.gate2.maxChangedFiles, g.maxChangedFiles],
        [12, 12, 12],
      );
      assert.deepEqual(
        [g.gate1.maxChangedLines, g.gate2.maxChangedLines, g.maxChangedLines],
        [300, 500, 500],
      );

      const fallbackToLegacy = normalizeConfig({
        guardrails: {
          maxChangedFiles: 7,
          gate1: { maxChangedFiles: bad },
          gate2: { maxChangedFiles: bad },
        },
      }).guardrails;
      assert.deepEqual(
        [
          fallbackToLegacy.gate1.maxChangedFiles,
          fallbackToLegacy.gate2.maxChangedFiles,
          fallbackToLegacy.maxChangedFiles,
        ],
        [7, 7, 7],
      );
    }
  });
});

describe("board.projectNumber normalization", () => {
  const projectNumberOf = (v: unknown): number | null =>
    normalizeConfig({
      board: { projectNumber: v },
    } as unknown as PartialAiLoopConfig).board.projectNumber;

  it("正の整数はそのまま受け付ける", () => {
    assert.equal(projectNumberOf(7), 7);
    assert.equal(projectNumberOf(1), 1);
  });

  it("null・未指定は null（自動検出）を返す", () => {
    assert.equal(projectNumberOf(null), null);
    assert.equal(normalizeConfig({}).board.projectNumber, null);
    assert.equal(
      normalizeConfig({ board: {} } as PartialAiLoopConfig).board.projectNumber,
      null,
    );
  });

  it("正の整数を表す数値文字列を受け付ける", () => {
    assert.equal(projectNumberOf("3"), 3);
    assert.equal(projectNumberOf(" 12 "), 12);
  });

  it("不正値はすべて null にフォールバックする", () => {
    const invalids: unknown[] = [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "0",
      "-2",
      "1.5",
      "abc",
      "",
      "  ",
      true,
      {},
      [],
    ];
    for (const v of invalids) {
      assert.equal(projectNumberOf(v), null, `input: ${JSON.stringify(v)}`);
    }
  });

  it("正規化結果は常に null か 1 以上の整数になる", () => {
    for (const v of [7, "3", " 12 ", 0, -1, 1.5, "abc", null, true]) {
      const n = projectNumberOf(v);
      assert.ok(n === null || (Number.isInteger(n) && n >= 1));
    }
  });

  it("projectNumber の正規化は board の他項目や guardrails に影響しない", () => {
    const base = normalizeConfig({
      board: { owner: "octo", projectNumber: 7 },
    } as PartialAiLoopConfig);
    const invalid = normalizeConfig({
      board: { owner: "octo", projectNumber: "abc" },
    } as unknown as PartialAiLoopConfig);
    assert.equal(invalid.board.owner, base.board.owner);
    assert.deepEqual(invalid.board.fields, base.board.fields);
    assert.deepEqual(invalid.board.statuses, base.board.statuses);
    assert.deepEqual(invalid.guardrails, base.guardrails);
  });
});

describe("normalizeConfig anthropic.models and anthropic.efforts", () => {
  it("defaults anthropic.models to CLAUDE_DEFAULT_MODELS and anthropic.efforts to empty strings", () => {
    assert.deepEqual(CLAUDE_DEFAULT_MODELS, {
      specWriter: "sonnet",
      projectDecomposer: "sonnet",
      implementer: "sonnet",
      prReviser: "sonnet",
      conflictResolver: "sonnet",
      reviewJudge: "haiku",
      specDecider: "haiku",
      implementDecider: "haiku",
      reviseDecider: "haiku",
      acceptanceChecker: "haiku",
      revisionSummarizer: "haiku",
      issueDiscoverer: "haiku",
    });
    const config = normalizeConfig({});
    assert.deepEqual(config.anthropic.models, CLAUDE_DEFAULT_MODELS);
    assert.deepEqual(config.anthropic.efforts, {
      specWriter: "",
      projectDecomposer: "",
      implementer: "",
      prReviser: "",
      conflictResolver: "",
      reviewJudge: "",
      specDecider: "",
      implementDecider: "",
      reviseDecider: "",
      acceptanceChecker: "",
      revisionSummarizer: "",
      issueDiscoverer: "",
    });
  });

  it("overrides only configured role models, trims whitespace, and ignores unknown keys", () => {
    const config = normalizeConfig({
      anthropic: {
        models: {
          implementer: "  opus  ",
          acceptanceChecker: "sonnet",
          unknownRole: "custom-model",
        },
      },
    } as unknown as PartialAiLoopConfig);
    assert.deepEqual(config.anthropic.models, {
      ...CLAUDE_DEFAULT_MODELS,
      implementer: "opus",
      acceptanceChecker: "sonnet",
    });
    assert.equal("unknownRole" in config.anthropic.models, false);
  });

  it("falls back to CLAUDE_DEFAULT_MODELS for empty, whitespace, or non-string model entries", () => {
    const config = normalizeConfig({
      anthropic: {
        models: {
          specWriter: "",
          implementer: "   ",
          reviewJudge: 123,
          issueDiscoverer: null,
        },
      },
    } as unknown as PartialAiLoopConfig);
    assert.deepEqual(config.anthropic.models, CLAUDE_DEFAULT_MODELS);
  });

  it("normalizes anthropic.efforts while preserving existing anthropic.oidc behavior", () => {
    const config = normalizeConfig({
      anthropic: {
        oidc: {
          federationRuleId: "fdrl_test",
          organizationId: "org_test",
        },
        efforts: {
          implementer: "  high  ",
          prReviser: "   ",
          reviewJudge: 42,
          extraKey: "low",
        },
      },
    } as unknown as PartialAiLoopConfig);
    assert.equal(config.anthropic.oidc.federationRuleId, "fdrl_test");
    assert.equal(config.anthropic.oidc.organizationId, "org_test");
    assert.equal(config.anthropic.oidc.audience, "https://api.anthropic.com");
    assert.equal(config.anthropic.efforts.implementer, "high");
    assert.equal(config.anthropic.efforts.prReviser, "");
    assert.equal(config.anthropic.efforts.reviewJudge, "");
    assert.equal("extraKey" in config.anthropic.efforts, false);
  });
});

describe("ConfigLogic.buildPromptConfig (#382)", () => {
  it("keeps only aiLabel, language, commands, guardrails, and loop.focusAreas while excluding unused sections", async () => {
    const { createContainer } = await import("../src/di.config.ts");
    const { DI_TYPES } = await import("../src/DITypes.ts");
    const configLogic = createContainer({}).get<
      import("../src/logic/interfaces/IConfigLogic.ts").IConfigLogic
    >(DI_TYPES.ConfigLogic);

    const config = configLogic.normalizeConfig({
      aiLabel: "MyAI",
      language: "English",
      board: { owner: "org", projectNumber: 7 },
      anthropic: {
        oidc: { federationRuleId: "fdrl_secret", organizationId: "org_secret" },
        models: { implementer: "opus" },
      },
      reviewers: ["alice"],
      loop: {
        enabled: true,
        maxOpenAiBacklogIssues: 4,
        focusAreas: ["core", "src"],
      },
    });

    const promptCfg = configLogic.buildPromptConfig(config);
    assert.deepEqual(Object.keys(promptCfg).sort(), [
      "aiLabel",
      "commands",
      "guardrails",
      "language",
      "loop",
    ]);
    assert.equal(promptCfg.aiLabel, "MyAI");
    assert.equal(promptCfg.language, "English");
    assert.deepEqual(promptCfg.commands, config.commands.toPlain());
    assert.deepEqual(
      promptCfg.guardrails,
      guardrailsToPlain(config.guardrails),
    );
    assert.deepEqual(promptCfg.loop, { focusAreas: ["core", "src"] });

    const serialized = JSON.stringify(promptCfg);
    const parsed = JSON.parse(serialized) as Record<string, unknown>;
    for (const excluded of [
      "board",
      "anthropic",
      "branches",
      "pullRequest",
      "reviewers",
      "nodeVersion",
      "packageManager",
      "locale",
    ]) {
      assert.equal(excluded in parsed, false, `${excluded} must be excluded`);
    }
    assert.ok(
      serialized.length <
        JSON.stringify({ ...config, aiLabel: config.aiLabel.getValue() })
          .length,
    );
  });
});

describe("normalizeConfig anthropic.maxBudgetUsd", () => {
  it("既定は全ロール null、数値は全ロール共通、オブジェクトはロール別、不正値・0以下は null", () => {
    assert.equal(normalizeConfig({}).anthropic.maxBudgetUsd.implementer, null);
    const all = normalizeConfig({ anthropic: { maxBudgetUsd: 3.5 } });
    assert.equal(all.anthropic.maxBudgetUsd.implementer, 3.5);
    assert.equal(all.anthropic.maxBudgetUsd.reviewJudge, 3.5);
    const per = normalizeConfig({
      anthropic: {
        maxBudgetUsd: { implementer: "5", prReviser: 0, reviewJudge: -1 },
      },
    });
    assert.equal(per.anthropic.maxBudgetUsd.implementer, 5);
    assert.equal(per.anthropic.maxBudgetUsd.prReviser, null);
    assert.equal(per.anthropic.maxBudgetUsd.reviewJudge, null);
    assert.equal(per.anthropic.maxBudgetUsd.specWriter, null);
    for (const bad of [0, -2, "abc", Number.NaN, Number.POSITIVE_INFINITY]) {
      const c = normalizeConfig({ anthropic: { maxBudgetUsd: bad } });
      assert.equal(c.anthropic.maxBudgetUsd.implementer, null);
    }
  });
});

describe("normalizeConfig loop.discoverOnPush", () => {
  it("省略時は true、false 指定時は false に正規化する", () => {
    assert.equal(normalizeConfig({}).loop.discoverOnPush, true);
    assert.equal(
      normalizeConfig({ loop: { discoverOnPush: false } }).loop.discoverOnPush,
      false,
    );
  });
});

describe("設定ファイル既定パスのフォールバック", () => {
  it("新パス・旧パス・両方無しの探索順が定数どおりである", async () => {
    const c = await import("../core/entities/constants/index.ts");
    assert.equal(c.DEFAULT_CONFIG_PATH, ".github/toheros.json");
    assert.equal(c.LEGACY_CONFIG_PATH, ".github/ai-loop.config.json");
    assert.deepEqual(
      [...c.CONFIG_PATH_CANDIDATES],
      [c.DEFAULT_CONFIG_PATH, c.PREVIOUS_CONFIG_PATH, c.LEGACY_CONFIG_PATH],
    );
  });

  const withCwd = (
    files: Record<string, string>,
    fn: (load: () => string) => void,
  ): void => {
    const dir = mkdtempSync(join(tmpdir(), "toheros-cwd-"));
    const prev = process.cwd();
    try {
      mkdirSync(join(dir, ".github"));
      for (const [name, label] of Object.entries(files))
        writeFileSync(
          join(dir, ".github", name),
          JSON.stringify({ aiLabel: label }),
        );
      process.chdir(dir);
      const configSource = createContainer({}).get<IRouterConfigSource>(
        DI_TYPES.RouterConfigSource,
      );
      fn(() => configSource.loadConfig().aiLabel.getValue());
    } finally {
      process.chdir(prev);
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("新パスがあれば新旧両方あっても新パスを読む", () => {
    withCwd({ "toheros.json": "NEW", "ai-loop.config.json": "OLD" }, (load) =>
      assert.equal(load(), "NEW"),
    );
  });

  it("新パスが無く旧パスのみある場合は旧パスを読む", () => {
    withCwd({ "ai-loop.config.json": "OLD" }, (load) =>
      assert.equal(load(), "OLD"),
    );
  });

  it("両方無い場合は既定値を使う", () => {
    withCwd({}, (load) => assert.equal(load(), "AI"));
  });
});

describe("guardrails.gate3 normalization", () => {
  const g3 = (gate3?: unknown, riskMatrix?: unknown) =>
    normalizeConfig({
      guardrails: { gate3, riskMatrix },
    } as unknown as PartialAiLoopConfig).guardrails.gate3;
  const onlyLowLow = {
    Low: { Low: true, Medium: false, High: false },
    Medium: { Low: false, Medium: false, High: false },
    High: { Low: false, Medium: false, High: false },
  };

  it("gate3 未指定時は既定値（無効 / Low×Low のみ / 12 / 400）になる", () => {
    assert.deepEqual(g3(), {
      enabled: false,
      riskMatrix: onlyLowLow,
      maxChangedFiles: 12,
      maxChangedLines: 400,
      excludeProjectChildPr: false,
    });
  });

  it("excludeProjectChildPr は未指定・非 boolean で false、true 指定で true", () => {
    assert.equal(g3({}).excludeProjectChildPr, false);
    assert.equal(
      g3({ excludeProjectChildPr: "yes" }).excludeProjectChildPr,
      false,
    );
    assert.equal(
      g3({ excludeProjectChildPr: true }).excludeProjectChildPr,
      true,
    );
  });

  it("指定した値で上書きされ、riskMatrix は指定セルのみ上書きされる", () => {
    const g = g3({
      enabled: true,
      riskMatrix: { Low: { Medium: true } },
      maxChangedFiles: 5,
      maxChangedLines: 100,
    });
    assert.equal(g.enabled, true);
    assert.equal(g.maxChangedFiles, 5);
    assert.equal(g.maxChangedLines, 100);
    assert.deepEqual(g.riskMatrix, {
      ...onlyLowLow,
      Low: { Low: true, Medium: true, High: false },
    });
  });

  it("不正値（文字列・負数・非オブジェクト）は既定値へフォールバックする", () => {
    assert.deepEqual(g3("bad"), g3());
    assert.deepEqual(g3([1]), g3());
    const g = g3({
      enabled: "yes",
      riskMatrix: "x",
      maxChangedFiles: "abc",
      maxChangedLines: -1,
    });
    assert.deepEqual(g, g3());
  });

  it("0 は無制限（null）として扱われる", () => {
    const g = g3({ maxChangedFiles: 0, maxChangedLines: 0 });
    assert.equal(g.maxChangedFiles, null);
    assert.equal(g.maxChangedLines, null);
  });

  it("既存の guardrails.riskMatrix の値に影響されない", () => {
    const g = g3(undefined, { Medium: { Low: true }, Low: { High: true } });
    assert.deepEqual(g.riskMatrix, onlyLowLow);
  });
});

describe("guardrails gate1/gate2 riskMatrix (#549)", () => {
  const cfg = (guardrails: unknown) =>
    normalizeConfig({ guardrails } as unknown as PartialAiLoopConfig)
      .guardrails;
  const X = {
    Low: { Low: true, Medium: true, High: true },
    Medium: { Low: true, Medium: true, High: true },
    High: { Low: true, Medium: true, High: true },
  };
  const Y = {
    Low: { Low: true, Medium: false, High: false },
    Medium: { Low: false, Medium: false, High: false },
    High: { Low: false, Medium: false, High: false },
  };

  it("トップレベル riskMatrix は無視され、gate1 / gate2 に継承されず既定値になる", () => {
    const g = cfg({
      riskMatrix: {
        Low: { Low: true, Medium: true, High: false },
        Medium: { Low: false, Medium: false, High: false },
        High: { Low: false, Medium: false, High: false },
      },
    });
    assert.equal("riskMatrix" in g, false);
    assert.deepEqual(g.gate1.riskMatrix, DEFAULT_RISK_MATRIX_DTO.toPlain());
    assert.deepEqual(g.gate2.riskMatrix, DEFAULT_RISK_MATRIX_DTO.toPlain());
  });

  it("{} では gate1 / gate2 がトップレベル既定と等しく、gate3 は Low×Low のみ", () => {
    const g = cfg({});
    assert.deepEqual(g.gate1.riskMatrix, DEFAULT_RISK_MATRIX_DTO.toPlain());
    assert.deepEqual(g.gate2.riskMatrix, DEFAULT_RISK_MATRIX_DTO.toPlain());
    assert.deepEqual(g.gate3.riskMatrix, Y);
  });

  it("トップレベルのみ指定なら gate1 / gate2 に継承されず既定値になる", () => {
    const g = cfg({ riskMatrix: X });
    assert.deepEqual(g.gate1.riskMatrix, DEFAULT_RISK_MATRIX_DTO.toPlain());
    assert.deepEqual(g.gate2.riskMatrix, DEFAULT_RISK_MATRIX_DTO.toPlain());
  });

  it("gate1.riskMatrix の個別指定は gate1 のみに効く", () => {
    const g = cfg({ riskMatrix: X, gate1: { riskMatrix: Y } });
    assert.deepEqual(g.gate1.riskMatrix, Y);
    assert.deepEqual(g.gate2.riskMatrix, DEFAULT_RISK_MATRIX_DTO.toPlain());
  });

  it("gate2.riskMatrix の個別指定は gate2 のみに効く", () => {
    const g = cfg({ riskMatrix: X, gate2: { riskMatrix: Y } });
    assert.deepEqual(g.gate1.riskMatrix, DEFAULT_RISK_MATRIX_DTO.toPlain());
    assert.deepEqual(g.gate2.riskMatrix, Y);
  });

  it("gate3 の既定値は不変（false / 12 / 400）", () => {
    const g = cfg({ riskMatrix: X });
    assert.equal(g.gate3.enabled, false);
    assert.equal(g.gate3.maxChangedFiles, 12);
    assert.equal(g.gate3.maxChangedLines, 400);
    assert.deepEqual(g.gate3.riskMatrix, Y);
  });
});

describe("Decision ロール・トグル設定", () => {
  it("新規ロールの既定モデルと上書きを解釈する", () => {
    const def = normalizeConfig({});
    assert.equal(def.anthropic.models.specDecider, "haiku");
    const over = normalizeConfig({
      anthropic: {
        models: { implementDecider: "sonnet" },
        efforts: { reviseDecider: "low" },
        maxBudgetUsd: { specDecider: 0.5 },
      },
    } as unknown as PartialAiLoopConfig);
    assert.equal(over.anthropic.models.implementDecider, "sonnet");
    assert.equal(over.anthropic.efforts.reviseDecider, "low");
    assert.equal(over.anthropic.maxBudgetUsd.specDecider, 0.5);
  });

  it("guardrails.decision.enabled は既定 true で false を読み取り不正値は既定", () => {
    const g = (decision: unknown) =>
      normalizeConfig({
        guardrails: { decision },
      } as unknown as PartialAiLoopConfig).guardrails.decision.enabled;
    assert.equal(normalizeConfig({}).guardrails.decision.enabled, true);
    assert.equal(g({ enabled: false }), false);
    assert.equal(g({ enabled: "x" }), true);
  });
});

describe("normalizeConfig non-Node runtime setup (commands.setup / packageManager / no nodeVersion)", () => {
  it("commands.setup 未指定時は空文字かつ既存既定値を維持し、nodeVersion を出力しない", () => {
    const def = normalizeConfig({});
    assert.equal("nodeVersion" in def, false);
    assert.equal(def.packageManager, "pnpm@10.11.0");
    assert.equal(def.commands.setup, "");
    assert.equal(def.commands.install, "pnpm install --frozen-lockfile");
  });

  it("commands.setup に文字列を保持し、非文字列（不正値）は既定の空文字にフォールバックする", () => {
    const configured = normalizeConfig({
      commands: { setup: "rustup component add clippy rustfmt" },
    });
    assert.equal(
      configured.commands.setup,
      "rustup component add clippy rustfmt",
    );
    for (const bad of [null, 123, true, ["cmd"], { cmd: "x" }]) {
      const normalized = normalizeConfig({
        commands: { setup: bad as unknown as string },
      });
      assert.equal(normalized.commands.setup, "");
    }
  });

  it("packageManager は空文字・空白指定時は空文字になり、未指定・非文字列は既定値へフォールバックする", () => {
    assert.equal(normalizeConfig({ packageManager: "" }).packageManager, "");
    assert.equal(normalizeConfig({ packageManager: "   " }).packageManager, "");
    assert.equal(
      normalizeConfig({ packageManager: " uv " }).packageManager,
      "uv",
    );
    for (const bad of [undefined, null, 42, false, [], {}]) {
      assert.equal(
        normalizeConfig({ packageManager: bad as unknown as string })
          .packageManager,
        "pnpm@10.11.0",
      );
    }
  });
});

describe("normalizeConfig guardrails.testDirs", () => {
  const dirs = (raw: unknown): string[] =>
    normalizeConfig({
      guardrails: { testDirs: raw },
    } as unknown as PartialAiLoopConfig).guardrails.testDirs as string[];

  it("未指定のとき空配列になる", () => {
    assert.deepEqual(normalizeConfig({}).guardrails.testDirs, []);
  });

  it("指定した値が保持される", () => {
    assert.deepEqual(dirs(["tests", "__tests__"]), ["tests", "__tests__"]);
  });

  it("非配列・不正値のとき空配列になる", () => {
    for (const raw of ["tests", 1, null, {}, true]) {
      assert.deepEqual(dirs(raw), []);
    }
  });

  it("空文字や非文字列の要素は除外される", () => {
    assert.deepEqual(dirs(["tests", "", "  ", 1, null, "spec"]), [
      "tests",
      "spec",
    ]);
  });
});
