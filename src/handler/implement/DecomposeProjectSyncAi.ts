import {
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_NONE,
} from "../../../core/entities/constants/index.ts";
import {
  type ProjectSyncOutputDto,
  parseProjectSyncOutput,
  unwrapParsed,
} from "../../../core/entities/dto/index.ts";
import { buildClaudeUsageContext } from "../../../core/entities/utility/index.ts";
import type { IssueNumber } from "../../../core/entities/vo/index.ts";
import {
  PositiveIntVo,
  TemplateVariablesVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { DecomposeProjectContextDto } from "../interfaces/IDecomposeProjectHandler.ts";

const SYNC_HAIKU_MODEL = "haiku";

const IMPACT_PROMPT = `親 Issue の要件により変更が必要になる子リポジトリを判定してください。仕様の要約や分割は不要です。
対象は次の設定の \`repositories.children\` に登録されたリポジトリのみです。
{{REPO_CONFIG_JSON}}
候補: {{CHILD_REPOSITORIES}}

影響がない場合は \`targets\` を空配列にしてください。要件が曖昧で安全に判定できない場合は \`needs_human_decision: true\` とし、\`decision_reason\` と \`decision_items\`（\`{"category":"scope","question":"...","options":[{"label":"...","description":"..."}],"recommendation":0,"recommendation_reason":"..."}\`、選択肢は 2 件以上）を出力してください。
文章は {{OUTPUT_LANGUAGE}} で書き、次の JSON のみを出力してください。
{"needs_human_decision":false,"decision_reason":"","decision_items":[],"sync_summary":"判定理由の要約","targets":[{"target_repository":"owner/repo","title":"影響の概要"}]}

## 親 Issue タイトル
{{ISSUE_TITLE}}

## 親 Issue 本文
{{ISSUE_BODY}}

## 人間のコメント
{{HUMAN_COMMENTS}}
`;

const SUPPLEMENT_PROMPT = `次の人間のコメントから、親 Issue 本文を補足・変更する仕様上の決定事項だけを Markdown の箇条書きに整理してください。
親 Issue 本文の繰り返しや要約、見出し、挨拶や進行上の連絡は含めず、コメントにない内容を推測で追加しないでください。同じ論点は新しいコメントを優先します。
起票先が複数の場合は、各項目の対象リポジトリを明記してください。
起票先: {{CHILD_REPOSITORIES}}
文章は {{OUTPUT_LANGUAGE}} で書き、次の JSON のみを出力してください（該当がなければ空文字）。
{"supplement":"- ..."}

## 親 Issue 本文
{{ISSUE_BODY}}

## 人間のコメント
{{HUMAN_COMMENTS}}
`;

/** 影響先が複数の場合に \`project-sync.md\` へ追加する本文維持ルール。 */
export const buildSplitPreservationRules = (
  repositories: readonly string[],
): string => `## 本文の維持ルール（必須）
影響対象の子リポジトリは ${repositories.join(", ")} です。
各 \`overview\` は親 Issue 本文を要約・言い換えせず、記述・表現・構成をなるべく維持したまま、そのリポジトリに関係する仕様だけを抜き出して分割してください。`;

type SyncHaikuInput = {
  readonly claudeRepo: IClaudeRepository;
  readonly config: DecomposeProjectContextDto["config"];
  readonly issueNumber: IssueNumber;
  readonly variables: Readonly<Record<string, string>>;
};

const runHaiku = (
  input: SyncHaikuInput,
  prompt: string,
): Promise<Record<string, unknown>> =>
  input.claudeRepo.runJson({
    prompt: new TextVo(prompt),
    usageContext: buildClaudeUsageContext({
      stage: "Decompose",
      issue: input.issueNumber,
    }),
    tools: new TextVo(CLAUDE_TOOLS_NONE),
    allowedTools: new TextVo(CLAUDE_TOOLS_NONE),
    maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS_TOOLLESS),
    model: new TextVo(SYNC_HAIKU_MODEL),
    oidcConfig: input.config.anthropic?.oidc,
    variables: TemplateVariablesVo.fromPlain({
      ...input.variables,
      OUTPUT_LANGUAGE: input.config.language.getValue(),
    }),
  });

export async function determineSyncImpact(
  input: SyncHaikuInput,
): Promise<ProjectSyncOutputDto> {
  return unwrapParsed(
    parseProjectSyncOutput(await runHaiku(input, IMPACT_PROMPT)),
  );
}

export async function summarizeSyncSupplement(
  input: SyncHaikuInput,
): Promise<string> {
  const { supplement } = await runHaiku(input, SUPPLEMENT_PROMPT);
  if (typeof supplement !== "string")
    throw new Error("Invalid sync supplement response.");
  return supplement.trim();
}
