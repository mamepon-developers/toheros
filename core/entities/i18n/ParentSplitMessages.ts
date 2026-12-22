import { SPEC_GENERATED_MARKER } from "../constants/WorkflowDefaultsConst.ts";
import type { SupportedLocale } from "./Locale.ts";

export interface ParentSplitLocaleMessages {
  /** 親本文へ追記する子 Issue 一覧の見出し */
  readonly parentSectionHeading: string;
  readonly emptyUnitsWaitReason: (aiLabel: string) => string;
  readonly splitCompleteComment: (createdCount: number, list: string) => string;
  readonly splitErrorWaitReason: (log: string, partial: string) => string;
  readonly childIssueBody: (input: {
    readonly parentRef: string;
    readonly title: string;
    readonly content: string;
  }) => string;
}

/** 仕様策定済みと誤認されないよう、入力に含まれる仕様生成マーカーは取り除く。 */
function childIssueBody(
  parentHeading: string,
  contentHeading: string,
): ParentSplitLocaleMessages["childIssueBody"] {
  return ({ parentRef, title, content }): string =>
    `## ${parentHeading}\n${parentRef.trim()}\n\n## ${contentHeading}\n${content.trim() || title.trim()}`.replaceAll(
      SPEC_GENERATED_MARKER,
      "",
    );
}

const PARENT_SPLIT_MESSAGES: Readonly<
  Record<SupportedLocale, ParentSplitLocaleMessages>
