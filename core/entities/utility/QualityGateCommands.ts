import { RepoCommandsVo } from "../vo/index.ts";

/**
 * 実装・修正・Gate 2 監査フェーズ（Implement / ImplementThink / RevisePr / EvaluateGate）用のコマンド設定を返す。
 * `test` は CI（`workflow_run` → `revise-pr` 自己修復および Gate 3 CI 検証）に委ねるため空にする（空コマンドは `runQualityGates` でスキップされる）。
 * 元のオブジェクトは変更しない。
 */
export const withoutTestCommand = (commands: RepoCommandsVo): RepoCommandsVo =>
  RepoCommandsVo.fromPlain({ ...commands.toPlain(), test: "" });
