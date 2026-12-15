import type { CostDashboardResultDto } from "../../../core/entities/dto/index.ts";

/** Issue 番号 -> タイトル（外部入力。出力時に必ずエスケープされる）。 */
export type CostDashboardTitles = ReadonlyMap<number, string>;

export interface ICostDashboardRenderLogic {
  /** 外部依存のない単一 HTML ダッシュボード文字列を生成する。repoSlug 指定時は Issue リンクを付与する。 */
  renderHtml(
    result: CostDashboardResultDto,
    titles?: CostDashboardTitles,
    repoSlug?: string,
  ): string;
  /** Project / 子 Issue / 単体 Issue を 1 行ずつ並べた CSV 文字列を生成する。 */
  renderCsv(
    result: CostDashboardResultDto,
    titles?: CostDashboardTitles,
  ): string;
  /** 集計 DTO をそのままシリアライズした JSON 文字列を生成する。 */
  renderJson(result: CostDashboardResultDto): string;
}
