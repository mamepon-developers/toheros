import { injectable } from "inversify";
import {
  CONFIG_PATH_CANDIDATES,
  DEFAULT_MAX_CHANGED_FILES,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_PROTECTED_GLOBS,
} from "../../../core/entities/constants/index.ts";
import type {
  DiffFileStatDto,
  GuardrailEvaluationDto,
} from "../../../core/entities/dto/index.ts";
import {
  CountVo,
  FlagVo,
  PositiveIntVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type {
  EvaluateDiffGuardrailsInput,
  IDiffGuardrailLogic,
} from "../interfaces/IDiffGuardrailLogic.ts";

const DEFAULT_MAX_CHANGED_FILES_VO = new PositiveIntVo(
  DEFAULT_MAX_CHANGED_FILES,
);
const DEFAULT_MAX_CHANGED_LINES_VO = new PositiveIntVo(
  DEFAULT_MAX_CHANGED_LINES,
);
const DEFAULT_FORBID_TEST_DELETION_VO = new FlagVo(true);
const DEFAULT_PROTECTED_GLOB_VOS: readonly TextVo[] =
  DEFAULT_PROTECTED_GLOBS.map((g) => new TextVo(g));
const CONFIG_PATH_CANDIDATE_VOS: readonly TextVo[] = CONFIG_PATH_CANDIDATES.map(
  (g) => new TextVo(g),
);

function resolveRenamedPath(path: string): string {
  const braced = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(path);
  if (braced)
    return `${braced[1]}${braced[3]}${braced[4]}`
      .replace(/\/{2,}/g, "/")
      .replace(/^\//, "");
  const idx = path.indexOf(" => ");
  return idx !== -1 ? path.slice(idx + 4) : path;
}

function resolveRenameSourcePath(path: string): string | null {
  const braced = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(path);
  if (braced)
    return `${braced[1]}${braced[2]}${braced[4]}`
      .replace(/\/{2,}/g, "/")
      .replace(/^\//, "");
  const idx = path.indexOf(" => ");
  return idx !== -1 ? path.slice(0, idx) : null;
}

function isTestFilePath(path: string): boolean {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
}

function extractRenameSourcePaths(numstatOutput: string): (string | null)[] {
  return String(numstatOutput ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) =>
      resolveRenameSourcePath(line.split("\t").slice(2).join("\t")),
    );
}

@injectable()
export class DiffGuardrailLogic implements IDiffGuardrailLogic {
  globToRegExp(glob: string): RegExp {
    let rx = "^";
    for (let i = 0; i < glob.length; ) {
      const ch = glob[i];
      if (ch === "*") {
        const dbl = glob[i + 1] === "*",
          slash = dbl && glob[i + 2] === "/";
        rx += slash ? "(?:.*/)?" : dbl ? ".*" : "[^/]*";
        i += slash ? 3 : dbl ? 2 : 1;
      } else {
        rx +=
          ch === "?" ? "[^/]" : "\\^$+?.()|{}[]".includes(ch) ? `\\${ch}` : ch;
        i += 1;
      }
    }
    return new RegExp(`${rx}$`);
  }

  matchesAnyGlob(
    filePath: string,
    globs: readonly TextVo[],
  ): readonly string[] {
    const stack: string[] = [];
    for (const seg of filePath.replace(/\\/g, "/").split("/")) {
      if (seg === "" || seg === ".") continue;
      if (seg === "..") stack.pop();
      else stack.push(seg);
    }
    const clean = stack.join("/").toLowerCase();
    return globs
      .map((g) => g.getValue())
      .filter((g) => new RegExp(this.globToRegExp(g).source, "i").test(clean));
  }

  findProtectedCandidatePaths(
    candidatePaths: readonly string[],
    protectedGlobs: readonly TextVo[],
  ): readonly string[] {
    return candidatePaths.filter(
      (p) => this.matchesAnyGlob(String(p ?? ""), protectedGlobs).length > 0,
    );
  }

  isTestPath(filePath: string, testDirs: readonly TextVo[]): boolean {
    if (!filePath || !Array.isArray(testDirs) || testDirs.length === 0)
      return false;
    const pathStack: string[] = [];
    for (const seg of String(filePath).trim().replace(/\\/g, "/").split("/")) {
      if (seg === "" || seg === ".") continue;
      if (seg === "..") {
        if (pathStack.length === 0) return false;
        pathStack.pop();
      } else {
        pathStack.push(seg);
      }
    }
    if (pathStack.length === 0) return false;

    const globs: TextVo[] = [];
    for (const raw of testDirs) {
      const segs: string[] = [];
      let hasParentRef = false;
      for (const seg of raw.getValue().trim().replace(/\\/g, "/").split("/")) {
        if (seg === "" || seg === ".") continue;
        if (seg === "..") {
          hasParentRef = true;
          break;
        }
        segs.push(seg);
      }
      if (hasParentRef || segs.length === 0) continue;
      const normalized = segs.join("/");
      globs.push(new TextVo(normalized));
      if (normalized !== "**" && !normalized.endsWith("/**"))
        globs.push(new TextVo(`${normalized}/**`));
    }
    return (
      globs.length > 0 &&
      this.matchesAnyGlob(pathStack.join("/"), globs).length > 0
    );
  }

  parseNumstat(numstatOutput: string): readonly DiffFileStatDto[] {
    return String(numstatOutput ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const [a, d, ...rest] = line.split("\t");
        return {
          filePath: new TextVo(resolveRenamedPath(rest.join("\t"))),
          added: new CountVo(a === "-" ? 0 : Math.max(0, Number(a) || 0)),
          deleted: new CountVo(d === "-" ? 0 : Math.max(0, Number(d) || 0)),
        };
      });
  }

  detectTestDeletions(rawDiffOutput: string): readonly string[] {
    const violations: string[] = [];
    for (const block of String(rawDiffOutput ?? "")
      .split(/^diff --git /m)
      .slice(1)) {
      const header = (block.split("\n")[0] ?? "").match(/a\/(.+?) b\/(.+)/);
      const oldPath =
        block.match(/^rename from (.+)$/m)?.[1] ?? header?.[1] ?? "";
      const filePath =
        block.match(/^rename to (.+)$/m)?.[1] ?? header?.[2] ?? "";
      if (
        oldPath !== filePath &&
        isTestFilePath(oldPath) &&
        !isTestFilePath(filePath)
      ) {
        violations.push(
          `Deleted test file: ${oldPath} (renamed to ${filePath})`,
        );
        continue;
      }
      if (!isTestFilePath(filePath)) continue;
      if (/^deleted file mode /m.test(block)) {
        violations.push(`Deleted test file: ${filePath}`);
        continue;
      }
      let removed = 0,
        added = 0;
      for (const line of block.split("\n")) {
        if (line.startsWith("---") || line.startsWith("+++")) continue;
        if (/^-\s*(it|test)\s*\(/.test(line)) removed += 1;
        else if (/^\+\s*(it|test)\s*\(/.test(line)) added += 1;
      }
      if (removed > added)
        violations.push(
          `Existing test cases removed in ${filePath} (removed: ${removed}, added: ${added})`,
        );
    }
    return violations;
  }

  evaluate({
    numstatOutput,
    rawDiffOutput = "",
    guardrails = {},
  }: EvaluateDiffGuardrailsInput): GuardrailEvaluationDto {
    const maxFilesVo =
        guardrails.gate2?.maxChangedFiles !== undefined
          ? guardrails.gate2.maxChangedFiles
          : guardrails.maxChangedFiles !== undefined
            ? guardrails.maxChangedFiles
            : DEFAULT_MAX_CHANGED_FILES_VO,
      maxFiles = maxFilesVo?.getValue() ?? null;
    const maxLinesVo =
        guardrails.gate2?.maxChangedLines !== undefined
          ? guardrails.gate2.maxChangedLines
          : guardrails.maxChangedLines !== undefined
            ? guardrails.maxChangedLines
            : DEFAULT_MAX_CHANGED_LINES_VO,
      maxLines = maxLinesVo?.getValue() ?? null;
    // 設定ファイル自体は protectedGlobs の設定内容に関わらず常に保護する
    // （PR が自分でガードレール・品質ゲートコマンドを緩和できないようにするため）。
    const globs: readonly TextVo[] = [
      ...(guardrails.protectedGlobs ?? DEFAULT_PROTECTED_GLOB_VOS),
      ...CONFIG_PATH_CANDIDATE_VOS,
    ];
    const files = this.parseNumstat(numstatOutput);
    const sourcePaths = extractRenameSourcePaths(numstatOutput);
    const testDirs = guardrails.testDirs ?? [];
    const countedFiles =
      testDirs.length > 0
        ? files.filter((f, i) => {
            const oldPath = sourcePaths[i];
            return !(
              this.isTestPath(f.filePath.getValue(), testDirs) &&
              (!oldPath || this.isTestPath(oldPath, testDirs))
            );
          })
        : files;
    const totalLinesChanged = countedFiles.reduce(
      (s, f) => s + f.added.getValue() + f.deleted.getValue(),
      0,
    );
    const violations: string[] = [];

    if (maxFiles !== null && countedFiles.length > maxFiles)
      violations.push(
        `Changed files (${countedFiles.length}) exceeds gate2.maxChangedFiles (${maxFiles}).`,
      );
    if (maxLines !== null && totalLinesChanged > maxLines)
      violations.push(
        `Total changed lines (${totalLinesChanged}) exceeds gate2.maxChangedLines (${maxLines}).`,
      );
    files.forEach((f, i) => {
      const filePath = f.filePath.getValue();
      const m = this.matchesAnyGlob(filePath, globs);
      if (m.length > 0) {
        violations.push(
          `Protected path modified: \`${filePath}\` (matched: ${m.join(", ")})`,
        );
        return;
      }
      const oldPath = sourcePaths[i];
      if (!oldPath) return;
      const om = this.matchesAnyGlob(oldPath, globs);
      if (om.length > 0)
        violations.push(
          `Protected path modified: \`${oldPath}\` (renamed to \`${filePath}\`, matched: ${om.join(", ")})`,
        );
    });
    const forbidDeletion = (
      guardrails.forbidTestDeletion ?? DEFAULT_FORBID_TEST_DELETION_VO
    ).getValue();
    if (forbidDeletion && rawDiffOutput)
      violations.push(...this.detectTestDeletions(rawDiffOutput));
    return {
      passed: new FlagVo(violations.length === 0),
      changedFilesCount: new CountVo(countedFiles.length),
      totalLinesChanged: new CountVo(totalLinesChanged),
      changedFiles: files.map((f) => f.filePath),
      violations: violations.map((v) => new TextVo(v)),
    };
  }
}
