import { inject, injectable } from "inversify";
import {
  DEFAULT_FILE_BUNDLE_MAX_BYTES_PER_FILE,
  DEFAULT_FILE_BUNDLE_MAX_FILES,
  DEFAULT_FILE_BUNDLE_MAX_TOTAL_BYTES,
  LOCKFILES,
} from "../../../core/entities/constants/index.ts";
import type {
  FileBundleEntryDto,
  FileBundleLimitsDto,
  FileBundleResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  FlagVo,
  PositiveIntVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../interfaces/IDiffGuardrailLogic.ts";
import type {
  BuildFileBundleInput,
  IFileBundleLogic,
} from "../interfaces/IFileBundleLogic.ts";

const UTF8_ENCODER = new TextEncoder();
const utf8Bytes = (s: string): number => UTF8_ENCODER.encode(s).byteLength;

const LOCKFILE_SET = new Set<string>(LOCKFILES.map((l) => l.toLowerCase()));

const BINARY_EXTENSIONS = new Set<string>([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "ico",
  "avif",
  "pdf",
  "zip",
  "tar",
  "gz",
  "tgz",
  "bz2",
  "xz",
  "7z",
  "rar",
  "wasm",
  "woff",
  "woff2",
  "ttf",
  "otf",
  "eot",
  "mp3",
  "mp4",
  "wav",
  "ogg",
  "webm",
  "mov",
  "avi",
  "exe",
  "dll",
  "so",
  "dylib",
  "bin",
  "class",
  "jar",
  "pyc",
  "sqlite",
  "db",
]);

const TS_JS_EXTENSIONS = new Set<string>([
  "ts",
  "tsx",
  "mts",
  "cts",
  "js",
  "jsx",
  "mjs",
  "cjs",
]);

const TRUNCATION_MARKER = "\n// ... (truncated)";

const BUNDLE_HEADER =
  "## 事前抽出された変更候補ファイルの型定義・シグネチャ抜粋（Prepare 自動添付）\n" +
  "※ 以下は Issue 仕様書内のパスから自動抽出した型定義・シグネチャ抜粋です（`protectedGlobs` 該当パスは除外済み）。編集対象の全体構造・依存型の把握に活用し、実装本文の前後行が必要な箇所のみ `Read` で確認してください。\n";

const DEFAULT_MAX_FILES_VO = new PositiveIntVo(DEFAULT_FILE_BUNDLE_MAX_FILES);
const DEFAULT_MAX_BYTES_PER_FILE_VO = new PositiveIntVo(
  DEFAULT_FILE_BUNDLE_MAX_BYTES_PER_FILE,
);
const DEFAULT_MAX_TOTAL_BYTES_VO = new PositiveIntVo(
  DEFAULT_FILE_BUNDLE_MAX_TOTAL_BYTES,
);

/** マルチバイト文字を壊さずに `maxBytes`（UTF-8）以内へ切り詰める。 */
function sliceUtf8ByBytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (utf8Bytes(text) <= maxBytes) return text;
  let used = 0;
  let end = 0;
  for (const ch of text) {
    const b = utf8Bytes(ch);
    if (used + b > maxBytes) break;
    used += b;
    end += ch.length;
  }
  return text.slice(0, end);
}

/** `maxBytes` を超える場合に省略マーカー付きで `maxBytes` 以内に収める。 */
function truncateUtf8WithMarker(
  text: string,
  maxBytes: number,
): { readonly text: string; readonly truncated: boolean } {
  if (maxBytes <= 0) return { text: "", truncated: text.length > 0 };
  if (utf8Bytes(text) <= maxBytes) return { text, truncated: false };
  const markerBytes = utf8Bytes(TRUNCATION_MARKER);
  if (maxBytes <= markerBytes) {
    return { text: sliceUtf8ByBytes(text, maxBytes), truncated: true };
  }
  const head = sliceUtf8ByBytes(text, maxBytes - markerBytes).replace(
    /\n[^\n]*$/,
    (m, offset) => (offset > 0 ? "" : m),
  );
  return { text: `${head}${TRUNCATION_MARKER}`, truncated: true };
}

