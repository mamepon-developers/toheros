/** プロンプト埋め込み用 `git diff` の整形（全変更ファイル一覧 ＋ 優先度順のファイル単位パッキング）。 */

type DiffFile = {
  readonly block: string;
  readonly path: string;
  readonly label: string;
  readonly priority: number;
};

const ESCAPES: Readonly<Record<string, string>> = {
  t: "\t",
  n: "\n",
  r: "\r",
  '"': '"',
  "\\": "\\",
};

/** Git が引用符で囲んだパス（非 ASCII は 8 進エスケープ）を復元し、`a/` `b/` 接頭辞を除去する。 */
function decodePath(raw: string): string {
  let path = raw.replace(/\t$/, "");
  if (path.startsWith('"') && path.endsWith('"'))
    path = path
      .slice(1, -1)
      .replace(/(?:\\[0-7]{3})+/g, (octets) =>
        Buffer.from(
          octets
            .split("\\")
            .slice(1)
            .map((o) => Number.parseInt(o, 8)),
        ).toString("utf8"),
      )
      .replace(/\\([tnr"\\])/g, (_, c: string) => ESCAPES[c] ?? c);
  return path;
}

const stripPrefix = (path: string): string => path.replace(/^[ab]\//, "");

/** 0: 実装・設定コード / 1: テストコード / 2: ドキュメント・変更履歴。 */
function priorityOf(path: string): number {
  if (/(^|\/)(tests|__tests__)\/|\.(test|spec)\.[^/]*$/.test(path)) return 1;
  if (/(^|\/)docs\/|\.md$/i.test(path)) return 2;
  return 0;
}

function parseBlock(block: string): DiffFile {
  const hunkAt = block.search(/^(@@|GIT binary patch)/m),
    meta = hunkAt < 0 ? block : block.slice(0, hunkAt),
    field = (name: string): string | undefined => {
      const value = new RegExp(`^${name} (.+)$`, "m").exec(meta)?.[1];
      return value === undefined ? undefined : decodePath(value);
    },
    header = /^diff --git (.+)$/m.exec(block)?.[1] ?? "",
    // バイナリやモード変更のみの差分は `---` / `+++` を持たないためヘッダ行から取り出す。
    headerPath =
      /^a\/(.*) b\/\1$/.exec(header)?.[1] ??
      stripPrefix(decodePath(/ ("?b\/.*)$/.exec(header)?.[1] ?? header)),
    renamedFrom = field("rename from"),
    renamedTo = field("rename to");
  if (renamedFrom !== undefined && renamedTo !== undefined)
    return {
      block,
      path: renamedTo,
      label: `[リネーム] ${renamedFrom} -> ${renamedTo}`,
      priority: priorityOf(renamedTo),
    };
  const status = /^new file mode /m.test(meta)
      ? "追加"
      : /^deleted file mode /m.test(meta)
        ? "削除"
        : "変更",
    path = field("copy to") ?? headerPath;
  return {
    block,
    path,
    label: `[${status}] ${path}`,
    priority: priorityOf(path),
  };
}

/** `budget` 文字に収まる行単位の先頭部分と省略注記を返す。ハンク等の本文が 1 行も入らなければ `null`。 */
function truncateBlock(file: DiffFile, budget: number): string | null {
  const marker = `... [diff truncated for ${file.path}]\n`,
    room = budget - marker.length;
  if (room <= 0) return null;
  const end = file.block.lastIndexOf("\n", room - 1) + 1;
  return end > 0 ? `${file.block.slice(0, end)}${marker}` : null;
}

/**
 * `git diff` の出力を、全変更ファイル一覧に続けて実装・設定コード → テスト → ドキュメントの順
 * （同一優先度内は元の順序）で整形する。`maxChars` はファイル本文部分の上限文字数であり、
 * 一覧は切り詰めの対象にしない。差分が無い場合は空文字を返す。
 */
export function formatPromptDiff(diff: string, maxChars: number): string {
  const files = String(diff ?? "")
    .split(/^(?=diff --git )/m)
    .filter((block) => block.startsWith("diff --git "))
    // 呼び出し元で末尾が trim される場合があるため、改行終端にそろえる。
    .map((block) => parseBlock(block.endsWith("\n") ? block : `${block}\n`));
  if (files.length === 0) return "";
  let body = "",
    remaining = maxChars;
  const omitted: string[] = [];
  for (const file of [...files].sort((a, b) => a.priority - b.priority)) {
    const part =
      file.block.length <= remaining
        ? file.block
        : truncateBlock(file, remaining);
    if (part === null) {
      omitted.push(file.path);
      continue;
    }
    body += part;
    remaining -= part.length;
  }
  const list = files.map((f) => `- ${f.label}`).join("\n"),
    omittedSection = omitted.length
      ? `\n## 本文を省略したファイル\n${omitted.map((p) => `- ${p}`).join("\n")}\n`
      : "";
  return `## 変更ファイル一覧（${files.length} 件）\n${list}\n\n${body}${omittedSection}`;
}
