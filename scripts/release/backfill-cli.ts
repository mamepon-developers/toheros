// 使い方: node --import tsx scripts/release/backfill-cli.ts [--execute] [--tag <tag>]...
// カレントディレクトリの CHANGELOG.md と git タグを参照する。--execute は人間が実行すること。
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { type CommandRunner, runBackfill } from "./backfill.ts";

const run: CommandRunner = (command, args) => {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.error) throw result.error;
  return {
    status: result.status ?? 1,
    stdout: result.stdout,
    stderr: result.stderr,
  };
};

try {
  process.exitCode = runBackfill(process.argv.slice(2), {
    run,
    readChangelog: () => readFileSync("CHANGELOG.md", "utf8"),
    env: process.env,
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  });
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${message}\n`);
  process.exitCode = 1;
}