> = {
  ja: {
    parentSectionHeading: "## 分割して作成した子 Issue",
    emptyUnitsWaitReason: (aiLabel): string =>
      `親 Issue 本文から分割単位を検出できなかったため（0 件）、停止しました。\n\n本文に \`##\` 見出しか未完了のチェックリスト（\`- [ ]\`）を追記したうえで、\`status:projectgroup\` と \`${aiLabel}\` ラベルを付け直してください。`,
    splitCompleteComment: (count, list): string =>
      `🔄 **親 Issue の分割が完了しました（${count} 件を作成）**:\n\n${list}`,
    splitErrorWaitReason: (log, partial): string =>
      `親 Issue の分割中にエラーが発生しました${log}。${partial}`,
    childIssueBody: childIssueBody("親 Issue", "分割単位の内容"),
  },
  en: {
    parentSectionHeading: "## Child Issues Created by Split",
    emptyUnitsWaitReason: (aiLabel): string =>
      `Stopped because no split units (0) were found in the parent Issue body.\n\nPlease add \`##\` headings or an unchecked checklist (\`- [ ]\`) to the body, then re-apply the \`status:projectgroup\` and \`${aiLabel}\` labels.`,
    splitCompleteComment: (count, list): string =>
      `🔄 **Parent Issue split complete (created ${count} issue(s))**:\n\n${list}`,
    splitErrorWaitReason: (log, partial): string =>
      `An error occurred while splitting the parent Issue${log}.${partial}`,
    childIssueBody: childIssueBody("Parent Issue", "Split Unit Details"),
  },
  "zh-CN": {
    parentSectionHeading: "## 拆分创建的子 Issue",
    emptyUnitsWaitReason: (aiLabel): string =>
      `未能从父 Issue 正文中检测到任何拆分单元（0 个），已停止。\n\n请在正文中添加 \`##\` 标题或未完成的任务清单（\`- [ ]\`），然后重新添加 \`status:projectgroup\` 和 \`${aiLabel}\` 标签。`,
    splitCompleteComment: (count, list): string =>
      `🔄 **父 Issue 拆分完成（已创建 ${count} 个）**：\n\n${list}`,
    splitErrorWaitReason: (log, partial): string =>
      `拆分父 Issue 时发生错误${log}。${partial}`,
    childIssueBody: childIssueBody("父 Issue", "拆分单元内容"),
  },
  "zh-TW": {
    parentSectionHeading: "## 拆分建立的子 Issue",
    emptyUnitsWaitReason: (aiLabel): string =>
      `無法從父 Issue 內文中偵測到任何拆分單元（0 個），已停止。\n\n請在內文中新增 \`##\` 標題或未完成的核取清單（\`- [ ]\`），然後重新加上 \`status:projectgroup\` 與 \`${aiLabel}\` 標籤。`,
    splitCompleteComment: (count, list): string =>
      `🔄 **父 Issue 拆分完成（已建立 ${count} 個）**：\n\n${list}`,
    splitErrorWaitReason: (log, partial): string =>
      `拆分父 Issue 時發生錯誤${log}。${partial}`,
    childIssueBody: childIssueBody("父 Issue", "拆分單元內容"),
  },
  es: {
    parentSectionHeading: "## Issues secundarios creados por división",
    emptyUnitsWaitReason: (aiLabel): string =>
      `Se ha detenido porque no se encontraron unidades de división (0) en el cuerpo del Issue principal.\n\nAñada encabezados \`##\` o una lista de tareas sin completar (\`- [ ]\`) al cuerpo y vuelva a aplicar las etiquetas \`status:projectgroup\` y \`${aiLabel}\`.`,
    splitCompleteComment: (count, list): string =>
      `🔄 **División del Issue principal completada (${count} Issue(s) creado(s))**:\n\n${list}`,
    splitErrorWaitReason: (log, partial): string =>
      `Se produjo un error al dividir el Issue principal${log}.${partial}`,
    childIssueBody: childIssueBody(
      "Issue principal",
      "Contenido de la unidad de división",
    ),
  },
  fr: {
    parentSectionHeading: "## Issues enfants créées par découpage",
    emptyUnitsWaitReason: (aiLabel): string =>
      `Arrêt : aucune unité de découpage (0) n'a été trouvée dans le corps de l'Issue parente.\n\nAjoutez des titres \`##\` ou une liste de tâches non cochées (\`- [ ]\`) au corps, puis réappliquez les labels \`status:projectgroup\` et \`${aiLabel}\`.`,
    splitCompleteComment: (count, list): string =>
      `🔄 **Découpage de l'Issue parente terminé (${count} Issue(s) créée(s))** :\n\n${list}`,
    splitErrorWaitReason: (log, partial): string =>
      `Une erreur s'est produite lors du découpage de l'Issue parente${log}.${partial}`,
    childIssueBody: childIssueBody(
      "Issue parente",
      "Contenu de l'unité de découpage",
    ),
  },
  de: {
    parentSectionHeading: "## Durch Aufteilung erstellte untergeordnete Issues",
    emptyUnitsWaitReason: (aiLabel): string =>
      `Angehalten, da im Text des übergeordneten Issues keine Aufteilungseinheiten (0) gefunden wurden.\n\nBitte ergänzen Sie den Text um \`##\`-Überschriften oder eine offene Checkliste (\`- [ ]\`) und vergeben Sie anschließend die Labels \`status:projectgroup\` und \`${aiLabel}\` erneut.`,
    splitCompleteComment: (count, list): string =>
      `🔄 **Aufteilung des übergeordneten Issues abgeschlossen (${count} Issue(s) erstellt)**:\n\n${list}`,
    splitErrorWaitReason: (log, partial): string =>
      `Beim Aufteilen des übergeordneten Issues ist ein Fehler aufgetreten${log}.${partial}`,
    childIssueBody: childIssueBody(
      "Übergeordnetes Issue",
      "Inhalt der Aufteilungseinheit",
    ),
  },
  ko: {
    parentSectionHeading: "## 분할하여 생성한 하위 Issue",
    emptyUnitsWaitReason: (aiLabel): string =>
      `상위 Issue 본문에서 분할 단위를 찾지 못해(0건) 중단했습니다.\n\n본문에 \`##\` 제목이나 완료되지 않은 체크리스트(\`- [ ]\`)를 추가한 뒤 \`status:projectgroup\` 및 \`${aiLabel}\` 라벨을 다시 지정해 주세요.`,
    splitCompleteComment: (count, list): string =>
      `🔄 **상위 Issue 분할 완료(${count}건 생성)**:\n\n${list}`,
    splitErrorWaitReason: (log, partial): string =>
      `상위 Issue 분할 중 오류가 발생했습니다${log}.${partial}`,
    childIssueBody: childIssueBody("상위 Issue", "분할 단위 내용"),
  },
  pt: {
    parentSectionHeading: "## Issues filhas criadas pela divisão",
    emptyUnitsWaitReason: (aiLabel): string =>
      `Interrompido porque nenhuma unidade de divisão (0) foi encontrada no corpo da Issue pai.\n\nAdicione títulos \`##\` ou uma lista de tarefas não concluídas (\`- [ ]\`) ao corpo e aplique novamente os rótulos \`status:projectgroup\` e \`${aiLabel}\`.`,
    splitCompleteComment: (count, list): string =>
      `🔄 **Divisão da Issue pai concluída (${count} Issue(s) criada(s))**:\n\n${list}`,
    splitErrorWaitReason: (log, partial): string =>
      `Ocorreu um erro ao dividir a Issue pai${log}.${partial}`,
    childIssueBody: childIssueBody(
      "Issue pai",
      "Conteúdo da unidade de divisão",
    ),
  },
};

export function getParentSplitMessages(
  locale: SupportedLocale,
): ParentSplitLocaleMessages {
  return PARENT_SPLIT_MESSAGES[locale];
}
