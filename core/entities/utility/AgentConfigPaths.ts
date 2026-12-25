import type { AgentConfigDiffCheckDto } from "../dto/AgentConfigGuardDto.ts";
import { FlagVo, TextVo } from "../vo/index.ts";

/** `git status --porcelain -z --ignored -uall` に渡すエージェント設定ファイル用 pathspec 一覧。 */
export const AGENT_CONFIG_STATUS_PATHSPECS: readonly string[] = [
  ":(icase,glob).claude/**",
  ":(icase,glob)**/.claude/**",
  ":(icase,glob).claude",
  ":(icase,glob)**/.claude",
  ":(icase,glob)CLAUDE.md",
  ":(icase,glob)**/CLAUDE.md",
  ":(icase,glob).mcp.json",
  ":(icase,glob)**/.mcp.json",
];

/** Git の C 形式クォート（`"path"` や 8 進エスケープ）を解除する。 */
export function unquoteGitPath(rawPath: string): string {
  const trimmed = String(rawPath ?? "").trim();
  if (!trimmed.startsWith('"') || !trimmed.endsWith('"') || trimmed.length < 2)
    return trimmed;
  const inner = trimmed.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch !== "\\" || i + 1 >= inner.length) {
      bytes.push(...Buffer.from(ch ?? "", "utf8"));
      continue;
    }
    const next = inner[i + 1] ?? "";
    if (/[0-7]/.test(next)) {
      let oct = next;
      let step = 1;
      while (
        step < 3 &&
        i + 1 + step < inner.length &&
        /[0-7]/.test(inner[i + 1 + step] ?? "")
      ) {
        oct += inner[i + 1 + step];
        step += 1;
      }
      bytes.push(Number.parseInt(oct, 8) & 0xff);
      i += step;
      continue;
    }
    const escMap: Readonly<Record<string, number>> = {
      n: 0x0a,
      t: 0x09,
      r: 0x0d,
      b: 0x08,
      f: 0x0c,
      v: 0x0b,
      a: 0x07,
      "\\": 0x5c,
      '"': 0x22,
    };
    const mapped = escMap[next];
    if (mapped !== undefined) bytes.push(mapped);
    else bytes.push(...Buffer.from(next, "utf8"));
    i += 1;
  }
  return Buffer.from(bytes).toString("utf8");
}

function normalizeCleanLowerPath(filePath: string): string {
  const unquoted = unquoteGitPath(filePath);
  const stack: string[] = [];
  for (const seg of unquoted.replace(/\\/g, "/").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") stack.pop();
    else stack.push(seg);
  }
  return stack.join("/").toLowerCase();
}

/**
 * 単一のファイルパスがエージェント設定・指示・MCP 起動定義ファイル
 * （`.claude/**`・`**\/.claude/**`・`CLAUDE.md`・`**\/CLAUDE.md`・`.mcp.json`・`**\/.mcp.json`、および `.claude` シンボリックリンク／ディレクトリ）に一致するか判定する。
 */
export function isAgentConfigFilePath(filePath: string): boolean {
  const clean = normalizeCleanLowerPath(filePath);
  if (!clean) return false;
  if (clean === "claude.md" || clean.endsWith("/claude.md")) return true;
  if (clean === ".mcp.json" || clean.endsWith("/.mcp.json")) return true;
  if (
    clean === ".claude" ||
    clean.startsWith(".claude/") ||
    clean.endsWith("/.claude") ||
    clean.includes("/.claude/")
  ) {
    return true;
  }
  return false;
}

/** パス一覧からエージェント設定ファイルに該当するものを重複なし（元の表記を維持）で返す。 */
export function filterAgentConfigFilePaths(
  filePaths: readonly string[],
): readonly string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of filePaths) {
    const cleaned = unquoteGitPath(raw).trim().replace(/\/+$/, "");
    if (!cleaned || !isAgentConfigFilePath(cleaned)) continue;
    const key = normalizeCleanLowerPath(cleaned);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function splitNumstatRenamePaths(rawPath: string): readonly string[] {
  const unquoted = unquoteGitPath(rawPath);
  const braced = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(unquoted);
  if (braced) {
    const from = `${braced[1]}${braced[2]}${braced[4]}`
      .replace(/\/{2,}/g, "/")
      .replace(/^\//, "");
    const to = `${braced[1]}${braced[3]}${braced[4]}`
      .replace(/\/{2,}/g, "/")
      .replace(/^\//, "");
    return [from, to].filter(Boolean);
  }
  const idx = unquoted.indexOf(" => ");
  if (idx !== -1) {
    return [
      unquoteGitPath(unquoted.slice(0, idx)),
      unquoteGitPath(unquoted.slice(idx + 4)),
    ].filter(Boolean);
  }
  return unquoted ? [unquoted] : [];
}

/** unified diff / patch テキストから変更前後の全パス（追加・変更・削除・リネーム・コピー）を抽出する。 */
export function extractAgentGuardDiffPaths(rawDiff: string): readonly string[] {
  const paths = new Set<string>();
  const addStripPrefix = (raw: string, prefix: "a/" | "b/"): void => {
    const u = unquoteGitPath(raw);
    if (!u || u === "/dev/null") return;
    paths.add(u.startsWith(prefix) ? u.slice(2) : u);
  };
  for (const block of String(rawDiff ?? "")
    .split(/^diff --git /m)
    .slice(1)) {
    const rows = block.split("\n");
    const header = rows[0] ?? "";
    const pair = /^("?a\/.+?"?) ("?b\/.+?"?)$/.exec(header);
    if (pair) {
      addStripPrefix(pair[1] ?? "", "a/");
      addStripPrefix(pair[2] ?? "", "b/");
    }
    for (const row of rows.slice(1)) {
      if (row.startsWith("@@")) break;
      const mv = /^(?:rename|copy) (?:from|to) (.+)$/.exec(row);
      if (mv?.[1]) {
        const p = unquoteGitPath(mv[1]);
        if (p) paths.add(p);
      } else if (row.startsWith("--- ")) {
        addStripPrefix(row.slice(4), "a/");
      } else if (row.startsWith("+++ ")) {
        addStripPrefix(row.slice(4), "b/");
      }
    }
  }
  return [...paths];
}

/** `git diff --numstat` 出力から変更パス（rename の移動元・移動先双方を含む）を抽出する。 */
export function extractAgentGuardNumstatPaths(
  numstatOutput: string,
): readonly string[] {
  const out = new Set<string>();
  for (const line of String(numstatOutput ?? "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const rawPath = trimmed.split("\t").slice(2).join("\t");
    for (const p of splitNumstatRenamePaths(rawPath)) out.add(p);
  }
  return [...out];
}

export function evaluateAgentConfigPaths(
  candidatePaths: readonly string[],
): AgentConfigDiffCheckDto {
  const matched = filterAgentConfigFilePaths(candidatePaths);
  return {
    safe: new FlagVo(matched.length === 0),
    matchedPaths: matched.map((p) => new TextVo(p)),
    inspectionFailed: new FlagVo(false),
    failureDetail: null,
  };
}

export function buildAgentConfigInspectionFailure(
  detail: string,
): AgentConfigDiffCheckDto {
  const trimmed =
    String(detail ?? "").trim() || "Workspace diff inspection failed.";
  return {
    safe: new FlagVo(false),
    matchedPaths: [],
    inspectionFailed: new FlagVo(true),
    failureDetail: new TextVo(trimmed),
  };
}
