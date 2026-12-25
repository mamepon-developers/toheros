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

const IMPACT_PROMPT = `Identify which child repositories require changes for the parent Issue requirements. Do not summarize or split specifications.
Only consider repositories registered in \`repositories.children\` in the config below.
{{REPO_CONFIG_JSON}}
Candidates: {{CHILD_REPOSITORIES}}

If no child repository is impacted, return an empty \`targets\` array. If the requirements are too ambiguous to decide safely, set \`needs_human_decision: true\` and provide \`decision_reason\` and \`decision_items\` (\`{"category":"scope","question":"...","options":[{"label":"...","description":"..."}],"recommendation":0,"recommendation_reason":"..."}\` with 2+ options).
Write all prose in {{OUTPUT_LANGUAGE}} and output ONLY the following JSON:
{"needs_human_decision":false,"decision_reason":"","decision_items":[],"sync_summary":"Brief summary of impact decision","targets":[{"target_repository":"owner/repo","title":"Impact summary"}]}

## Parent Issue Title
{{ISSUE_TITLE}}

## Parent Issue Body
{{ISSUE_BODY}}

## Human Comments
{{HUMAN_COMMENTS}}
`;

const SUPPLEMENT_PROMPT = `From the human comments below, extract ONLY specification decisions that supplement or modify the parent Issue body as Markdown bullet points.
Do not repeat or summarize the parent Issue body, do not include headings, greetings, or operational notes, and do not invent details not stated in the comments. Newer comments take precedence on the same point.
If there are multiple target repositories, indicate which repository each bullet applies to.
Target repositories: {{CHILD_REPOSITORIES}}
Write in {{OUTPUT_LANGUAGE}} and output ONLY the following JSON (use an empty string if there are no supplementary spec decisions):
{"supplement":"- ..."}

## Parent Issue Body
{{ISSUE_BODY}}

## Human Comments
{{HUMAN_COMMENTS}}
`;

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
