// CHANGELOG.md の「呼び出し側の更新」を、呼び出し側テンプレートの差分と突き合わせる。
// git のタグに依存するため、タグのないクローンでは事前に `git fetch --tags` が必要。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { extractChangelogSection } from "../scripts/release/changelog.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TEMPLATE_DIR = "templates/caller-repo";
const WORKFLOW_PATH = /(^|\/)\.github\/workflows\/[^/]+\.yml$/;
const PINNED_REF =
  /^(\s*(?:-\s+)?uses:\s*\S+)@[0-9a-f]{40} # v\d+\.\d+\.\d+$/gm;

/** パスから内容への対応。 */
type Templates = ReadonlyMap<string, string>;

interface TemplateSource {
  hasTag(tag: string): boolean;
  readTag(tag: string): Templates;
  readWorktree(): Templates;
}

/** エンジン参照の SHA と版数の違いを取り除く。 */
function normalize(content: string): string {
  return content.replaceAll("\r\n", "\n").replace(PINNED_REF, "$1");
}

const SHARED_WORKFLOW_PREFIX = `${TEMPLATE_DIR}/shared/.github/workflows/`;

/** `templates/caller-repo/shared/.github/workflows/*` を親用・子用の両パスへ展開して新旧タグ間の比較を透過化する。 */
function expandSharedWorkflows(raw: Templates): Templates {
  const expanded = new Map<string, string>();
  for (const [path, content] of raw) {
    if (path.startsWith(SHARED_WORKFLOW_PREFIX)) {
      const file = path.slice(SHARED_WORKFLOW_PREFIX.length);
      expanded.set(`${TEMPLATE_DIR}/parent/.github/workflows/${file}`, content);
      expanded.set(`${TEMPLATE_DIR}/child/.github/workflows/${file}`, content);
    } else {
      expanded.set(path, content);
    }
  }
  return expanded;
}

/** 追加・削除・改名・内容変更のあったパスを返す。 */
function changedPaths(before: Templates, after: Templates): string[] {
  const normBefore = expandSharedWorkflows(before);
  const normAfter = expandSharedWorkflows(after);
  const paths = new Set([...normBefore.keys(), ...normAfter.keys()]);
  return [...paths].sort().filter((path) => {
    const a = normBefore.get(path);
    const b = normAfter.get(path);
    return a === undefined || b === undefined || normalize(a) !== normalize(b);
  });
}

/** 「不要」なのに差分がある版を列挙する。必要なタグがなければ例外を投げる。 */
function findCallerUpdateViolations(
  markdown: string,
  source: TemplateSource,
): string[] {
  const versions = [...markdown.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map(
    (match) => match[1] as string,
  );
  const missingTag = (tag: string): Error =>
    new Error(
      `比較に必要なタグ ${tag} がありません。\`git fetch --tags\`（shallow クローンは \`git fetch --unshallow --tags\`）を実行してください`,
    );

  const violations: string[] = [];
  for (const [index, version] of versions.entries()) {
    const previous = versions[index + 1];
    const body = extractChangelogSection(markdown, version);
    if (previous === undefined || !/^呼び出し側の更新: 不要$/m.test(body)) {
      continue;
    }

    const previousTag = `v${previous}`;
    const tag = `v${version}`;
    if (!source.hasTag(previousTag)) throw missingTag(previousTag);
    // タグがまだ無いのは、リリース準備中の最新の版だけ
    if (!source.hasTag(tag) && index !== 0) throw missingTag(tag);
    const after = source.hasTag(tag)
      ? source.readTag(tag)
      : source.readWorktree();

    const changed = changedPaths(source.readTag(previousTag), after);
    if (changed.length > 0) {
      violations.push(
        `${version}: 呼び出し側の更新が「不要」ですが、${previousTag} との差分があります: ${changed.join(", ")}`,
      );
    }
  }
  return violations;
}

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
}

function createGitSource(): TemplateSource {
  const tags = new Set(git("tag", "--list", "v*").split("\n"));
  const cache = new Map<string, Templates>();
  return {
    hasTag: (tag) => tags.has(tag),
    readTag(tag) {
      let templates = cache.get(tag);
      if (!templates) {
        const paths = git(
          "ls-tree",
          "-r",
          "--name-only",
          `refs/tags/${tag}`,
          "--",
          TEMPLATE_DIR,
        )
          .split("\n")
          .filter((path) => WORKFLOW_PATH.test(path));
        templates = new Map(
          paths.map((path) => [path, git("show", `refs/tags/${tag}:${path}`)]),
        );
        cache.set(tag, templates);
      }
      return templates;
    },
    readWorktree() {
      const paths = readdirSync(`${ROOT}/${TEMPLATE_DIR}`, {
        recursive: true,
        encoding: "utf8",
      })
        .map((path) => `${TEMPLATE_DIR}/${path.replaceAll("\\", "/")}`)
        .filter((path) => WORKFLOW_PATH.test(path));
      return new Map(
        paths.map((path) => [path, readFileSync(`${ROOT}/${path}`, "utf8")]),
      );
    },
  };
}

const workflow = (sha: string, version: string, types = "labeled"): string =>
  `on:\n  issues:\n    types: [${types}]\njobs:\n  call:\n    uses: o/r/.github/workflows/x.yml@${sha.repeat(40)} # v${version}\n`;

