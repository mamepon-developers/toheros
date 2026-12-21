import { inject, injectable } from "inversify";
import {
  GITHUB_MAX_PER_PAGE,
  MAX_BOARD_ITEMS_PAGES,
  PROJECT_V2_FIELDS_QUERY_LIMIT,
  REPO_PROJECTS_V2_QUERY_LIMIT,
} from "../../../core/entities/constants/index.ts";
import type {
  ClientAddBoardItemResultDto,
  ClientBoardDto,
  ClientBoardFieldOptionDto,
  ClientEnsureSingleSelectOptionInputDto,
  ClientResolveBoardInputDto,
  ClientUpdateSingleSelectFieldInputDto,
} from "../../../core/entities/dto/index.ts";
import { AppError, ErrorCode } from "../../../core/entities/errors/index.ts";
import {
  type IGitHubHttpClient,
  type ILogger,
  Logger,
} from "../../../core/entities/utility/index.ts";
import {
  CountVo,
  FlagVo,
  TextVo,
  TitleVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientBoardApi } from "../interfaces/IClientBoardApi.ts";

type ProjectV2Node = {
  id: string;
  number: number;
  closed?: boolean;
  fields: {
    nodes: Array<{
      id?: string;
      name?: string;
      options?: Array<{ id?: string; name?: string; color?: string }>;
    } | null>;
  };
};

const normKey = (s: string): string => s.toLowerCase().replace(/[\s_-]+/g, "");

const BOARD_FRAGMENT = `id number closed fields(first: ${PROJECT_V2_FIELDS_QUERY_LIMIT}) { nodes { ... on ProjectV2SingleSelectField { id name options { id name color } } } }`;

const toBoardDto = (node: ProjectV2Node): ClientBoardDto => ({
  id: new TextVo(node.id),
  number: new CountVo(node.number),
  fields: (node.fields?.nodes ?? [])
    .filter((f): f is NonNullable<typeof f> & { id: string; name: string } =>
      Boolean(f?.id && f?.name),
    )
    .map((f) => ({
      id: new TextVo(f.id),
      name: new TitleVo(f.name),
      options: (f.options ?? [])
        .filter((o): o is { id: string; name: string; color?: string } =>
          Boolean(o?.id && o?.name),
        )
        .map((o) => ({
          id: new TextVo(o.id),
          name: new TitleVo(o.name),
          ...(o.color ? { color: new TextVo(o.color) } : {}),
        })),
    })),
});

