// リリース時のタグ・版数整合チェックと CHANGELOG 抽出の純粋関数群（外部 I/O を持たない）。

export interface ParsedTag {
  /** `v` 接頭辞を除いた版数（例: `1.2.3`, `1.2.3-rc.1`） */
  readonly version: string;
}

const NUMERIC = "(?:0|[1-9]\\d*)";
const PRERELEASE_ID = `(?:${NUMERIC}|\\d*[A-Za-z-][0-9A-Za-z-]*)`;
const TAG_PATTERN = new RegExp(
  `^v(${NUMERIC}\\.${NUMERIC}\\.${NUMERIC}` +
    `(?:-${PRERELEASE_ID}(?:\\.${PRERELEASE_ID})*)?` +
    `(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?)$`,
);

const FENCE_PATTERN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const LINK_REFERENCE_PATTERN = /^ {0,3}\[[^\]]+\]:\s*\S+/;

export function parseTag(tag: string): ParsedTag {
  const version = TAG_PATTERN.exec(tag)?.[1];
  if (version === undefined) {
    throw new Error(
      `不正なタグ形式です: "${tag}"（vX.Y.Z または vX.Y.Z-<プレリリース> を指定してください）`,
    );
  }
  return { version };
}

export function assertTagMatchesPackageVersion(
  tag: string,
  pkgVersion: string,
): ParsedTag {
  const parsed = parseTag(tag);
  if (parsed.version !== pkgVersion) {
    throw new Error(
      `タグと package.json の版数が一致しません: 期待値 "${parsed.version}"（タグ ${tag}）、実際値 "${pkgVersion}"（package.json）`,
    );
  }
  return parsed;
}

/** コードフェンス内の行を除き、`## ` 見出し行の位置を返す。 */
function findSectionHeadings(lines: readonly string[]): number[] {
  const headings: number[] = [];
  let openFence: string | undefined;
  lines.forEach((line, index) => {
    const [, fence, rest = ""] = FENCE_PATTERN.exec(line) ?? [];
    if (openFence !== undefined) {
      // 開始時と同じ記号で同じ長さ以上、かつ後続文字なしの行で閉じる
      if (fence?.startsWith(openFence) && rest.trim() === "") {
        openFence = undefined;
      }
    } else if (fence !== undefined) {
      openFence = fence;
    } else if (line.startsWith("## ")) {
      headings.push(index);
    }
  });
  return headings;
}

/**
 * `## [X.Y.Z] - YYYY-MM-DD` 形式の節本文を返す（見出し行は含めない）。
 * 末尾のリンク参照定義行と前後の空行は取り除く。
 */
export function extractChangelogSection(
  markdown: string,
  version: string,
): string {
  const lines = markdown.split(/\r?\n/);
  const headings = findSectionHeadings(lines);
  const marker = `## [${version}]`;
  const position = headings.findIndex((index) => {
    const line = lines[index] ?? "";
    return line === marker || line.startsWith(`${marker} `);
  });
  const start = headings[position];
  if (start === undefined) {
    throw new Error(
      `CHANGELOG に版数 ${version} の節（${marker}）がありません`,
    );
  }

  const body = lines.slice(start + 1, headings[position + 1] ?? lines.length);
  while (body.length > 0) {
    const last = body[body.length - 1] ?? "";
    if (last.trim() !== "" && !LINK_REFERENCE_PATTERN.test(last)) break;
    body.pop();
  }
  while (body.length > 0 && body[0]?.trim() === "") {
    body.shift();
  }
  return body.join("\n");
}
