import { inject, injectable } from "inversify";
import { AGENT_CONFIG_GLOBS } from "../../../core/entities/constants/index.ts";
import type { AgentConfigDiffCheckDto } from "../../../core/entities/dto/index.ts";
import {
  AGENT_CONFIG_STATUS_PATHSPECS,
  buildAgentConfigInspectionFailure,
  extractAgentGuardDiffPaths,
  extractAgentGuardNumstatPaths,
  unquoteGitPath,
} from "../../../core/entities/utility/index.ts";
import { FlagVo, TextVo } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IAgentConfigGuardLogic } from "../interfaces/IAgentConfigGuardLogic.ts";
import type { IDiffGuardrailLogic } from "../interfaces/IDiffGuardrailLogic.ts";

const AGENT_CONFIG_CHECK_GLOB_VOS: readonly TextVo[] = [
  ...AGENT_CONFIG_GLOBS,
  ".claude",
  "**/.claude",
].map((g) => new TextVo(g));

@injectable()
export class AgentConfigGuardLogic implements IAgentConfigGuardLogic {
  constructor(
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
  ) {}

  statusPathspecs(): readonly string[] {
    return AGENT_CONFIG_STATUS_PATHSPECS;
  }

  isAgentConfigPath(filePath: string): boolean {
    const cleaned = unquoteGitPath(filePath).trim().replace(/\/+$/, "");
    if (!cleaned) return false;
    return (
      this.diffGuardrailLogic.matchesAnyGlob(
        cleaned,
        AGENT_CONFIG_CHECK_GLOB_VOS,
      ).length > 0
    );
  }

  findAgentConfigPaths(filePaths: readonly string[]): readonly string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of filePaths) {
      const cleaned = unquoteGitPath(raw).trim().replace(/\/+$/, "");
      if (!cleaned || !this.isAgentConfigPath(cleaned)) continue;
      const key = cleaned.replace(/\\/g, "/").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
    return out;
  }

  extractDiffPaths(rawDiff: string): readonly string[] {
    return extractAgentGuardDiffPaths(rawDiff);
  }

  extractNumstatPaths(numstatOutput: string): readonly string[] {
    return extractAgentGuardNumstatPaths(numstatOutput);
  }

  evaluatePaths(candidatePaths: readonly string[]): AgentConfigDiffCheckDto {
    const matched = this.findAgentConfigPaths(candidatePaths);
    return {
      safe: new FlagVo(matched.length === 0),
      matchedPaths: matched.map((p) => new TextVo(p)),
      inspectionFailed: new FlagVo(false),
      failureDetail: null,
    };
  }

  buildInspectionFailure(detail: string): AgentConfigDiffCheckDto {
    return buildAgentConfigInspectionFailure(detail);
  }
}
