import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inject, injectable } from "inversify";
import type {
  PatchArtifactDto,
  RebaseResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  type IShellExecutor,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import type { BranchName } from "../../../core/entities/vo/index.ts";
import { CommitSha, FlagVo, TextVo } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type {
  ApplyVerifiedOptions,
  GitPublisherOptions,
  GitPushOptions,
  IGitPublisher,
} from "../interfaces/IGitPublisher.ts";

const DEFAULT_MESSAGE = "chore: apply verified patch";
const cwdOf = (options?: GitPublisherOptions): string | undefined =>
  options?.cwd instanceof TextVo ? options.cwd.getValue() : options?.cwd;

/** shell ベースの IGitPublisher 実装。 */
@injectable()
export class GitPublisher implements IGitPublisher {
  constructor(
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
  ) {}

  applyVerified(
    patch: PatchArtifactDto,
    expectedBase: CommitSha,
    options?: ApplyVerifiedOptions,
  ): CommitSha {
    const cwd = cwdOf(options);
    if (!expectedBase.isValid())
      throw new Error(`Invalid expected base SHA: ${expectedBase.getValue()}`);
    const head = this.shell.capture("git rev-parse HEAD", { cwd }).trim();
    if (head.toLowerCase() !== expectedBase.getValue())
      throw new Error(
        `HEAD (${head}) does not match expected base (${expectedBase.getValue()})`,
      );
    const dir = mkdtempSync(join(tmpdir(), "toheros-patch-"));
    try {
      const file = join(dir, "apply.patch");
      writeFileSync(file, patch.patch.getValue());
      const q = shellQuote(file);
      this.shell.run(`git apply --check ${q}`, { cwd });
      this.shell.run(`git apply --index ${q}`, { cwd });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const msg = options?.message ?? DEFAULT_MESSAGE;
    const author = options?.author;
    const identity = author
      ? `git config user.name ${shellQuote(author.name.getValue())} && git config user.email ${shellQuote(author.email.getValue())} && `
      : "";
    this.shell.run(`${identity}git commit -m ${shellQuote(msg)}`, { cwd });
    return CommitSha.of(
      this.shell.capture("git rev-parse HEAD", { cwd }).trim(),
    );
  }

  push(
    branch: BranchName,
    expectedRemote: CommitSha | null,
    options?: GitPushOptions,
  ): void {
    const name = branch.getValue();
    const ref = shellQuote(name);
    let lease = "";
    if (expectedRemote) {
      if (!expectedRemote.isValid())
        throw new Error(
          `Invalid expected remote SHA: ${expectedRemote.getValue()}`,
        );
      lease = ` ${shellQuote(`--force-with-lease=${name}:${expectedRemote.getValue()}`)}`;
    } else if (options?.expectNewBranch) {
      lease = ` ${shellQuote(`--force-with-lease=${name}:`)}`;
    }
    this.shell.run(`git push${lease} origin ${ref}`, { cwd: cwdOf(options) });
  }

  rebaseOnto(
    base: BranchName,
    branch: BranchName,
    options?: GitPublisherOptions,
  ): RebaseResultDto {
    const cwd = cwdOf(options);
    let clean = true;
    try {
      this.shell.run(`git rebase ${shellQuote(`origin/${base.getValue()}`)}`, {
        cwd,
      });
    } catch {
      clean = false;
    }
    if (clean)
      return {
        branch,
        headSha: CommitSha.of(
          this.shell.capture("git rev-parse HEAD", { cwd }).trim(),
        ),
        rebased: new FlagVo(true),
        conflictedFiles: [],
      };
    const conflictedFiles = this.shell
      .capture("git diff --name-only --diff-filter=U", { cwd })
      .split("\n")
      .map((f) => f.trim())
      .filter(Boolean)
      .map((f) => new TextVo(f));
    try {
      this.shell.run("git rebase --abort", { cwd });
    } catch {
      /* ignore */
    }
    return {
      branch,
      headSha: CommitSha.of(
        this.shell.capture("git rev-parse HEAD", { cwd }).trim(),
      ),
      rebased: new FlagVo(false),
      conflictedFiles,
    };
  }
}
