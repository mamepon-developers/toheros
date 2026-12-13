import { inject, injectable } from "inversify";
import {
  DEFAULT_MAX_CHANGED_FILES,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_PROTECTED_GLOBS,
} from "../../../core/entities/constants/index.ts";
import {
  type PatchVerificationDto,
  parseThinkResult,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import { CountVo, TextVo } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../interfaces/IDiffGuardrailLogic.ts";
import type {
  IPatchVerificationLogic,
  VerifyPatchInput,
} from "../interfaces/IPatchVerificationLogic.ts";

type FileBlock = {
  readonly paths: readonly string[];
  readonly violations: readonly string[];
  readonly lines: number;
};

function unquote(path: string): string {
  const m = /^"(.*)"$/.exec(path);
  return m ? m[1] : path;
}

function parseBlock(block: string): FileBlock {
  const rows = block.split("\n");
  const header = rows[0] ?? "";
  const paths = new Set<string>();
  const violations: string[] = [];
  const pair = /^"?a\/(.+?)"? "?b\/(.+?)"?$/.exec(header);
  if (pair) {
    paths.add(pair[1]);
    paths.add(pair[2]);
  } else {
    violations.push(`Unparseable diff header: ${header}`);
  }
  let lines = 0;
  let inHunk = false;
  for (const row of rows.slice(1)) {
    if (row.startsWith("@@")) {
      inHunk = true;
      continue;
    }
    if (inHunk) {
      if (row.startsWith("+") || row.startsWith("-")) lines += 1;
      continue;
    }
    const mv = /^(?:rename|copy) (?:from|to) (.+)$/.exec(row);
    if (mv) paths.add(unquote(mv[1]));
    const mode =
      /^(new file mode|deleted file mode|old mode|new mode) (\d+)$/.exec(row);
    if (mode) {
      if (mode[2] === "120000")
        violations.push(`Symlink is not allowed: ${row}`);
      else if (mode[2] === "160000")
        violations.push(`Submodule is not allowed: ${row}`);
      else if (mode[1] === "old mode" || mode[1] === "new mode")
        violations.push(`File mode change is not allowed: ${row}`);
    }
    const idx = /^index [0-9a-f.]+ (120000|160000)$/.exec(row);
    if (idx) violations.push(`Symlink/submodule mode is not allowed: ${row}`);
  }
  return { paths: [...paths], violations, lines };
}

function isUnsafePath(path: string): boolean {
  if (path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path)) return true;
  if (path.includes("\\") || path.includes("\0")) return true;
  return path.split("/").includes("..");
}

function isGitPath(path: string): boolean {
  return path.split("/").some((seg) => seg.toLowerCase().startsWith(".git"));
}

@injectable()
export class PatchVerificationLogic implements IPatchVerificationLogic {
  constructor(
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
  ) {}

  extractPaths(patch: string): readonly string[] {
    const out = new Set<string>();
    for (const block of String(patch ?? "")
      .split(/^diff --git /m)
      .slice(1))
      for (const p of parseBlock(block).paths) out.add(p);
    return [...out];
  }

  verify(input: VerifyPatchInput): LogicResult<PatchVerificationDto> {
    const { artifact, expectedBaseSha, guardrails = {} } = input;
    const violations: string[] = [];

    if (!artifact.baseSha.isValid() || !expectedBaseSha.isValid())
      violations.push("Invalid base SHA.");
    else if (artifact.baseSha.getValue() !== expectedBaseSha.getValue())
      violations.push(
        `Base SHA mismatch: expected ${expectedBaseSha.getValue()}, got ${artifact.baseSha.getValue()}.`,
      );

    const patchText =
      typeof artifact.patch === "string"
        ? artifact.patch
        : artifact.patch.getValue();
    const blocks = String(patchText ?? "")
      .split(/^diff --git /m)
      .slice(1)
      .map(parseBlock);
    if (blocks.length === 0) violations.push("Patch contains no file changes.");
    const paths = new Set<string>(
      artifact.changedFiles.map((f) =>
        typeof f === "string" ? f : f.getValue(),
      ),
    );
    const testDirs = Array.isArray(guardrails.testDirs)
      ? guardrails.testDirs
      : [];
    let countedFiles = 0;
    let totalLines = 0;
    for (const b of blocks) {
      violations.push(...b.violations);
      for (const p of b.paths) paths.add(p);
      const isExcludedTestBlock =
        testDirs.length > 0 &&
        b.paths.length > 0 &&
        b.paths.every((p) => this.diffGuardrailLogic.isTestPath(p, testDirs));
      if (!isExcludedTestBlock) {
        countedFiles += 1;
        totalLines += b.lines;
      }
    }
    const isRegularAddOrDelete = (m: {
      oldMode: string | { getValue(): string };
      newMode: string | { getValue(): string };
    }) => {
      const om =
        typeof m.oldMode === "string" ? m.oldMode : m.oldMode.getValue();
      const nm =
        typeof m.newMode === "string" ? m.newMode : m.newMode.getValue();
      return (
        (om === "000000" && nm === "100644") ||
        (om === "100644" && nm === "000000")
      );
    };
    if (artifact.modeChanges.some((m) => !isRegularAddOrDelete(m)))
      violations.push("File mode changes are not allowed.");

    const globs: readonly string[] = Array.isArray(guardrails.protectedGlobs)
      ? guardrails.protectedGlobs.map((g) =>
          typeof g === "string" ? g : g.getValue(),
        )
      : DEFAULT_PROTECTED_GLOBS;
    for (const p of paths) {
      if (isUnsafePath(p)) {
        violations.push(`Unsafe path: ${p}`);
        continue;
      }
      if (isGitPath(p))
        violations.push(`Git metadata path is not allowed: ${p}`);
      const m = this.diffGuardrailLogic.matchesAnyGlob(p, globs);
      if (m.length > 0)
        violations.push(
          `Protected path modified: ${p} (matched: ${m.join(", ")})`,
        );
    }

    const unwrapLimit = (
      v: number | { getValue(): number } | null | undefined,
    ): number | null | undefined =>
      v === null || v === undefined
        ? v
        : typeof v === "number"
          ? v
          : v.getValue();
    const maxFiles =
      unwrapLimit(guardrails.gate2?.maxChangedFiles) ??
      unwrapLimit(guardrails.maxChangedFiles) ??
      DEFAULT_MAX_CHANGED_FILES;
    const maxLines =
      unwrapLimit(guardrails.gate2?.maxChangedLines) ??
      unwrapLimit(guardrails.maxChangedLines) ??
      DEFAULT_MAX_CHANGED_LINES;
    if (maxFiles !== null && maxFiles > 0 && countedFiles > maxFiles)
      violations.push(
        `Changed files (${countedFiles}) exceeds gate2.maxChangedFiles (${maxFiles}).`,
      );
    if (maxLines !== null && maxLines > 0 && totalLines > maxLines)
      violations.push(
        `Total changed lines (${totalLines}) exceeds gate2.maxChangedLines (${maxLines}).`,
      );

    const think = parseThinkResult(input.thinkResult);
    if (!think.success) violations.push(think.message ?? "ThinkResult invalid");

    if (violations.length > 0 || !think.success || !think.data)
      return fail(ErrorCode.ValidationError, violations.join("\n"));
    return ok(ErrorCode.Success, {
      changedFiles: [...paths].map((p) => new TextVo(p)),
      totalLinesChanged: new CountVo(totalLines),
      thinkResult: think.data,
    });
  }
}
