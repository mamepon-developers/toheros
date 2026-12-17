import { injectable } from "inversify";
import type {
  AppInstallationCheckResultDto,
  CrossRepoDispatchTargetDto,
  ResolveTokenScopeInputDto,
  TokenRepositoriesScopeDto,
  VerifyInstallationReposEvaluationDto,
} from "../../../core/entities/dto/index.ts";
import {
  FlagVo,
  IssueNumber,
  RepositorySlug,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { ITokenScopeLogic } from "../interfaces/ITokenScopeLogic.ts";

const REPO_NAME_RE = /^[A-Za-z0-9_.-]+$/;
const REPO_SLUG_RE = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const POSITIVE_ISSUE_RE = /^[1-9][0-9]*$/;
const DEFAULT_CONFIG_REL = ".github/toheros.config.json";

@injectable()
export class TokenScopeLogic implements ITokenScopeLogic {
  resolveTokenRepositories(
    input: ResolveTokenScopeInputDto,
  ): TokenRepositoriesScopeDto {
    const owner = input.callerOwner.getValue().trim().toLowerCase(),
      full = input.callerRepository.getValue().trim(),
      eventName = input.eventRepoName.getValue().trim(),
      fallbackSelf = full.includes("/") ? (full.split("/")[1] ?? "") : "",
      selfRepo = (eventName || fallbackSelf).trim(),
      explicit = input.explicitRepos
        .getValue()
        .split(/[,\r\n]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      isDefault =
        explicit.length === 0 ||
        (explicit.length === 1 &&
          explicit[0]?.toLowerCase() === selfRepo.toLowerCase()),
      seen = new Set<string>(),
      list: TextVo[] = [],
      add = (name: string): void => {
        if (!name || !REPO_NAME_RE.test(name)) return;
        const key = name.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        list.push(new TextVo(name));
      };

    for (const r of explicit.length > 0 ? explicit : [selfRepo]) add(r);

    const rawJson = input.defaultConfigJson?.getValue() ?? null;
    if (isDefault && owner && rawJson !== null) {
      try {
        const parsed: unknown = JSON.parse(rawJson);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const repos = (parsed as { repositories?: unknown }).repositories;
          if (repos && typeof repos === "object" && !Array.isArray(repos)) {
            const rObj = repos as {
              children?: unknown;
              parents?: unknown;
            };
            const links = [
              ...(Array.isArray(rObj.children) ? rObj.children : []),
              ...(Array.isArray(rObj.parents) ? rObj.parents : []),
            ];
            for (const entry of links) {
              const slug =
                entry &&
                typeof entry === "object" &&
                typeof (entry as { slug?: unknown }).slug === "string"
                  ? (entry as { slug: string }).slug.trim()
                  : "";
              const m = REPO_SLUG_RE.exec(slug);
              if (m?.[1] && m[2] && m[1].toLowerCase() === owner) add(m[2]);
            }
          }
        }
      } catch {
        /* missing or malformed default-branch config falls back to single-repository scope */
      }
    }

    const hasRelated = isDefault && list.length > 1;
    return {
      repositories: list,
      selfRepository: new TextVo(selfRepo),
      hasRelated: new FlagVo(hasRelated),
    };
  }

  evaluateInstallationRepositories(
    input: VerifyInstallationReposEvaluationDto,
  ): AppInstallationCheckResultDto {
    const hasRelated = input.hasRelated.getValue().trim().toLowerCase();
    if (hasRelated === "false") {
      return {
        requested: [],
        missing: [],
        summaryMarkdown: new TextVo(""),
        errorMessage: new TextVo(""),
      };
    }

    const ownerDisplay = input.callerOwner.getValue().trim(),
      owner = ownerDisplay.toLowerCase(),
      cfgPath = input.configPath.getValue().trim() || DEFAULT_CONFIG_REL,
      requested: string[] = [],
      seenReq = new Set<string>();

    for (const raw of input.requestedRepos
      .getValue()
      .split(/[,\r\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)) {
      let name = raw;
      if (raw.includes("/")) {
        const m = REPO_SLUG_RE.exec(raw);
        if (!m?.[1] || !m[2]) continue;
        if (owner && m[1].toLowerCase() !== owner) continue;
        name = m[2];
      } else if (!REPO_NAME_RE.test(raw)) {
        continue;
      }
      const key = name.toLowerCase();
      if (seenReq.has(key)) continue;
      seenReq.add(key);
      requested.push(name);
    }

    if (requested.length === 0) {
      return {
        requested: [],
        missing: [],
        summaryMarkdown: new TextVo(""),
        errorMessage: new TextVo(""),
      };
    }

    const installed = new Set<string>();
    for (const entryVo of input.installedEntries) {
      for (const raw of entryVo
        .getValue()
        .split(/[,\r\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)) {
        if (raw.includes("/")) {
          const m = REPO_SLUG_RE.exec(raw);
          if (m?.[1] && m[2] && (!owner || m[1].toLowerCase() === owner)) {
            installed.add(m[2].toLowerCase());
          }
        } else if (REPO_NAME_RE.test(raw)) {
          installed.add(raw.toLowerCase());
        }
      }
    }

    const missing = requested.filter((r) => !installed.has(r.toLowerCase()));
    if (missing.length === 0) {
      return {
        requested: requested.map((r) => new TextVo(r)),
        missing: [],
        summaryMarkdown: new TextVo(""),
        errorMessage: new TextVo(""),
      };
    }

    const fmt = (r: string): string =>
        ownerDisplay ? `${ownerDisplay}/${r}` : r,
      missingSlugs = missing.map(fmt),
      requestedSlugs = requested.map(fmt),
      summaryLines = [
        "### Cross-Repo GitHub App Repository Access Error",
        "",
        "The GitHub App installation does not have access to all same-owner repositories required by Cross-Repo configuration.",
        "",
        "#### Missing Repositories",
        ...missingSlugs.map((s) => `- \`${s}\``),
        "",
        "#### Cause",
        `- \`${cfgPath}\` configures \`repositories.children\` / \`repositories.parents\`, requesting token access for: ${requestedSlugs.map((s) => `\`${s}\``).join(", ")}.`,
        "- The repositories listed above are not included in the GitHub App installation.",
        "",
        "#### Remediation",
        `1. Open the GitHub App installation settings for **${ownerDisplay || "this account"}** and add ${missingSlugs.map((s) => `\`${s}\``).join(", ")} under **Repository access** (**Only select repositories**).`,
        `2. Or review and update \`repositories.children\` / \`repositories.parents\` in \`${cfgPath}\` to remove repositories that should not be targeted.`,
        "",
      ],
      errMsg = `::error::Cross-Repo GitHub App installation is missing access to: ${missingSlugs.join(", ")}. Cause: repositories configured in repositories.children / repositories.parents (${cfgPath}) are not granted to this GitHub App installation. Remediation: add [${missingSlugs.join(", ")}] under the GitHub App installation Repository access (Only select repositories), or update repositories.children / repositories.parents in ${cfgPath}.`;

    return {
      requested: requested.map((r) => new TextVo(r)),
      missing: missing.map((r) => new TextVo(r)),
      summaryMarkdown: new TextVo(`${summaryLines.join("\n")}\n`),
      errorMessage: new TextVo(errMsg),
    };
  }

  resolveOwnerDispatchRepositories(
    callerOwner: TextVo,
    crossRepos: TextVo,
  ): readonly TextVo[] {
    const owner = callerOwner.getValue().trim().toLowerCase();
    if (!owner) return [];
    const seen = new Set<string>(),
      names: TextVo[] = [];
    for (const slug of crossRepos
      .getValue()
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)) {
      const parts = slug.split("/");
      if (
        parts.length === 2 &&
        parts[0]?.toLowerCase() === owner &&
        parts[1] &&
        REPO_NAME_RE.test(parts[0]) &&
        REPO_NAME_RE.test(parts[1])
      ) {
        if (!seen.has(parts[1])) {
          seen.add(parts[1]);
          names.push(new TextVo(parts[1]));
        }
      }
    }
    return names;
  }

  resolveCrossRepoDispatchTargets(
    crossRepos: TextVo,
    crossIssues: TextVo,
  ): readonly CrossRepoDispatchTargetDto[] {
    const repos = crossRepos
        .getValue()
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      issues = crossIssues
        .getValue()
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      targets: CrossRepoDispatchTargetDto[] = [];

    for (let i = 0; i < repos.length; i += 1) {
      const slug = repos[i] ?? "",
        numStr = issues[i] ?? "";
      if (!REPO_SLUG_RE.test(slug) || !POSITIVE_ISSUE_RE.test(numStr)) continue;
      const num = Number(numStr);
      if (!Number.isSafeInteger(num) || num <= 0) continue;
      targets.push({
        repository: new RepositorySlug(slug),
        parentIssueNumber: new IssueNumber(num),
      });
    }
    return targets;
  }
}
