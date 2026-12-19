import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  SENSITIVE_ENV_KEYS,
  SENSITIVE_ENV_SUFFIX_PATTERN,
} from "../constants/index.ts";
import { type ILogger, Logger } from "./Logger.ts";

/**
 * AI エージェントや AI が生成したコード（テスト・ビルド等）を実行する子プロセス向けに、
 * GitHub トークン・PAT・OIDC 発行用トークン・デプロイ鍵などの機微な環境変数を取り除いたコピーを返す。
 * `keep` に指定したキーは除去対象から外す（例: API キー方式の `ANTHROPIC_API_KEY`）。
 */
export function sanitizeEnvForUntrusted(
  env: NodeJS.ProcessEnv,
  keep: readonly string[] = [],
): NodeJS.ProcessEnv {
  const keepSet = new Set(keep);
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (keepSet.has(k)) {
      out[k] = v;
      continue;
    }
    if (SENSITIVE_ENV_KEYS.includes(k)) continue;
    if (SENSITIVE_ENV_SUFFIX_PATTERN.test(k)) continue;
    out[k] = v;
  }
  return out;
}

/** `missing`: 存在しない / `file`: 通常ファイル（シンボリックリンクは辿る）/ `other`: ディレクトリ等（対象外）。 */
type FileState =
  | { readonly kind: "missing" }
  | { readonly kind: "other" }
  | { readonly kind: "file"; readonly content: Buffer; readonly mode: number };

const readState = (p: string): FileState => {
  let isLink = false;
  try {
    isLink = lstatSync(p).isSymbolicLink();
  } catch {
    return { kind: "missing" };
  }
  try {
    const st = statSync(p);
    if (!st.isFile()) return { kind: "other" };
    return { kind: "file", content: readFileSync(p), mode: st.mode & 0o777 };
  } catch {
    // 壊れたシンボリックリンク
    return isLink ? { kind: "other" } : { kind: "missing" };
  }
};

const listHookFiles = (hooksDir: string): string[] => {
  try {
    if (!statSync(hooksDir).isDirectory()) return [];
    return readdirSync(hooksDir).map((f) => join(hooksDir, f));
  } catch {
    return [];
  }
};

export interface GitConfigSnapshot {
  /** スナップショット時点の状態へ戻し、変更されていたパスの一覧を返す。 */
  restore(): string[];
}

/**
 * Git の設定ファイル（リポジトリ / グローバル / XDG）と `.git/hooks` の状態を記録する。
 *
 * AI エージェントが `credential.helper` / `core.hooksPath` / `core.fsmonitor` 等の設定や
 * フックを書き換えると、その後に親プロセス（GH_TOKEN を保持）が実行する `git commit` / `git push`
 * で任意コマンドが実行されてしまう。エージェント・品質ゲートの実行前後でこのスナップショットを取り、
 * 終了後に `restore()` で元に戻すことでこの経路を塞ぐ。
 */
export function snapshotGitConfig(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): GitConfigSnapshot {
  const gitDir = join(cwd, ".git");
  const hasGitDir = (() => {
    try {
      return statSync(gitDir).isDirectory();
    } catch {
      return false;
    }
  })();
  const home = env.HOME || homedir();
  const xdg = env.XDG_CONFIG_HOME || join(home, ".config");
  const files = [
    join(home, ".gitconfig"),
    join(xdg, "git", "config"),
    ...(hasGitDir ? [join(gitDir, "config")] : []),
  ];
  const hooksDir = join(gitDir, "hooks");
  const before = new Map<string, FileState>();
  for (const f of files) before.set(f, readState(f));
  const hooksBefore = new Map<string, FileState>();
  if (hasGitDir)
    for (const f of listHookFiles(hooksDir)) hooksBefore.set(f, readState(f));

  const restoreFile = (p: string, prev: FileState): boolean => {
    if (prev.kind === "other") return false;
    const now = readState(p);
    if (prev.kind === "missing") {
      if (now.kind === "missing") return false;
      try {
        unlinkSync(p);
      } catch {
        /* ignore */
      }
      return true;
    }
    if (
      now.kind === "file" &&
      now.mode === prev.mode &&
      now.content.equals(prev.content)
    )
      return false;
    try {
      if (now.kind === "other") unlinkSync(p);
    } catch {
      /* ignore */
    }
    writeFileSync(p, prev.content, { mode: prev.mode });
    chmodSync(p, prev.mode);
    return true;
  };

  return {
    restore(): string[] {
      const changed: string[] = [];
      for (const [p, prev] of before) if (restoreFile(p, prev)) changed.push(p);
      if (hasGitDir) {
        for (const p of listHookFiles(hooksDir))
          if (!hooksBefore.has(p) && restoreFile(p, { kind: "missing" }))
            changed.push(p);
        for (const [p, prev] of hooksBefore)
          if (restoreFile(p, prev)) changed.push(p);
      }
      return changed;
    },
  };
}

/** 変更を元に戻したパスがあれば GitHub Actions の警告として出力する。 */
export function warnRestoredGitPaths(
  label: string,
  paths: string[],
  logger: ILogger = new Logger(),
): void {
  if (paths.length === 0) return;
  logger.warn(
    `[${label}] Restored tampered git config/hooks after untrusted execution: ${paths.join(", ")}`,
  );
}

/**
 * 秘密鍵などの機微なファイルを専用の一時ディレクトリ（0700 / 各ファイル 0600）に書き出して `fn` を実行し、
 * 終了後（例外時も）に必ず削除する。後続の AI 実行（Read ツール等）から鍵ファイルを読まれないようにする。
 */
export function withPrivateTempFiles<K extends string, T>(
  files: Readonly<Partial<Record<K, string>>>,
  fn: (paths: Readonly<Partial<Record<K, string>>>) => T,
  baseDir: string = process.env.RUNNER_TEMP || tmpdir(),
): T {
  const dir = mkdtempSync(join(baseDir, "toheros-secret-"));
  try {
    chmodSync(dir, 0o700);
    const paths: Partial<Record<K, string>> = {};
    for (const key of Object.keys(files) as K[]) {
      const content = files[key];
      if (content === undefined) continue;
      const p = join(dir, key);
      writeFileSync(p, content.endsWith("\n") ? content : `${content}\n`, {
        mode: 0o600,
      });
      paths[key] = p;
    }
    return fn(paths);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
