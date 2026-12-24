import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { LINKED_ISSUE_REFERENCE_PATTERN } from "../core/entities/constants/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import { IssueNumber } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IReleasePromotionLogic } from "../src/logic/interfaces/IReleasePromotionLogic.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import {
  ensureLinkedIssueReference,
  extractLinkedIssueNumber,
} from "./helpers/di-policy-adapters.ts";

describe("extractLinkedIssueNumber (linked issue reference boundaries)", () => {
  it("recognizes all nine GitHub closing keywords case-insensitively", () => {
    const cases: readonly [string, number][] = [
      ["close #1", 1],
      ["Closes #2", 2],
      ["closed #3", 3],
      ["FIX #4", 4],
      ["fixes #5", 5],
      ["Fixed #6", 6],
      ["resolve #7", 7],
      ["Resolves #8", 8],
      ["RESOLVED #9", 9],
    ];
    for (const [text, expected] of cases)
      assert.equal(extractLinkedIssueNumber(text), expected, text);
  });

  it("keeps backward compatibility with Refs / Issue", () => {
    assert.equal(extractLinkedIssueNumber("Refs #10"), 10);
    assert.equal(extractLinkedIssueNumber("Issue #11"), 11);
    assert.equal(extractLinkedIssueNumber("- Refs #7 タイトル"), 7);
    assert.equal(
      extractLinkedIssueNumber("## Issue\n- Closes #25 親 Project"),
      25,
    );
  });

  it("accepts a colon right after the keyword", () => {
    assert.equal(extractLinkedIssueNumber("Closes: #12"), 12);
  });

  it("requires word boundaries around the keyword", () => {
    assert.equal(extractLinkedIssueNumber("Enclosed #13"), null);
    assert.equal(extractLinkedIssueNumber("prefixes #14"), null);
  });

  it("requires whitespace between the keyword and #", () => {
    assert.equal(extractLinkedIssueNumber("Closes#15"), null);
  });

  it("rejects numbers followed by word characters", () => {
    assert.equal(extractLinkedIssueNumber("Closes #16abc"), null);
  });

  it("rejects issue number 0 and numbers beyond the safe integer range", () => {
    assert.equal(extractLinkedIssueNumber("Closes #0"), null);
    assert.equal(
      extractLinkedIssueNumber("Closes #99999999999999999999"),
      null,
    );
  });

  it("falls back to the next valid reference when the first is invalid", () => {
    assert.equal(extractLinkedIssueNumber("Closes #0\nFixes #17"), 17);
  });

  it("returns the first valid reference when several exist", () => {
    assert.equal(extractLinkedIssueNumber("Fixed #18\nRefs #19"), 18);
  });

  it("returns null for null / undefined / empty input", () => {
    assert.equal(extractLinkedIssueNumber(null), null);
    assert.equal(extractLinkedIssueNumber(undefined), null);
    assert.equal(extractLinkedIssueNumber(""), null);
  });

  it("does not carry lastIndex state across repeated calls", () => {
    for (let i = 0; i < 3; i++)
      assert.equal(extractLinkedIssueNumber("Closes #20"), 20);
    assert.equal(LINKED_ISSUE_REFERENCE_PATTERN.lastIndex, 0);
  });
});

describe("ensureLinkedIssueReference stays aligned with extractLinkedIssueNumber", () => {
  it("prepends the target reference when another closing keyword comes first", () => {
    const out = ensureLinkedIssueReference("Close #5\nRefs #72", 72, "Refs");
    assert.equal(out, "- Refs #72\n\nClose #5\nRefs #72");
    assert.equal(extractLinkedIssueNumber(out), 72);
  });

  it("recognizes newly supported keywords and bullet format and returns the body unchanged", () => {
    assert.equal(
      ensureLinkedIssueReference("Resolved #72", 72, "Refs"),
      "Resolved #72",
    );
    assert.equal(
      ensureLinkedIssueReference("Closes: #72", 72, "Refs"),
      "Closes: #72",
    );
    assert.equal(
      ensureLinkedIssueReference("## Issue\n- Refs #72 タイトル", 72, "Refs"),
      "## Issue\n- Refs #72 タイトル",
    );
  });
});

