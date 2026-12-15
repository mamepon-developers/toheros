/** 実行環境（環境変数）の読み取りを 1 か所に集約する。外部依存を持たない。 */
export type RunEnv = Readonly<Record<string, string | undefined>>;

export interface IRunContext {
  /** 環境変数を読む。未設定・空文字は fallback（既定 undefined）を返す。 */
  get(name: string): string | undefined;
  get(name: string, fallback: string): string;
  /** 実行 ID（GITHUB_RUN_ID）。 */
  runId(): string | undefined;
  /** イベント名（GITHUB_EVENT_NAME）。 */
  eventName(): string | undefined;
  /** イベントペイロードのパス（GITHUB_EVENT_PATH）。 */
  eventPath(): string | undefined;
  /** ワークスペースのパス（GITHUB_WORKSPACE）。 */
  workspacePath(): string | undefined;
  /** 出力ファイルのパス（GITHUB_OUTPUT）。 */
  outputFilePath(): string | undefined;
}

export class RunContext implements IRunContext {
  constructor(private readonly env: RunEnv = process.env) {}

  get(name: string): string | undefined;
  get(name: string, fallback: string): string;
  get(name: string, fallback?: string): string | undefined {
    const v = this.env[name];
    return v ? v : fallback;
  }
  runId(): string | undefined {
    return this.get("GITHUB_RUN_ID");
  }
  eventName(): string | undefined {
    return this.get("GITHUB_EVENT_NAME");
  }
  eventPath(): string | undefined {
    return this.get("GITHUB_EVENT_PATH");
  }
  workspacePath(): string | undefined {
    return this.get("GITHUB_WORKSPACE");
  }
  outputFilePath(): string | undefined {
    return this.get("GITHUB_OUTPUT");
  }
}
