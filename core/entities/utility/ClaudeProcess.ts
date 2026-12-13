import type { ClaudeProcessResultDto } from "../dto/ClaudeInvocationDto.ts";

export type PreparedClaudeAuthEnv = {
  readonly env: NodeJS.ProcessEnv;
  readonly cleanup: () => void;
};

export type ClaudeProcessRunOptions = {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly inheritStdio: boolean;
};

export type ClaudeProcessRunnerFn = (
  command: string,
  args: readonly string[],
  options: ClaudeProcessRunOptions,
) => Promise<ClaudeProcessResultDto>;

/** Lazily prepares the Claude Code CLI (install / PATH) right before the first invocation. */
export type ClaudeCliSetupFn = () => void;