function getExtension(filePath: string): string {
  const slashIdx = filePath.lastIndexOf("/");
  const base = slashIdx >= 0 ? filePath.slice(slashIdx + 1) : filePath;
  const dotIdx = base.lastIndexOf(".");
  return dotIdx > 0 ? base.slice(dotIdx + 1).toLowerCase() : "";
}

function codeFenceLang(filePath: string): string {
  const ext = getExtension(filePath);
  if (ext === "mts" || ext === "cts") return "ts";
  if (ext === "mjs" || ext === "cjs") return "js";
  return ext;
}

/** 文字列・コメントを除いた行内の `{` と `}` の増減を概算する。 */
function countBracesInLine(line: string): {
  readonly open: number;
  readonly close: number;
} {
  let open = 0;
  let close = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inBlockComment = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? "";
    const next = line[i + 1];
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (!inSingle && !inDouble && !inBacktick) {
      if (ch === "/" && next === "/") break;
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        i += 1;
        continue;
      }
    }
    if (ch === "\\" && (inSingle || inDouble || inBacktick)) {
      i += 1;
      continue;
    }
    if (!inDouble && !inBacktick && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inBacktick && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === "`") {
      inBacktick = !inBacktick;
      continue;
    }
    if (inSingle || inDouble || inBacktick) continue;
    if (ch === "{") open += 1;
    else if (ch === "}") close += 1;
  }
  return { open, close };
}

/**
 * TypeScript / JavaScript ソースから import・interface・type・enum・class 構造・constructor/メソッド/関数のシグネチャのみを抜粋し、
 * 関数・メソッドの実装本体を省略する。
 */
