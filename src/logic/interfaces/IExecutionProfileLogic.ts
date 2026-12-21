import type {
  ExecutionProfileDto,
  ImplementProfileInputDto,
  ReviseProfileInputDto,
  TranslateReadmeProfileInputDto,
} from "../../../core/entities/dto/index.ts";

/**
 * Decide ゲートの分類結果・実質リスク・リトライ状況から、後段エージェントの
 * モデル・`--effort`・`--max-turns` を決定論的に導出する純粋ロジック。
 */
export interface IExecutionProfileLogic {
  resolveImplementProfile(input: ImplementProfileInputDto): ExecutionProfileDto;
  resolveReviseProfile(input: ReviseProfileInputDto): ExecutionProfileDto;
  resolveTranslateReadmeProfile(
    input: TranslateReadmeProfileInputDto,
  ): ExecutionProfileDto;
}
