import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { basename } from "node:path";
import { injectable } from "inversify";
import {
  DEFAULT_FILE_BUNDLE_READ_CAP_BYTES,
  LOCKFILES,
} from "../../../core/entities/constants/index.ts";
import type { FileBundleCandidateInputDto } from "../../../core/entities/dto/index.ts";
import { resolveSafeFilePath } from "../../../core/entities/utility/index.ts";
import {
  CountVo,
  FlagVo,
  PositiveIntVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type {
  IWorkspaceFileReader,
  WorkspaceFileReadOptions,
} from "../interfaces/IWorkspaceFileReader.ts";

const LOCKFILE_SET = new Set<string>(LOCKFILES);

const unwrapStr = (v?: TextVo | string): string | undefined =>
  v instanceof TextVo ? v.getValue() : v;

const unwrapCap = (v?: PositiveIntVo | number): number => {
  const n = v instanceof PositiveIntVo ? v.getValue() : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0
    ? n
    : DEFAULT_FILE_BUNDLE_READ_CAP_BYTES;
};

/**
 * 読み取り上限で途中切断されたバッファ末尾の不完全な UTF-8 マルチバイトシーケンスを切り詰める。
 */
function trimIncompleteUtf8Tail(buf: Buffer): Buffer {
  const len = buf.length;
  if (len === 0) return buf;
  let i = len - 1;
  while (i >= 0 && len - i <= 4 && ((buf[i] ?? 0) & 0xc0) === 0x80) {
    i -= 1;
  }
  if (i < 0 || len - i > 4) return buf;
  const lead = buf[i] ?? 0;
  const expectedLen =
    (lead & 0x80) === 0
      ? 1
      : (lead & 0xe0) === 0xc0
        ? 2
        : (lead & 0xf0) === 0xe0
          ? 3
          : (lead & 0xf8) === 0xf0
            ? 4
            : 0;
  if (expectedLen === 0) return buf;
  return len - i < expectedLen ? buf.subarray(0, i) : buf;
}

@injectable()
export class WorkspaceFileReader implements IWorkspaceFileReader {
  readSafeTextFiles(
    candidatePaths: readonly (TextVo | string)[],
    options?: WorkspaceFileReadOptions,
  ): readonly FileBundleCandidateInputDto[] {
    const root = unwrapStr(options?.cwd)?.trim() || process.cwd();
    const maxReadBytes = unwrapCap(options?.maxReadBytes);
    const seen = new Set<string>();
    const results: FileBundleCandidateInputDto[] = [];

    for (const raw of candidatePaths) {
      const rel = (unwrapStr(raw) ?? "").trim().replace(/\\/g, "/");
      if (!rel || seen.has(rel)) continue;
      seen.add(rel);
      if (LOCKFILE_SET.has(basename(rel))) continue;

      const resolved = resolveSafeFilePath(root, rel);
      if (!resolved) continue;

      let fd: number | null = null;
      try {
        fd = openSync(resolved, "r");
        const stat = fstatSync(fd);
        if (!stat.isFile()) continue;
        const toRead = Math.min(stat.size, maxReadBytes);
        const buf = Buffer.allocUnsafe(toRead);
        let offset = 0;
        while (offset < toRead) {
          const n = readSync(fd, buf, offset, toRead - offset, offset);
          if (n <= 0) break;
          offset += n;
        }
        const rawSlice = buf.subarray(0, offset);
        // NUL バイトを含む場合はバイナリとみなして除外する
        if (rawSlice.includes(0)) continue;
        const truncated = stat.size > offset;
        const cleanSlice = truncated
          ? trimIncompleteUtf8Tail(rawSlice)
          : rawSlice;
        const text = new TextDecoder("utf-8", { fatal: true }).decode(
          cleanSlice,
        );
        results.push({
          path: new TextVo(rel),
          content: new TextVo(text),
          byteSize: new CountVo(stat.size),
          truncatedOnRead: new FlagVo(truncated),
        });
      } catch {
        // 読み取り失敗や不正 UTF-8（バイナリ）は例外を伝播せず除外する
      } finally {
        if (fd !== null) {
          try {
            closeSync(fd);
          } catch {
            /* ignore close failure */
          }
        }
      }
    }
    return results;
  }
}
