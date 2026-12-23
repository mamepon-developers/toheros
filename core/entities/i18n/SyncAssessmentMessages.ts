import { LABEL_STATUS_READY } from "../constants/LabelsConst.ts";
import type { SyncParentAssessmentDto } from "../dto/SyncParentAssessmentDto.ts";
import type { SupportedLocale } from "./Locale.ts";

interface SyncAssessmentLocaleMessages {
  readonly tableHeader: string;
  readonly versionHeading: string;
  readonly nextAction: (aiLabel: string) => string;
}

const SYNC_ASSESSMENT_MESSAGES: Record<
  SupportedLocale,
  SyncAssessmentLocaleMessages
> = {
  ja: {
    tableHeader: "| 初期 Impact | 初期 Severity | 次のアクション（人間） |",
    versionHeading: "**バージョン影響度 (SemVer)**",
    nextAction: (aiLabel): string =>
      `仕様を確認・編集し、AIに自動実装させる場合は **\`${aiLabel}\`** と **\`${LABEL_STATUS_READY}\`** ラベルの両方を付与してください（人間が実装する場合は \`${aiLabel}\` ラベルなしで進めます）`,
  },
  en: {
    tableHeader: "| Initial Impact | Initial Severity | Next Action (Human) |",
    versionHeading: "**Version impact (SemVer)**",
    nextAction: (aiLabel): string =>
      `Review and edit the specification, then add both **\`${aiLabel}\`** and **\`${LABEL_STATUS_READY}\`** labels for autonomous AI implementation (omit \`${aiLabel}\` if a human will implement it)`,
  },
  "zh-CN": {
    tableHeader: "| 初始 Impact | 初始 Severity | 下一步操作（人工） |",
    versionHeading: "**Version impact (SemVer)**",
    nextAction: (aiLabel): string =>
      `请确认并编辑规格；如需由 AI 自主实现，请同时添加 **\`${aiLabel}\`** 和 **\`${LABEL_STATUS_READY}\`** 标签（如由人工实现，则无需添加 \`${aiLabel}\` 标签）`,
  },
  "zh-TW": {
    tableHeader: "| 初始 Impact | 初始 Severity | 下一步（人工） |",
    versionHeading: "**Version impact (SemVer)**",
    nextAction: (aiLabel): string =>
      `請確認並編輯規格；若要由 AI 自主實作，請同時附加 **\`${aiLabel}\`** 與 **\`${LABEL_STATUS_READY}\`** 標籤（若由人工實作，請勿附加 \`${aiLabel}\` 標籤）`,
  },
  es: {
    tableHeader:
      "| Impact inicial | Severity inicial | Siguiente acción (humano) |",
    versionHeading: "**Version impact (SemVer)**",
    nextAction: (aiLabel): string =>
      `Revisa y edita la especificación y, para la implementación autónoma por IA, añade las etiquetas **\`${aiLabel}\`** y **\`${LABEL_STATUS_READY}\`** (omite \`${aiLabel}\` si la implementará un humano)`,
  },
  fr: {
    tableHeader:
      "| Impact initial | Severity initiale | Prochaine action (humain) |",
    versionHeading: "**Version impact (SemVer)**",
    nextAction: (aiLabel): string =>
      `Relisez et modifiez la spécification, puis ajoutez les labels **\`${aiLabel}\`** et **\`${LABEL_STATUS_READY}\`** pour une implémentation autonome par l'IA (omettez \`${aiLabel}\` si un humain l'implémente)`,
  },
  de: {
    tableHeader:
      "| Initialer Impact | Initiale Severity | Nächste Aktion (Mensch) |",
    versionHeading: "**Version impact (SemVer)**",
    nextAction: (aiLabel): string =>
      `Prüfen und bearbeiten Sie die Spezifikation und setzen Sie für die autonome KI-Implementierung die beiden Labels **\`${aiLabel}\`** und **\`${LABEL_STATUS_READY}\`** (lassen Sie \`${aiLabel}\` weg, wenn ein Mensch implementiert)`,
  },
  ko: {
    tableHeader: "| 초기 Impact | 초기 Severity | 다음 조치 (사람) |",
    versionHeading: "**Version impact (SemVer)**",
    nextAction: (aiLabel): string =>
      `사양을 확인·편집한 후, AI가 자율 구현하도록 하려면 **\`${aiLabel}\`** 과 **\`${LABEL_STATUS_READY}\`** 라벨을 모두 부착하세요 (사람이 구현하는 경우 \`${aiLabel}\` 라벨 없이 진행합니다)`,
  },
  pt: {
    tableHeader:
      "| Impact inicial | Severity inicial | Próxima ação (humano) |",
    versionHeading: "**Version impact (SemVer)**",
    nextAction: (aiLabel): string =>
      `Revise e edite a especificação e, para implementação autônoma por IA, adicione os rótulos **\`${aiLabel}\`** e **\`${LABEL_STATUS_READY}\`** (omita \`${aiLabel}\` se um humano for implementá-la)`,
  },
};

/** 同期子 Issue に表示する、親のリスク評価表とバージョン行を生成する。 */
export function renderSyncAssessmentBlock(input: {
  readonly assessment: SyncParentAssessmentDto;
  readonly aiLabel: string;
  readonly locale: SupportedLocale;
}): string {
  const { impact, severity, versionBump } = input.assessment;
  const msg = SYNC_ASSESSMENT_MESSAGES[input.locale];
  return [
    msg.tableHeader,
    "| :---: | :---: | :--- |",
    `| **${impact?.getValue() ?? "-"}** | **${severity?.getValue() ?? "-"}** | ${msg.nextAction(input.aiLabel)} |`,
    "",
    `${msg.versionHeading}: \`${versionBump?.toLabel() ?? "-"}\``,
  ].join("\n");
}
