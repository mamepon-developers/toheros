import { inject, injectable } from "inversify";
import {
  AGENT_CONFIG_GLOBS,
  DEFAULT_CONFIG_PATH,
  DEFAULT_MAX_CHANGED_FILES,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_PROTECTED_GLOBS,
  EXECUTION_DEFINITION_GLOBS,
} from "../../../core/entities/constants/index.ts";
import {
  type PatchMetaPathMatchDto,
  type PatchModeChangeDto,
  type PatchSecretFindingDto,
  type PatchVerificationDto,
  parseThinkResult,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  CountVo,
  PositiveIntVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../interfaces/IDiffGuardrailLogic.ts";
import type {
  IPatchVerificationLogic,
  VerifyPatchInput,
} from "../interfaces/IPatchVerificationLogic.ts";

const DEFAULT_MAX_CHANGED_FILES_VO = new PositiveIntVo(
  DEFAULT_MAX_CHANGED_FILES,
);
const DEFAULT_MAX_CHANGED_LINES_VO = new PositiveIntVo(
  DEFAULT_MAX_CHANGED_LINES,
);
const DEFAULT_PROTECTED_GLOB_VOS: readonly TextVo[] =
  DEFAULT_PROTECTED_GLOBS.map((g) => new TextVo(g));
const AGENT_CONFIG_CHECK_GLOB_VOS: readonly TextVo[] = [
  ...AGENT_CONFIG_GLOBS,
  ".claude",
  "**/.claude",
].map((g) => new TextVo(g));
const EXECUTION_DEFINITION_GLOB_VOS: readonly TextVo[] = [
  ...EXECUTION_DEFINITION_GLOBS,
  ".claude",
  "**/.claude",
  DEFAULT_CONFIG_PATH,
].map((g) => new TextVo(g));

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

const ADDED_LINE_SECRET_RULES: ReadonlyArray<readonly [string, RegExp]> = [
  ["private-key-header", /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/],
  [
    "github-token",
    /\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  ],
  [
    "api-key",
    /\bsk-(?:ant-[A-Za-z0-9_-]{12,}|(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,})\b/,
  ],
  ["aws-access-key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["npm-token", /\bnpm_[A-Za-z0-9]{16,}\b/],
  ["slack-token", /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  [
    "jwt-token",
    /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  ],
];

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

  isExecutionDefinitionPath(filePath: string): boolean {
    if (isGitPath(filePath)) return true;
    return (
      this.diffGuardrailLogic.matchesAnyGlob(
        filePath,
        EXECUTION_DEFINITION_GLOB_VOS,
      ).length > 0
    );
  }

  detectAddedLineSecrets(patch: string): readonly PatchSecretFindingDto[] {
    const findings: PatchSecretFindingDto[] = [],
      seen = new Set<string>();
    for (const block of String(patch ?? "")
      .split(/^diff --git /m)
      .slice(1)) {
      const rows = block.split("\n"),
        pair = /^"?a\/(.+?)"? "?b\/(.+?)"?$/.exec(rows[0] ?? ""),
        filePath = pair ? pair[2] : "(unknown)";
      let inHunk = false;
      for (const row of rows.slice(1)) {
        if (row.startsWith("@@")) {
          inHunk = true;
          continue;
        }
        if (!inHunk || !row.startsWith("+") || row.startsWith("+++")) continue;
        const addedLine = row.slice(1);
        for (const [kind, re] of ADDED_LINE_SECRET_RULES) {
          const dedupKey = `${filePath}\u0000${kind}`;
          if (!seen.has(dedupKey) && re.test(addedLine)) {
            seen.add(dedupKey);
            findings.push({
              filePath: new TextVo(filePath),
              kind: new TextVo(kind),
            });
          }
        }
      }
    }
    return findings;
  }

  verify(input: VerifyPatchInput): LogicResult<PatchVerificationDto> {
    const {
      artifact,
      expectedBaseSha,
      guardrails = {},
      allowProtectedMetaPaths = false,
      enforceAgentConfigGlobs = true,
    } = input;
    const allViolations: string[] = [],
      hardViolations: string[] = [],
      metaPathMatches: PatchMetaPathMatchDto[] = [],
      recordHard = (msg: string): void => {
        allViolations.push(msg);
        hardViolations.push(msg);
      };

    if (!artifact.baseSha.isValid() || !expectedBaseSha.isValid())
      recordHard("Invalid base SHA.");
    else if (artifact.baseSha.getValue() !== expectedBaseSha.getValue())
      recordHard(
        `Base SHA mismatch: expected ${expectedBaseSha.getValue()}, got ${artifact.baseSha.getValue()}.`,
      );

    const patchText = artifact.patch.getValue();
    const blocks = String(patchText ?? "")
      .split(/^diff --git /m)
      .slice(1)
      .map(parseBlock);
    if (blocks.length === 0) recordHard("Patch contains no file changes.");
    const paths = new Set<string>(
      artifact.changedFiles.map((f) => f.getValue()),
    );
    const testDirs = guardrails.testDirs ?? [];
    let countedFiles = 0;
    let totalLines = 0;
    for (const b of blocks) {
      for (const v of b.violations) recordHard(v);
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
    const isRegularAddOrDelete = (m: PatchModeChangeDto): boolean => {
      const om = m.oldMode.getValue();
      const nm = m.newMode.getValue();
      return (
        (om === "000000" && nm === "100644") ||
        (om === "100644" && nm === "000000")
      );
    };
    if (artifact.modeChanges.some((m) => !isRegularAddOrDelete(m)))
      recordHard("File mode changes are not allowed.");

    const globs: readonly TextVo[] =
      guardrails.protectedGlobs ?? DEFAULT_PROTECTED_GLOB_VOS;
    for (const p of paths) {
      if (isUnsafePath(p)) {
        recordHard(`Unsafe path: ${p}`);
        continue;
      }
      if (isGitPath(p)) recordHard(`Git metadata path is not allowed: ${p}`);
      const m = this.diffGuardrailLogic.matchesAnyGlob(p, globs);
      if (m.length > 0) {
        allViolations.push(
          `Protected path modified: ${p} (matched: ${m.join(", ")})`,
        );
        metaPathMatches.push({
          filePath: new TextVo(p),
          matchedGlobs: m.map((g) => new TextVo(g)),
        });
      } else if (!allowProtectedMetaPaths && enforceAgentConfigGlobs) {
        const am = this.diffGuardrailLogic.matchesAnyGlob(
          p,
          AGENT_CONFIG_CHECK_GLOB_VOS,
        );
        if (am.length > 0) {
          allViolations.push(
            `Protected path modified: ${p} (matched: ${am.join(", ")})`,
          );
        }
      }
    }

    const maxFilesVo =
        guardrails.gate2?.maxChangedFiles !== undefined
          ? guardrails.gate2.maxChangedFiles
          : DEFAULT_MAX_CHANGED_FILES_VO,
      maxFiles = maxFilesVo?.getValue() ?? null;
    const maxLinesVo =
        guardrails.gate2?.maxChangedLines !== undefined
          ? guardrails.gate2.maxChangedLines
          : DEFAULT_MAX_CHANGED_LINES_VO,
      maxLines = maxLinesVo?.getValue() ?? null;
    if (maxFiles !== null && countedFiles > maxFiles)
      recordHard(
        `Changed files (${countedFiles}) exceeds gate2.maxChangedFiles (${maxFiles}).`,
      );
    if (maxLines !== null && totalLines > maxLines)
      recordHard(
        `Total changed lines (${totalLines}) exceeds gate2.maxChangedLines (${maxLines}).`,
      );

    const think = parseThinkResult(input.thinkResult);
    if (!think.success) recordHard(think.message ?? "ThinkResult invalid");

    if (!allowProtectedMetaPaths) {
      if (allViolations.length > 0 || !think.success || !think.data)
        return fail(ErrorCode.ValidationError, allViolations.join("\n"));
      return ok(ErrorCode.Success, {
        changedFiles: [...paths].map((p) => new TextVo(p)),
        totalLinesChanged: new CountVo(totalLines),
        thinkResult: think.data,
      });
    }

    if (hardViolations.length > 0 || !think.success || !think.data)
      return fail(ErrorCode.ValidationError, allViolations.join("\n"));

    const agentConfigPaths = [...paths].filter(
      (p) =>
        this.diffGuardrailLogic.matchesAnyGlob(p, AGENT_CONFIG_CHECK_GLOB_VOS)
          .length > 0,
    );

    if (metaPathMatches.length === 0 && agentConfigPaths.length === 0) {
      return ok(ErrorCode.Success, {
        changedFiles: [...paths].map((p) => new TextVo(p)),
        totalLinesChanged: new CountVo(totalLines),
        thinkResult: think.data,
      });
    }

    const blockedSet = new Set<string>(agentConfigPaths);
    if (metaPathMatches.length > 0) {
      for (const p of paths) {
        if (this.isExecutionDefinitionPath(p)) blockedSet.add(p);
      }
    }
    const blockedExecutionPaths = [...blockedSet].map((p) => new TextVo(p));
    const secretFindings =
      blockedExecutionPaths.length === 0 && metaPathMatches.length > 0
        ? this.detectAddedLineSecrets(patchText)
        : [];
    return ok(ErrorCode.Success, {
      changedFiles: [...paths].map((p) => new TextVo(p)),
      totalLinesChanged: new CountVo(totalLines),
      thinkResult: think.data,
      metaPathMatches,
      blockedExecutionPaths,
      secretFindings,
    });
  }
}
