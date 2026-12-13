import { RepoCommandsVo } from "../vo/index.ts";

/**
 * 実装・修正フェーズ（Implement / ImplementThink / RevisePr）用のコマンド設定を返す。
 * `test` は CI に委ねるため空にする（空コマンドは `runQualityGates` でスキップされる）。
 * 元のオブジェクトは変更しない。
 */
export const withoutTestCommand = (commands: RepoCommandsVo): RepoCommandsVo =>
  RepoCommandsVo.fromPlain({ ...commands.toPlain(), test: "" });