@injectable()
export class GitHubProjectBoardApi implements IClientBoardApi {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
    @inject(DI_TYPES.Logger)
    private readonly logger: ILogger = new Logger(),
  ) {}

  async resolveBoard({
    scope,
    projectNumber,
  }: ClientResolveBoardInputDto): Promise<ClientBoardDto | null> {
    const repository = scope.toRepositorySlug(),
      [repoOwner, repoName] = repository.getValue().split("/"),
      target = projectNumber?.getValue() ?? null;
    try {
      const res = await this.http.graphql<{
        repository?: { projectsV2?: { nodes?: Array<ProjectV2Node | null> } };
      }>(
        `query($o: String!, $n: String!) { repository(owner: $o, name: $n) { projectsV2(first: ${REPO_PROJECTS_V2_QUERY_LIMIT}) { nodes { ${BOARD_FRAGMENT} } } } }`,
        { o: repoOwner, n: repoName },
      );
      const open = (res?.repository?.projectsV2?.nodes ?? []).filter(
        (p): p is ProjectV2Node => Boolean(p && !p.closed),
      );
      if (target) {
        const hit = open.find((p) => p.number === target);
        return hit ? toBoardDto(hit) : null;
      }
      if (open.length > 0) return toBoardDto(open[0]);
    } catch {
      /* repository.projectsV2 取得失敗時はボード未解決とする（Organization 共有ボードへはフォールバックしない） */
    }
    return null;
  }

  async findItemId(boardId: TextVo, contentId: TextVo): Promise<TextVo | null> {
    const boardIdStr = boardId.getValue(),
      contentIdStr = contentId.getValue();
    let cursor: string | null = null;
    for (let page = 0; page < MAX_BOARD_ITEMS_PAGES; page++) {
      const q: {
        node?: {
          projectItems?: {
            pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
            nodes?: Array<{
              id?: string;
              isArchived?: boolean;
              project?: { id?: string } | null;
            } | null>;
          };
        } | null;
      } = await this.http.graphql(
        `query($c: ID!, $cur: String) { node(id: $c) { ... on Issue { projectItems(first: ${GITHUB_MAX_PER_PAGE}, after: $cur, includeArchived: true) { pageInfo { hasNextPage endCursor } nodes { id isArchived project { id } } } } } }`,
        { c: contentIdStr, cur: cursor },
      );
      const hit = (q?.node?.projectItems?.nodes ?? []).find(
        (n) => Boolean(n?.id) && n?.project?.id === boardIdStr,
      );
      if (hit?.id) {
        if (hit.isArchived)
          await this.http
            .graphql(
              `mutation($projectId: ID!, $itemId: ID!) { unarchiveProjectV2Item(input: { projectId: $projectId, itemId: $itemId }) { item { id } } }`,
              { projectId: boardIdStr, itemId: hit.id },
            )
            .catch((err) =>
              this.logger.warn(
                `[GitHubProjectBoardApi] unarchiveProjectV2Item failed (project=${boardIdStr}, item=${hit.id}): ${String(err)}`,
                {
                  error: new AppError(
                    err instanceof AppError
                      ? err.code
                      : ErrorCode.ExternalServiceError,
                    err instanceof Error ? err.message : String(err),
                    { cause: err },
                  ),
                },
              ),
            );
        return new TextVo(hit.id);
      }
      if (
        !q?.node?.projectItems?.pageInfo?.hasNextPage ||
        !q.node.projectItems.pageInfo.endCursor
      )
        break;
      cursor = q.node.projectItems.pageInfo.endCursor;
    }
    return null;
  }

  async addItem(
    boardId: TextVo,
    contentId: TextVo,
  ): Promise<ClientAddBoardItemResultDto> {
    try {
      const itemId = (
        await this.http.graphql<{
          addProjectV2ItemById: { item: { id: string } };
        }>(
          `mutation($p: ID!, $c: ID!) { addProjectV2ItemById(input: { projectId: $p, contentId: $c }) { item { id } } }`,
          { p: boardId.getValue(), c: contentId.getValue() },
        )
      ).addProjectV2ItemById.item.id;
      return {
        added: new FlagVo(true),
        itemId: new TextVo(itemId),
        conflictReason: null,
      };
    } catch (err) {
      if (/already exists/i.test(String(err)))
        return {
          added: new FlagVo(false),
          itemId: null,
          conflictReason: new TextVo(
            err instanceof Error ? err.message : String(err),
          ),
        };
      throw err;
    }
  }

  async updateSingleSelectField({
    boardId,
    itemId,
    fieldId,
    optionId,
  }: ClientUpdateSingleSelectFieldInputDto): Promise<void> {
    await this.http.graphql(
      `mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) { updateProjectV2ItemFieldValue(input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: { singleSelectOptionId: $optionId } }) { projectV2Item { id } } }`,
      {
        projectId: boardId.getValue(),
        itemId: itemId.getValue(),
        fieldId: fieldId.getValue(),
        optionId: optionId.getValue(),
      },
    );
  }

  async ensureSingleSelectOption({
    fieldId,
    optionName,
    color,
    description,
  }: ClientEnsureSingleSelectOptionInputDto): Promise<ClientBoardFieldOptionDto | null> {
    const fieldIdStr = fieldId.getValue(),
      targetName = optionName.getValue(),
      targetKey = normKey(targetName),
      targetColor = color.getValue().trim().toUpperCase(),
      targetDesc = description?.getValue() ?? "";
    const current = await this.http.graphql<{
      node?: {
        id?: string;
        options?: Array<{
          id?: string;
          name?: string;
          color?: string;
          description?: string;
        }>;
      } | null;
    }>(
      `query($id: ID!) { node(id: $id) { ... on ProjectV2SingleSelectField { id options { id name color description } } } }`,
      { id: fieldIdStr },
    );
    const existing = (current?.node?.options ?? []).filter(
      (
        o,
      ): o is {
        id: string;
        name: string;
        color?: string;
        description?: string;
      } => Boolean(o?.id && o?.name),
    );
    const matched = existing.find((o) => normKey(o.name) === targetKey);
    if (matched && String(matched.color ?? "").toUpperCase() === targetColor) {
      return {
        id: new TextVo(matched.id),
        name: new TitleVo(matched.name),
        color: new TextVo(targetColor),
      };
    }
    const nextOptions = matched
      ? existing.map((o) =>
          normKey(o.name) === targetKey
            ? {
                id: o.id,
                name: o.name,
                color: targetColor,
                description: targetDesc || o.description || "",
              }
            : {
                id: o.id,
                name: o.name,
                color: o.color || "GRAY",
                description: o.description || "",
              },
        )
      : [
          ...existing.map((o) => ({
            id: o.id,
            name: o.name,
            color: o.color || "GRAY",
            description: o.description || "",
          })),
          {
            name: targetName,
            color: targetColor,
            description: targetDesc,
          },
        ];
    const updated = await this.http.graphql<{
      updateProjectV2Field?: {
        projectV2Field?: {
          options?: Array<{ id?: string; name?: string; color?: string }>;
        } | null;
      } | null;
    }>(
      `mutation($fieldId: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]) { updateProjectV2Field(input: { fieldId: $fieldId, singleSelectOptions: $options }) { projectV2Field { ... on ProjectV2SingleSelectField { id options { id name color } } } } }`,
      { fieldId: fieldIdStr, options: nextOptions },
    );
    const resolved = (
      updated?.updateProjectV2Field?.projectV2Field?.options ?? []
    ).find(
      (o) => Boolean(o?.id && o?.name) && normKey(o.name ?? "") === targetKey,
    );
    if (!resolved?.id || !resolved?.name) return null;
    return {
      id: new TextVo(resolved.id),
      name: new TitleVo(resolved.name),
      ...(resolved.color ? { color: new TextVo(resolved.color) } : {}),
    };
  }
}