function extractTsJsSignatures(source: string): {
  readonly excerpt: string;
  readonly omitted: boolean;
} {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let omitted = false;
  let depth = 0;
  let inBlockComment = false;
  let inMultilineImportOrExport = false;
  let keepFullBlockUntilDepth: number | null = null;
  let skipBodyUntilDepth: number | null = null;
  let inSignatureHeader = false;
  const classDepths: number[] = [];

  for (const line of lines) {
    const trimmed = line.trim();

    if (inBlockComment) {
      if (trimmed.includes("*/")) inBlockComment = false;
      if (skipBodyUntilDepth !== null) {
        omitted = true;
      }
      continue;
    }
    if (trimmed.startsWith("/*") && !trimmed.includes("*/")) {
      inBlockComment = true;
      if (skipBodyUntilDepth !== null) omitted = true;
      continue;
    }

    const { open, close } = countBracesInLine(line);
    const nextDepth = Math.max(0, depth + open - close);

    // 1. メソッド・関数の実装本体スキップ中
    if (skipBodyUntilDepth !== null) {
      if (nextDepth <= skipBodyUntilDepth) {
        const indent = " ".repeat(skipBodyUntilDepth * 2);
        out.push(`${indent}}`);
        skipBodyUntilDepth = null;
        while (
          classDepths.length > 0 &&
          nextDepth < (classDepths[classDepths.length - 1] ?? 0)
        ) {
          classDepths.pop();
          out.push(`${" ".repeat(Math.max(0, nextDepth) * 2)}}`);
        }
      } else {
        omitted = true;
      }
      depth = nextDepth;
      continue;
    }

    // 2. interface / type / enum ブロック全体の保持中
    if (keepFullBlockUntilDepth !== null) {
      out.push(line);
      if (nextDepth <= keepFullBlockUntilDepth && close > 0) {
        keepFullBlockUntilDepth = null;
      }
      depth = nextDepth;
      continue;
    }

    // 3. 複数行の import / re-export 文の保持中
    if (inMultilineImportOrExport) {
      out.push(line);
      if (
        trimmed.endsWith(";") ||
        /\bfrom\s+["'][^"']+["']\s*;?$/.test(trimmed)
      ) {
        inMultilineImportOrExport = false;
      }
      depth = nextDepth;
      continue;
    }

    // 4. 複数行にわたる constructor / メソッド / 関数の引数・戻り値シグネチャ読み取り中
    if (inSignatureHeader) {
      if (open > 0) {
        inSignatureHeader = false;
        if (nextDepth > depth) {
          const headBeforeBrace = line.replace(/\{[\s\S]*$/, "{ /* ... */");
          out.push(headBeforeBrace);
          skipBodyUntilDepth = depth;
          omitted = true;
        } else {
          out.push(line);
        }
      } else if (trimmed.endsWith(";")) {
        inSignatureHeader = false;
        out.push(line);
      } else {
        out.push(line);
      }
      depth = nextDepth;
      continue;
    }

    if (
      trimmed === "" ||
      trimmed.startsWith("//") ||
      trimmed.startsWith("/*")
    ) {
      depth = nextDepth;
      continue;
    }

    const inClassBody =
      classDepths.length > 0 && depth === classDepths[classDepths.length - 1];

    // トップレベル: import / export ... from
    if (
      depth === 0 &&
      (/^import\b/.test(trimmed) ||
        (/^export\s+(?:type\s+)?(?:\*|\{)/.test(trimmed) &&
          !trimmed.includes("function ") &&
          !trimmed.includes("class ")))
    ) {
      out.push(line);
      if (
        !trimmed.endsWith(";") &&
        !/\bfrom\s+["'][^"']+["']\s*;?$/.test(trimmed) &&
        !/^import\s+["'][^"']+["']\s*;?$/.test(trimmed)
      ) {
        inMultilineImportOrExport = true;
      }
      depth = nextDepth;
      continue;
    }

    // トップレベル: interface / type / enum
    if (
      depth === 0 &&
      /^(?:export\s+)?(?:declare\s+)?(?:interface|type|const\s+enum|enum)\b/.test(
        trimmed,
      )
    ) {
      out.push(line);
      if (open > close) {
        keepFullBlockUntilDepth = depth;
      }
      depth = nextDepth;
      continue;
    }

    // デコレータ (@injectable() 等)
    if ((depth === 0 || inClassBody) && trimmed.startsWith("@")) {
      out.push(line);
      depth = nextDepth;
      continue;
    }

    // class 宣言
    if (
      depth === 0 &&
      /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\b/.test(trimmed)
    ) {
      out.push(line);
      if (nextDepth > depth) {
        classDepths.push(nextDepth);
      }
      depth = nextDepth;
      continue;
    }

    // class の閉じ括弧
    if (inClassBody && trimmed === "}") {
      classDepths.pop();
      out.push(line);
      depth = nextDepth;
      continue;
    }

    // トップレベル function / export const
    if (depth === 0) {
      if (
        /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b/.test(trimmed)
      ) {
        if (open > 0 && nextDepth > depth) {
          out.push(line.replace(/\{[\s\S]*$/, "{ /* ... */"));
          skipBodyUntilDepth = depth;
          omitted = true;
        } else if (open === 0 && !trimmed.endsWith(";")) {
          out.push(line);
          inSignatureHeader = true;
        } else {
          out.push(line);
        }
        depth = nextDepth;
        continue;
      }
      if (/^(?:export\s+)(?:const|let|var)\b/.test(trimmed)) {
        if (open > 0 && nextDepth > depth) {
          out.push(line.replace(/\{[\s\S]*$/, "{ /* ... */"));
          skipBodyUntilDepth = depth;
          omitted = true;
        } else {
          out.push(line);
        }
        depth = nextDepth;
        continue;
      }
      omitted = true;
      depth = nextDepth;
      continue;
    }

    // class メンバー（プロパティ・constructor・メソッド・getter/setter）
    if (inClassBody) {
      const isMethodOrCtor =
        /^(?:public\s+|private\s+|protected\s+|static\s+|readonly\s+|override\s+|abstract\s+|async\s+|get\s+|set\s+)*[A-Za-z_$][A-Za-z0-9_$]*\s*(?:<[^>]*>)?\s*\(/.test(
          trimmed,
        );
      const isField =
        !isMethodOrCtor &&
        /^(?:public\s+|private\s+|protected\s+|static\s+|readonly\s+|override\s+|abstract\s+)*[A-Za-z_$#][A-Za-z0-9_$?]*\s*(?::|=|;)/.test(
          trimmed,
        );
      if (isMethodOrCtor) {
        if (open > 0 && nextDepth > depth) {
          out.push(line.replace(/\{[\s\S]*$/, "{ /* ... */"));
          skipBodyUntilDepth = depth;
          omitted = true;
        } else if (open === 0 && !trimmed.endsWith(";")) {
          out.push(line);
          inSignatureHeader = true;
        } else {
          out.push(line);
        }
      } else if (isField) {
        if (open > 0 && nextDepth > depth) {
          out.push(line.replace(/\{[\s\S]*$/, "{ /* ... */"));
          skipBodyUntilDepth = depth;
          omitted = true;
        } else {
          out.push(line);
        }
      } else {
        omitted = true;
      }
      depth = nextDepth;
      continue;
    }

    omitted = true;
    depth = nextDepth;
  }

  return { excerpt: out.join("\n").trim(), omitted };
}

/** 候補トークン文字列を検査・正規化し、妥当なリポジトリ相対ファイルパスであれば返す。 */
function normalizeCandidateToken(rawToken: string): string | null {
  let token = rawToken.trim();
  if (!token) return null;

  // 末尾の句読点や閉じ括弧を除去
  token = token.replace(/[.,;:!?)'"`\]>]+$/, "");
  // 先頭の開き括弧やクォートを除去
  token = token.replace(/^[('"`[<]+/, "");
  if (!token) return null;

  // URL / URI スキーム除外
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(token) || /^mailto:/i.test(token)) {
    return null;
  }

  // 行番号・アンカー（例: `src/a.ts:148-305`, `src/a.ts#L10-L20`）を除去
  token = token
    .replace(/#L\d+(?:-L?\d+)?$/i, "")
    .replace(/:\d+(?:-\d+)?(?::\d+)?$/, "");

  // 絶対パス・ホーム相対・Windows ドライブパス・バックスラッシュ・ワイルドカード除外
  if (
    token.startsWith("/") ||
    token.startsWith("~") ||
    token.includes("\\") ||
    /^[A-Za-z]:/.test(token) ||
    /[*?{}[\]|]/.test(token)
  ) {
    return null;
  }

  // 先頭の単一 `./` のみ正規化（`../` は下で除外）
  if (token.startsWith("./")) {
    token = token.slice(2);
  }

  // 末尾スラッシュ（ディレクトリ表記）や空スラッシュ（`a//b`）を除外
  if (token.endsWith("/") || token.includes("//")) return null;

  const segments = token.split("/");
  // `src/foo.ts` のように最低 1 階層以上のディレクトリを含む相対パスに限定
  if (segments.length < 2) return null;

  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") return null;
    if (!/^[A-Za-z0-9_.-]+$/.test(seg)) return null;
  }

  const fileName = segments[segments.length - 1] ?? "";
  if (!fileName || LOCKFILE_SET.has(fileName.toLowerCase())) return null;

  // 拡張子チェック: 先頭以外のドットと英字始まりの拡張子（`.gitignore` 単体や `.1` 等は除外）
  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === fileName.length - 1) return null;
  const ext = fileName.slice(dotIdx + 1).toLowerCase();
  if (!/^[a-z][a-z0-9]{0,9}$/.test(ext)) return null;
  if (BINARY_EXTENSIONS.has(ext)) return null;

  return segments.join("/");
}

function renderEntryBlock(entry: FileBundleEntryDto): string {
  const path = entry.path.getValue();
  const lang = codeFenceLang(path);
  const label = entry.isExcerpted.getValue() ? " (抜粋)" : "";
  return `### \`${path}\`${label}\n\`\`\`${lang}\n${entry.excerpt.getValue()}\n\`\`\`\n`;
}

@injectable()
export class FileBundleLogic implements IFileBundleLogic {
  constructor(
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
  ) {}

  extractCandidatePaths(issueBody: TextVo): readonly string[] {
    const text = issueBody.getValue();
    if (!text) return [];
    const seen = new Set<string>();
    const out: string[] = [];

    // Markdown リンク `[label](target)` の target と一般トークンの双方を走査できるよう空白・囲み記号で分割
    const rawTokens = text.split(/[\s`"'()[\]{}<>「」『』【】、。，．,;|]+/);
    for (const raw of rawTokens) {
      const normalized = normalizeCandidateToken(raw);
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      out.push(normalized);
    }
    return out;
  }

  filterEditablePaths(
    candidatePaths: readonly TextVo[],
    protectedGlobs: readonly TextVo[],
  ): readonly string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of candidatePaths) {
      const p = raw.getValue().trim();
      if (!p || seen.has(p)) continue;
      seen.add(p);
      if (this.diffGuardrailLogic.matchesAnyGlob(p, protectedGlobs).length > 0)
        continue;
      out.push(p);
    }
    return out;
  }

  extractSignatureExcerpt(
    filePath: string,
    content: string,
    maxBytes?: PositiveIntVo | null,
  ): { readonly excerpt: string; readonly isExcerpted: boolean } {
    const resolvedMaxBytes = (
      maxBytes ?? DEFAULT_MAX_BYTES_PER_FILE_VO
    ).getValue();
    const normalizedContent = String(content ?? "").replace(/\r\n/g, "\n");
    if (!normalizedContent.trim() || resolvedMaxBytes <= 0) {
      return { excerpt: "", isExcerpted: normalizedContent.length > 0 };
    }

    const ext = getExtension(filePath);
    if (TS_JS_EXTENSIONS.has(ext)) {
      const sig = extractTsJsSignatures(normalizedContent);
      if (sig.excerpt.length > 0) {
        const capped = truncateUtf8WithMarker(sig.excerpt, resolvedMaxBytes);
        return {
          excerpt: capped.text,
          isExcerpted: sig.omitted || capped.truncated,
        };
      }
    }

    const capped = truncateUtf8WithMarker(
      normalizedContent.trimEnd(),
      resolvedMaxBytes,
    );
    return {
      excerpt: capped.text,
      isExcerpted: capped.truncated,
    };
  }

  selectBundleEntries(
    input: BuildFileBundleInput,
  ): readonly FileBundleEntryDto[] {
    return this.buildBundle(input).entries;
  }

  formatBundle(
    entries: readonly FileBundleEntryDto[],
    limits?: FileBundleLimitsDto,
  ): TextVo {
    if (entries.length === 0) return new TextVo("");
    const maxFiles = (limits?.maxFiles ?? DEFAULT_MAX_FILES_VO).getValue();
    const maxBytesPerFile = (
      limits?.maxBytesPerFile ?? DEFAULT_MAX_BYTES_PER_FILE_VO
    ).getValue();
    const maxTotalBytes = (
      limits?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES_VO
    ).getValue();

    const headerWithGap = `${BUNDLE_HEADER}\n`;
    const headerBytes = utf8Bytes(headerWithGap);
    if (maxTotalBytes <= headerBytes) return new TextVo("");

    const blocks: string[] = [];
    let usedBytes = headerBytes;

    for (const entry of entries.slice(0, maxFiles)) {
      const cappedPerFile = truncateUtf8WithMarker(
        entry.excerpt.getValue(),
        maxBytesPerFile,
      );
      const normalizedEntry: FileBundleEntryDto = cappedPerFile.truncated
        ? {
            path: entry.path,
            excerpt: new TextVo(cappedPerFile.text),
            isExcerpted: new FlagVo(true),
          }
        : entry;

      const block = renderEntryBlock(normalizedEntry);
      const sep = blocks.length > 0 ? "\n" : "";
      const blockBytes = utf8Bytes(sep) + utf8Bytes(block);

      if (usedBytes + blockBytes <= maxTotalBytes) {
        blocks.push(`${sep}${block}`);
        usedBytes += blockBytes;
        continue;
      }

      // 残り予算で収まる場合は当該エントリを切り詰めて追加し終了する
      const emptyShell = renderEntryBlock({
        path: normalizedEntry.path,
        excerpt: new TextVo(""),
        isExcerpted: new FlagVo(true),
      });
      const shellBytes = utf8Bytes(sep) + utf8Bytes(emptyShell);
      const remainingForExcerpt = maxTotalBytes - usedBytes - shellBytes;
      if (remainingForExcerpt >= 32) {
        const shrunk = truncateUtf8WithMarker(
          normalizedEntry.excerpt.getValue(),
          remainingForExcerpt,
        );
        if (shrunk.text.trim().length > 0) {
          const shrunkBlock = renderEntryBlock({
            path: normalizedEntry.path,
            excerpt: new TextVo(shrunk.text),
            isExcerpted: new FlagVo(true),
          });
          if (
            usedBytes + utf8Bytes(sep) + utf8Bytes(shrunkBlock) <=
            maxTotalBytes
          ) {
            blocks.push(`${sep}${shrunkBlock}`);
          }
        }
      }
      break;
    }

    if (blocks.length === 0) return new TextVo("");
    return new TextVo(`${headerWithGap}${blocks.join("")}`.trimEnd());
  }

  buildBundle(input: BuildFileBundleInput): FileBundleResultDto {
    const protectedGlobs = input.protectedGlobs ?? [];
    const maxFilesVo = input.limits?.maxFiles ?? DEFAULT_MAX_FILES_VO;
    const maxBytesPerFileVo =
      input.limits?.maxBytesPerFile ?? DEFAULT_MAX_BYTES_PER_FILE_VO;
    const maxTotalBytesVo =
      input.limits?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES_VO;
    const maxFiles = maxFilesVo.getValue();
    const maxTotalBytes = maxTotalBytesVo.getValue();

    const headerWithGap = `${BUNDLE_HEADER}\n`;
    const headerBytes = utf8Bytes(headerWithGap);
    if (maxTotalBytes <= headerBytes) {
      return { entries: [], formatted: new TextVo("") };
    }

    const seen = new Set<string>();
    const selected: FileBundleEntryDto[] = [];
    const blocks: string[] = [];
    let usedBytes = headerBytes;

    for (const cand of input.candidates) {
      if (selected.length >= maxFiles) break;
      const rawPath = cand.path.getValue().trim().replace(/\\/g, "/");
      const normalized = normalizeCandidateToken(rawPath);
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);

      if (
        this.diffGuardrailLogic.matchesAnyGlob(normalized, protectedGlobs)
          .length > 0
      ) {
        continue;
      }

      const extracted = this.extractSignatureExcerpt(
        normalized,
        cand.content.getValue(),
        maxBytesPerFileVo,
      );
      if (!extracted.excerpt.trim()) continue;

      const isExcerpted =
        extracted.isExcerpted || (cand.truncatedOnRead?.getValue() ?? false);
      const candidateEntry: FileBundleEntryDto = {
        path: new TextVo(normalized),
        excerpt: new TextVo(extracted.excerpt),
        isExcerpted: new FlagVo(isExcerpted),
      };

      const sep = blocks.length > 0 ? "\n" : "";
      const block = renderEntryBlock(candidateEntry);
      const totalNeeded = usedBytes + utf8Bytes(sep) + utf8Bytes(block);

      if (totalNeeded <= maxTotalBytes) {
        selected.push(candidateEntry);
        blocks.push(`${sep}${block}`);
        usedBytes = totalNeeded;
        continue;
      }

      const emptyShell = renderEntryBlock({
        path: candidateEntry.path,
        excerpt: new TextVo(""),
        isExcerpted: new FlagVo(true),
      });
      const remainingForExcerpt =
        maxTotalBytes - usedBytes - utf8Bytes(sep) - utf8Bytes(emptyShell);
      if (remainingForExcerpt >= 32) {
        const shrunk = truncateUtf8WithMarker(
          extracted.excerpt,
          remainingForExcerpt,
        );
        if (shrunk.text.trim().length > 0) {
          const shrunkEntry: FileBundleEntryDto = {
            path: candidateEntry.path,
            excerpt: new TextVo(shrunk.text),
            isExcerpted: new FlagVo(true),
          };
          const shrunkBlock = renderEntryBlock(shrunkEntry);
          const shrunkNeeded =
            usedBytes + utf8Bytes(sep) + utf8Bytes(shrunkBlock);
          if (shrunkNeeded <= maxTotalBytes) {
            selected.push(shrunkEntry);
            blocks.push(`${sep}${shrunkBlock}`);
            usedBytes = shrunkNeeded;
          }
        }
      }
      break;
    }

    if (selected.length === 0) {
      return { entries: [], formatted: new TextVo("") };
    }
    return {
      entries: selected,
      formatted: new TextVo(`${headerWithGap}${blocks.join("")}`.trimEnd()),
    };
  }
}
