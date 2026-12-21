// 既存タグの GitHub Release を CHANGELOG.md の節から遡及作成する。
// 既定は dry-run で、`--execute` を指定した場合のみ外部へ公開する。
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractChangelogSection, parseTag } from "./changelog.ts";

export interface CommandResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Shell を介さず、引数配列のまま外部コマンドを実行する関数。 */
export type CommandRunner = (
  command: string,
  args: readonly string[],
) => CommandResult;

export interface BackfillDeps {
  readonly run: CommandRunner;
  readonly readChangelog: () => string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

interface BackfillOptions {
  readonly execute: boolean;
  /** 空なら全タグが対象 */
  readonly tags: readonly string[];
}

const USAGE = "使い方: backfill-cli.ts [--execute] [--tag <tag>]...";

function parseArgs(args: readonly string[]): BackfillOptions {
  let execute = false;
  const tags: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--execute") {
      execute = true;
    } else if (args[i] === "--tag") {
      const tag = args[++i];
      if (tag === undefined) throw new Error(USAGE);
      tags.push(tag);
    } else {
      throw new Error(`不明な引数です: "${args[i]}"\n${USAGE}`);
    }
  }
  return { execute, tags };
}

/** ローカルの `v*` タグを版数の昇順で返す。 */
function listTags(run: CommandRunner): string[] {
  const result = run("git", ["tag", "--list", "v*", "--sort=v:refname"]);
  if (result.status !== 0) {
    throw new Error(`タグの列挙に失敗しました: ${result.stderr.trim()}`);
  }
  return result.stdout.split("\n").filter((line) => line !== "");
}

const createArgs = (tag: string, notesFile: string): string[] => [
  "release",
  "create",
  tag,
  "--title",
  tag,
  "--notes-file",
  notesFile,
  "--verify-tag",
];

function createRelease(run: CommandRunner, tag: string, notes: string): void {
  const dir = mkdtempSync(join(tmpdir(), "release-notes-"));
  try {
    const notesFile = join(dir, "notes.md");
    writeFileSync(notesFile, `${notes}\n`);
    const result = run("gh", createArgs(tag, notesFile));
    if (result.status !== 0) {
      throw new Error(
        `gh release create に失敗しました: ${result.stderr.trim()}`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 終了コードを返す。1 件でも失敗したタグがあれば 1。 */
export function runBackfill(
  args: readonly string[],
  deps: BackfillDeps,
): number {
  const { execute, tags: requested } = parseArgs(args);
  if (execute && !deps.env.GH_TOKEN) {
    throw new Error("--execute には環境変数 GH_TOKEN の設定が必要です");
  }

  const changelog = deps.readChangelog();
  const allTags = listTags(deps.run);
  const targets =
    requested.length === 0
      ? allTags
      : allTags.filter((tag) => requested.includes(tag));
  const failures = requested
    .filter((tag) => !allTags.includes(tag))
    .map((tag) => `${tag}: ローカルにタグがありません`);

  if (!execute) {
    deps.out(
      "dry-run です。Release は作成しません（作成するには --execute を指定してください。既存 Release の有無は実行時に確認します）。\n",
    );
  }

  for (const tag of targets) {
    try {
      // parseTag で形式を検証し、`-` 始まりの値が gh のオプションとして解釈されるのを防ぐ
      const notes = extractChangelogSection(changelog, parseTag(tag).version);
      if (!execute) {
        const command = ["gh", ...createArgs(tag, "<tmp>")].join(" ");
        deps.out(`\n=== ${tag} ===\n$ ${command}\n\n${notes}\n`);
      } else if (deps.run("gh", ["release", "view", tag]).status === 0) {
        deps.out(`skip: ${tag}（Release が既に存在します）\n`);
      } else {
        createRelease(deps.run, tag, notes);
        deps.out(`作成: ${tag}\n`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failures.push(`${tag}: ${message}`);
    }
  }

  if (failures.length === 0) return 0;
  deps.err(
    `\n失敗したタグ (${failures.length} 件):\n${failures.map((f) => `- ${f}`).join("\n")}\n`,
  );
  return 1;
}