const PATH = `${TEMPLATE_DIR}/child/.github/workflows/a.yml`;
const BEFORE: Templates = new Map([[PATH, workflow("a", "1.0.0")]]);
const SHA_ONLY: Templates = new Map([[PATH, workflow("b", "1.1.0")]]);
const TRIGGER_CHANGED: Templates = new Map([
  [PATH, workflow("b", "1.1.0", "opened")],
]);

const markdownWith = (value: "必要" | "不要"): string =>
  `## [1.1.0] - 2026-01-02\n\n呼び出し側の更新: ${value}\n\n## [1.0.0] - 2026-01-01\n\n呼び出し側の更新: 不要\n`;

function fakeSource(
  tags: Record<string, Templates>,
  worktree: Templates = new Map(),
): TemplateSource {
  return {
    hasTag: (tag) => tag in tags,
    readTag: (tag) => tags[tag] as Templates,
    readWorktree: () => worktree,
  };
}

describe("CHANGELOG.md の呼び出し側の更新", () => {
  it("実際の CHANGELOG.md がテンプレートの差分と矛盾しない", () => {
    const markdown = readFileSync(`${ROOT}/CHANGELOG.md`, "utf8");
    assert.deepEqual(
      findCallerUpdateViolations(markdown, createGitSource()),
      [],
    );
  });

  const check = (value: "必要" | "不要", after: Templates): string[] =>
    findCallerUpdateViolations(
      markdownWith(value),
      fakeSource({ "v1.0.0": BEFORE, "v1.1.0": after }),
    );

  it("差分が uses: の SHA と版数だけなら「不要」を許容する", () => {
    assert.deepEqual(check("不要", SHA_ONLY), []);
  });

  it("差分がなくても「必要」を許容する", () => {
    assert.deepEqual(check("必要", SHA_ONLY), []);
  });

  it("差分があり「必要」なら違反にしない", () => {
    assert.deepEqual(check("必要", TRIGGER_CHANGED), []);
  });

  const changes: [string, Templates][] = [
    ["起動条件の変更", TRIGGER_CHANGED],
    [
      "コメント行の追加",
      new Map([[PATH, `# 注意\n${workflow("b", "1.1.0")}`]]),
    ],
    [
      "ファイルの追加",
      new Map([...SHA_ONLY, [PATH.replace("a.yml", "b.yml"), ""]]),
    ],
    ["ファイルの削除", new Map()],
    [
      "ファイルの改名",
      new Map([[PATH.replace("a.yml", "b.yml"), workflow("b", "1.1.0")]]),
    ],
  ];

  for (const [name, after] of changes) {
    it(`${name}があるのに「不要」なら違反にする`, () => {
      assert.match(check("不要", after).join("\n"), /^1\.1\.0: .*v1\.0\.0/);
    });
  }

  it("タグがまだ無い最新の版は作業ツリーと比較する", () => {
    const source = fakeSource({ "v1.0.0": BEFORE }, TRIGGER_CHANGED);
    assert.equal(
      findCallerUpdateViolations(markdownWith("不要"), source).length,
      1,
    );
  });

  it("前の版のタグが無ければ原因の分かるメッセージで失敗する", () => {
    assert.throws(
      () => findCallerUpdateViolations(markdownWith("不要"), fakeSource({})),
      /タグ v1\.0\.0 がありません。`git fetch --tags`/,
    );
  });

  it("最新でない版のタグが無ければ作業ツリーで代用せず失敗する", () => {
    const markdown = `## [1.2.0] - 2026-01-03\n\n呼び出し側の更新: 必要\n\n${markdownWith("不要")}`;
    assert.throws(
      () =>
        findCallerUpdateViolations(markdown, fakeSource({ "v1.0.0": BEFORE })),
      /タグ v1\.1\.0 がありません/,
    );
  });

  it("shared/.github/workflows/* への移動は parent / child 両セットへ展開して同一内容なら「不要」を許容し、変更時は両方を検出する", () => {
    const beforeSplit: Templates = new Map([
      [
        `${TEMPLATE_DIR}/parent/.github/workflows/a.yml`,
        workflow("a", "1.0.0"),
      ],
      [`${TEMPLATE_DIR}/child/.github/workflows/a.yml`, workflow("a", "1.0.0")],
    ]);
    const afterSharedSame: Templates = new Map([
      [
        `${TEMPLATE_DIR}/shared/.github/workflows/a.yml`,
        workflow("b", "1.1.0"),
      ],
    ]);
    const afterSharedChanged: Templates = new Map([
      [
        `${TEMPLATE_DIR}/shared/.github/workflows/a.yml`,
        workflow("b", "1.1.0", "opened"),
      ],
    ]);
    assert.deepEqual(
      findCallerUpdateViolations(
        markdownWith("不要"),
        fakeSource({ "v1.0.0": beforeSplit, "v1.1.0": afterSharedSame }),
      ),
      [],
    );
    const violations = findCallerUpdateViolations(
      markdownWith("不要"),
      fakeSource({ "v1.0.0": beforeSplit, "v1.1.0": afterSharedChanged }),
    );
    assert.equal(violations.length, 1);
    assert.match(violations[0] ?? "", /child\/\.github\/workflows\/a\.yml/);
    assert.match(violations[0] ?? "", /parent\/\.github\/workflows\/a\.yml/);
  });
});