describe("issueKeyPrefix（外部チケットキー）", () => {
  const logic = (): IReleasePromotionLogic =>
    createContainer({}).get<IReleasePromotionLogic>(
      DI_TYPES.ReleasePromotionLogic,
    );
  const presenter = (): IPullRequestPresenter =>
    createContainer({}).get<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    );

  it("ConfigLogic が issueKeyPrefix を正規化する", () => {
    const c = createContainer({}).get<IConfigLogic>(DI_TYPES.ConfigLogic);
    const f = (v?: unknown) =>
      c
        .normalizeConfig(v === undefined ? {} : { issueKeyPrefix: v })
        .issueKeyPrefix.getValue();
    assert.equal(f(), "");
    assert.equal(f("PROJ"), "PROJ");
    assert.equal(f(" PROJ- "), "PROJ");
    assert.equal(f("proj_1-"), "proj_1");
    for (const bad of ["1PROJ", "PR OJ", "#", "PROJ!", 5, null])
      assert.equal(f(bad), "", String(bad));
    assert.deepEqual(
      Object.keys(
        JSON.parse(c.buildPromptRepoConfigJson(c.normalizeConfig({}))),
      ).sort(),
      ["aiLabel", "commands", "guardrails", "language"],
    );
  });

  it("extractLinkedIssueNumber は prefix 指定時に PROJ-n のみ抽出する", () => {
    const l = logic();
    assert.equal(
      l.extractLinkedIssueNumber("Refs PROJ-123", "PROJ")?.getValue(),
      123,
    );
    assert.equal(
      l
        .extractLinkedIssueNumber("- Refs PROJ-123 タイトル", "PROJ")
        ?.getValue(),
      123,
    );
    assert.equal(
      l.extractLinkedIssueNumber("closes: proj-45", "PROJ")?.getValue(),
      45,
    );
    assert.equal(l.extractLinkedIssueNumber("Refs #45", "PROJ"), null);
    assert.equal(l.extractLinkedIssueNumber("Refs PROJ-0", "PROJ"), null);
    assert.equal(
      l
        .extractLinkedIssueNumber("Refs PROJ-0\nFixes PROJ-7", "PROJ")
        ?.getValue(),
      7,
    );
    assert.equal(l.extractLinkedIssueNumber("Refs #9", "")?.getValue(), 9);
    assert.equal(l.extractLinkedIssueNumber("Refs #9")?.getValue(), 9);
  });

  it("ensureLinkedIssueReference は prefix 指定時に PROJ-n を先頭へ保証する", () => {
    const p = presenter(),
      n = new IssueNumber(123);
    assert.equal(
      p.ensureLinkedIssueReference("body", n),
      "- Refs #123\n\nbody",
    );
    assert.equal(
      p.ensureLinkedIssueReference("body", n, "Refs", "", "タイトル"),
      "- Refs #123 タイトル\n\nbody",
    );
    assert.equal(
      p.ensureLinkedIssueReference("body", n, "Closes", "PROJ"),
      "- Closes PROJ-123\n\nbody",
    );
    assert.equal(
      p.ensureLinkedIssueReference("body", n, "Closes", "PROJ", "外部課題"),
      "- Closes PROJ-123 外部課題\n\nbody",
    );
    assert.equal(
      p.ensureLinkedIssueReference("Refs PROJ-123\nx", n, "Refs", "PROJ"),
      "Refs PROJ-123\nx",
    );
    assert.equal(
      p.ensureLinkedIssueReference(
        "- Refs PROJ-123 外部課題\nx",
        n,
        "Refs",
        "PROJ",
      ),
      "- Refs PROJ-123 外部課題\nx",
    );
    assert.equal(
      p.ensureLinkedIssueReference("Refs #123", n, "Refs", "PROJ"),
      "- Refs PROJ-123\n\nRefs #123",
    );
  });

  it("IssueKeyVo ブリッジ: prefix 未指定・空文字・空白のみは #N 扱いで従来と一致する", () => {
    const l = logic();
    for (const p of [undefined, "", "   "])
      assert.equal(l.extractLinkedIssueNumber("Refs #31", p)?.getValue(), 31);
    assert.equal(
      presenter().ensureLinkedIssueReference(
        "body",
        new IssueNumber(31),
        "Refs",
        "  ",
      ),
      "- Refs #31\n\nbody",
    );
  });

  it("IssueKeyVo ブリッジ: Cross-Repo 参照 owner/repo#N は同一リポジトリのリンクとして誤抽出しない", () => {
    const l = logic();
    assert.equal(l.extractLinkedIssueNumber("Refs owner/repo#8"), null);
    assert.equal(l.extractLinkedIssueNumber("Refs owner/repo#8", "PROJ"), null);
    assert.equal(
      l.extractLinkedIssueNumber("Refs owner/repo#8\nFixes #9")?.getValue(),
      9,
    );
  });

  it("loadDeployAndDiscoverContext は即時クローズ統一後コミットメッセージからの Issue 再取得を行わず releaseTargets を空にする", async () => {
    const dir = mkdtempSync(join(tmpdir(), "toheros-prefix-"));
    const run = async (prefix: string, message: string) => {
      const eventPath = join(dir, "event.json"),
        configPath = join(dir, "config.json");
      writeFileSync(eventPath, JSON.stringify({ head_commit: { message } }));
      writeFileSync(configPath, JSON.stringify({ issueKeyPrefix: prefix }));
      const fetched: string[] = [];
      const container = createContainer({
        GITHUB_REPOSITORY: "mamepon-developers/toheros",
        GITHUB_EVENT_PATH: eventPath,
        STAGE_CONFIG_PATH: configPath,
      });
      container
        .rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient)
        .toConstantValue({
          async rest<T>(path: string): Promise<T> {
            const m = path.match(/\/issues\/(\d+)(?:\?|$)/);
            if (m) {
              fetched.push(m[1]);
              return {
                number: Number(m[1]),
                state: "open",
                title: "t",
                body: "",
                labels: [],
              } as T;
            }
            return [] as T;
          },
          async graphql<T>(): Promise<T> {
            return {} as T;
          },
        });
      const ctx = await container
        .get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
        .loadDeployAndDiscoverContext();
      assert.deepEqual(ctx.releaseTargets, []);
      return fetched;
    };
    try {
      assert.deepEqual(await run("PROJ", "feat: task (#45)"), []);
      assert.deepEqual(await run("PROJ", "feat: PROJ-12 task (#45)"), []);
      assert.deepEqual(await run("", "feat: task (#45)"), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
