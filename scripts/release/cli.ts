// 使い方: node --import tsx scripts/release/cli.ts <check|notes> <tag>
// カレントディレクトリの CHANGELOG.md と package.json を参照する。
import { readFileSync } from "node:fs";
import {
  assertTagMatchesPackageVersion,
  extractChangelogSection,
  parseTag,
} from "./changelog.ts";

const USAGE = "使い方: cli.ts <check|notes> <tag>";

const readChangelog = (): string => readFileSync("CHANGELOG.md", "utf8");

const readPackageVersion = (): string => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  if (typeof version !== "string") {
    throw new Error("package.json に version がありません");
  }
  return version;
};

function run(args: readonly string[]): void {
  const [command, tag] = args;
  if ((command !== "check" && command !== "notes") || !tag) {
    throw new Error(USAGE);
  }
  if (command === "check") {
    const { version } = assertTagMatchesPackageVersion(
      tag,
      readPackageVersion(),
    );
    extractChangelogSection(readChangelog(), version);
    process.stdout.write(`OK: ${tag}\n`);
    return;
  }
  const { version } = parseTag(tag);
  process.stdout.write(
    `${extractChangelogSection(readChangelog(), version)}\n`,
  );
}

try {
  run(process.argv.slice(2));
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${message}\n`);
  // process.exit は標準出力を途中で打ち切るおそれがあるため使わない
  process.exitCode = 1;
}
