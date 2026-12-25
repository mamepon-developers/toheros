import { inject, injectable } from "inversify";
import type {
  PatchArtifactDto,
  PatchModeChangeDto,
} from "../../../core/entities/dto/index.ts";
import { AppError, ErrorCode } from "../../../core/entities/errors/index.ts";
import {
  type IShellExecutor,
  shellQuote,
  unquoteGitPath,
} from "../../../core/entities/utility/index.ts";
import {
  BranchName,
  CommitSha,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type {
  GitWorkspaceInspectionOptions,
  GitWorkspaceOptions,
  IGitWorkspace,
} from "../interfaces/IGitWorkspace.ts";

const SPECIAL_MODES = new Set(["120000", "160000"]);
const cwdOf = (options?: GitWorkspaceOptions): string | undefined =>
  options?.cwd instanceof TextVo ? options.cwd.getValue() : options?.cwd;

/** shell ベースの IGitWorkspace 実装。 */
@injectable()
export class GitWorkspace implements IGitWorkspace {
  constructor(
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
  ) {}

  checkoutBranch(
    base: BranchName,
    work: BranchName,
    from: "base" | "work",
    options?: GitWorkspaceOptions,
  ): void {
    const baseVal = base.getValue(),
      workVal = work.getValue();
    const fetchRefs =
      from === "work"
        ? `${shellQuote(baseVal)} ${shellQuote(workVal)}`
        : shellQuote(baseVal);
    const source = from === "work" ? workVal : baseVal;
    this.shell.run(
      `git fetch origin ${fetchRefs} && git checkout -B ${shellQuote(workVal)} ${shellQuote(`origin/${source}`)}`,
      { cwd: cwdOf(options) },
    );
  }

  diffAgainst(
    base: BranchName,
    maxBytes: number,
    options?: GitWorkspaceOptions,
  ): string {
    return this.shell
      .capture(`git diff ${shellQuote(`origin/${base.getValue()}...HEAD`)}`, {
        cwd: cwdOf(options),
      })
      .slice(0, maxBytes);
  }

  diffWorkingTreeAgainst(
    base: BranchName,
    options?: GitWorkspaceOptions,
  ): string {
    const cwd = cwdOf(options);
    this.shell.run("git add -N .", { cwd });
    return this.shell.capture(
      `git diff --merge-base ${shellQuote(`origin/${base.getValue()}`)}`,
      { cwd, trim: false },
    );
  }

  changedFiles(base: BranchName, options?: GitWorkspaceOptions): string[] {
    return this.shell
      .capture(
        `git diff --name-only --no-renames ${shellQuote(`origin/${base.getValue()}...HEAD`)}`,
        { cwd: cwdOf(options) },
      )
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
  }

  fetchBase(base: BranchName, options?: GitWorkspaceOptions): void {
    this.shell.run(`git fetch origin ${shellQuote(base.getValue())}`, {
      cwd: cwdOf(options),
    });
  }

  diffLastCommit(maxBytes: number, options?: GitWorkspaceOptions): string {
    return this.shell
      .capture("git diff HEAD~1 HEAD", { cwd: cwdOf(options) })
      .slice(0, maxBytes);
  }

  changedFilesInLastCommit(options?: GitWorkspaceOptions): string[] {
    return this.shell
      .capture("git diff --name-only HEAD~1 HEAD", { cwd: cwdOf(options) })
      .split("\n")
      .map((f) => f.trim())
      .filter(Boolean);
  }

  conflictedFiles(options?: GitWorkspaceOptions): string[] {
    return this.shell
      .capture("git diff --name-only --diff-filter=U", { cwd: cwdOf(options) })
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
  }

  numstatAgainst(base: BranchName, options?: GitWorkspaceOptions): string {
    return this.shell.capture(
      `git diff --numstat ${shellQuote(`origin/${base.getValue()}...HEAD`)}`,
      { cwd: cwdOf(options) },
    );
  }

  hasUncommittedChanges(options?: GitWorkspaceOptions): boolean {
    return (
      this.shell
        .capture("git status --porcelain", { cwd: cwdOf(options) })
        .trim() !== ""
    );
  }

  headSha(options?: GitWorkspaceOptions): CommitSha {
    return CommitSha.of(
      this.shell.capture("git rev-parse HEAD", { cwd: cwdOf(options) }).trim(),
    );
  }

  checkoutCommit(
    commit: CommitSha,
    branch?: BranchName | string | null,
    options?: GitWorkspaceOptions,
  ): void {
    const sha = commit.getValue();
    if (!commit.isValid())
      throw new AppError(
        ErrorCode.ValidationError,
        `Invalid commit SHA: ${sha}`,
      );
    const branchVal = branch instanceof BranchName ? branch.getValue() : branch;
    const cmd = branchVal
      ? `git checkout -B ${shellQuote(branchVal)} ${shellQuote(sha)}`
      : `git checkout --detach ${shellQuote(sha)}`;
    this.shell.run(cmd, { cwd: cwdOf(options) });
  }

  remoteBranchSha(
    branch: BranchName,
    options?: GitWorkspaceOptions,
  ): CommitSha | null {
    try {
      const raw = this.shell
        .capture(
          `git rev-parse --verify --quiet ${shellQuote(`refs/remotes/origin/${branch.getValue()}`)}`,
          { cwd: cwdOf(options) },
        )
        .trim();
      const sha = CommitSha.of(raw);
      return sha.isValid() ? sha : null;
    } catch {
      return null;
    }
  }

  exportPatch(
    base: CommitSha,
    options?: GitWorkspaceOptions,
  ): PatchArtifactDto {
    const baseSha = base.getValue();
    if (!base.isValid())
      throw new AppError(
        ErrorCode.ValidationError,
        `Invalid base commit SHA: ${baseSha}`,
      );
    const cwd = cwdOf(options);
    const q = shellQuote(baseSha);
    // 新規（未追跡）ファイルも差分に含めるため intent-to-add を行う。
    this.shell.run("git add -N .", { cwd });
    const patch = this.shell.capture(`git diff --binary --full-index ${q}`, {
      cwd,
      trim: false,
    });
    const raw = this.shell.capture(`git diff --raw --no-renames -z ${q}`, {
      cwd,
      trim: false,
    });
    const { changedFiles, modeChanges } = parseRawDiff(raw);
    return {
      baseSha: base,
      patch: new TextVo(patch),
      changedFiles: changedFiles.map((f) => new TextVo(f)),
      modeChanges,
    };
  }

  listChangedAndWorkingTreeFiles(
    base: BranchName,
    options?: GitWorkspaceInspectionOptions,
  ): string[] {
    const baseVal = base.getValue().trim();
    if (!baseVal)
      throw new AppError(
        ErrorCode.ValidationError,
        "Invalid base branch name.",
      );
    let headRef = "HEAD";
    if (options?.head !== undefined && options.head !== null) {
      if (!options.head.isValid()) {
        throw new AppError(
          ErrorCode.ValidationError,
          `Invalid head commit SHA: ${options.head.getValue()}`,
        );
      }
      headRef = options.head.getValue();
    }
    const cwd = cwdOf(options);
    if (this.remoteBranchSha(base, options) === null) {
      this.fetchBase(base, options);
    }
    const diffRaw = this.shell.capture(
      `git diff --name-only --no-renames -z ${shellQuote(`origin/${baseVal}...${headRef}`)}`,
      { cwd, trim: false },
    );
    const specs = options?.statusPathspecs ?? [];
    const specSuffix =
      specs.length > 0
        ? ` -- ${specs.map((s) => shellQuote(s)).join(" ")}`
        : "";
    const statusRaw = this.shell.capture(
      `git status --porcelain -z --ignored -uall${specSuffix}`,
      { cwd, trim: false },
    );
    const paths = new Set<string>();
    const diffParts = diffRaw.includes("\0")
      ? diffRaw.split("\0")
      : diffRaw.split("\n");
    for (const part of diffParts) {
      const cleaned = unquoteGitPath(part.trim());
      if (cleaned) paths.add(cleaned);
    }
    for (const p of parsePorcelainPaths(statusRaw)) {
      if (p) paths.add(p);
    }
    return [...paths];
  }
}

function parsePorcelainPaths(statusRaw: string): string[] {
  const out: string[] = [];
  if (statusRaw.includes("\0")) {
    const tokens = statusRaw.split("\0");
    for (let i = 0; i < tokens.length; i += 1) {
      const entry = tokens[i] ?? "";
      if (!entry) continue;
      const m =
        /^(?:\?\?|!!|[MADRCUT?! ]{2}) (.+)$/.exec(entry) ??
        /^(?:\?\?|!!|[MADRCUT?!]{1,2})\s+(.+)$/.exec(entry);
      if (!m) continue;
      const status = entry.slice(0, 2);
      if (m[1]) out.push(unquoteGitPath(m[1]));
      if (
        status[0] === "R" ||
        status[0] === "C" ||
        status[1] === "R" ||
        status[1] === "C"
      ) {
        const orig = tokens[i + 1] ?? "";
        if (orig) out.push(unquoteGitPath(orig));
        i += 1;
      }
    }
    return out;
  }
  for (const rawLine of statusRaw.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const m = /^(?:\?\?|!!|[MADRCUT?!]{1,2})\s+(.+)$/.exec(trimmed);
    if (!m?.[1]) continue;
    const rest = m[1];
    const statusHead = trimmed.split(/\s+/)[0] ?? "";
    if (
      (statusHead.includes("R") || statusHead.includes("C")) &&
      rest.includes(" -> ")
    ) {
      const arrow = rest.indexOf(" -> ");
      out.push(unquoteGitPath(rest.slice(0, arrow)));
      out.push(unquoteGitPath(rest.slice(arrow + 4)));
    } else {
      out.push(unquoteGitPath(rest));
    }
  }
  return out;
}

/** `git diff --raw -z` 出力（`:old new oldSha newSha status\0path\0`）を解析する。 */
function parseRawDiff(raw: string): {
  changedFiles: string[];
  modeChanges: PatchModeChangeDto[];
} {
  const changedFiles: string[] = [];
  const modeChanges: PatchModeChangeDto[] = [];
  const parts = raw.split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = /^:(\d+) (\d+) /.exec(parts[i] ?? "");
    const path = parts[i + 1];
    if (!meta || !path) continue;
    const [, oldMode, newMode] = meta as unknown as [string, string, string];
    changedFiles.push(path);
    // モード変更に加え、シンボリックリンク(120000)・サブモジュール(160000)が関与する変更も記録する。
    if (
      oldMode !== newMode ||
      SPECIAL_MODES.has(oldMode) ||
      SPECIAL_MODES.has(newMode)
    )
      modeChanges.push({
        path: new TextVo(path),
        oldMode: new TextVo(oldMode),
        newMode: new TextVo(newMode),
      });
  }
  return { changedFiles, modeChanges };
}
