import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type YamlValue =
  | string
  | number
  | boolean
  | null
  | YamlObject
  | YamlValue[];

export type YamlObject = { [key: string]: YamlValue };

export type WorkflowStepSpec = {
  readonly name?: string;
  readonly id?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, YamlValue>>;
  readonly env?: Readonly<Record<string, YamlValue>>;
};

export type WorkflowJobSpec = {
  readonly name?: string;
  readonly "runs-on"?: YamlValue;
  readonly needs?: string | readonly string[];
  readonly if?: string;
  readonly permissions?: Readonly<Record<string, string>> | string;
  readonly env?: Readonly<Record<string, YamlValue>>;
  readonly secrets?: Readonly<Record<string, YamlValue>> | string;
  readonly outputs?: Readonly<Record<string, YamlValue>>;
  readonly uses?: string;
  readonly with?: Readonly<Record<string, YamlValue>>;
  readonly steps?: readonly WorkflowStepSpec[];
};

export type WorkflowDocument = {
  readonly name?: string;
  readonly on?: YamlObject;
  readonly permissions?: Readonly<Record<string, string>> | string;
  readonly jobs?: Readonly<Record<string, WorkflowJobSpec>>;
};

type Line = { readonly indent: number; readonly text: string };

function stripInlineComment(raw: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && raw[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      if (raw[i - 1] !== "\\") inDouble = !inDouble;
    } else if (
      ch === "#" &&
      !inSingle &&
      !inDouble &&
      (i === 0 || /\s/.test(raw[i - 1] ?? ""))
    ) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

function splitFlowItems(inner: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && inner[i - 1] !== "\\")
      inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "[" || ch === "{") depth += 1;
      else if (ch === "]" || ch === "}") depth -= 1;
      else if (ch === "," && depth === 0) {
        out.push(inner.slice(start, i).trim());
        start = i + 1;
      }
    }
  }
  const tail = inner.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function parseScalar(raw: string): YamlValue {
  const s = raw.trim();
  if (!s || s === "null" || s === "~") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    const q = s[0];
    const body = s.slice(1, -1);
    return q === "'"
      ? body.replaceAll("''", "'")
      : body.replace(/\\(["\\nrt])/g, (_m, c: string) =>
          c === "n" ? "\n" : c === "r" ? "\r" : c === "t" ? "\t" : c,
        );
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    return inner ? splitFlowItems(inner).map(parseScalar) : [];
  }
  if (s.startsWith("{") && s.endsWith("}")) {
    const inner = s.slice(1, -1).trim();
    const obj: YamlObject = {};
    if (!inner) return obj;
    for (const part of splitFlowItems(inner)) {
      const idx = findKeyColon(part);
      if (idx > 0) {
        const k = String(parseScalar(part.slice(0, idx)));
        obj[k] = parseScalar(part.slice(idx + 1));
      }
    }
    return obj;
  }
  if (/^-?\d+$/.test(s)) return Number(s);
  return s;
}

function findKeyColon(text: string): number {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && text[i - 1] !== "\\")
      inDouble = !inDouble;
    else if (
      ch === ":" &&
      !inSingle &&
      !inDouble &&
      (i === text.length - 1 || /\s/.test(text[i + 1] ?? ""))
    ) {
      return i;
    }
  }
  return -1;
}

function isBlockScalarHeader(val: string): boolean {
  return /^[|>][+-]?$/.test(val);
}

/** Parses GitHub Actions workflow YAML into a plain JS object tree without external dependencies. */
export function parseWorkflowYaml(source: string): WorkflowDocument {
  const rawLines = source.replace(/\r\n/g, "\n").split("\n");
  const lines: Line[] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i] ?? "";
    if (/^\s*(?:#.*)?$/.test(raw)) continue;
    const indent = raw.match(/^ */)?.[0].length ?? 0;
    const stripped = stripInlineComment(raw.slice(indent));
    if (!stripped) continue;

    const colonIdx = findKeyColon(stripped);
    const valPart = colonIdx >= 0 ? stripped.slice(colonIdx + 1).trim() : "";
    const listScalar = stripped.startsWith("- ")
      ? stripped.slice(2).trim()
      : "";
    if (
      (colonIdx >= 0 && isBlockScalarHeader(valPart)) ||
      isBlockScalarHeader(listScalar)
    ) {
      const folded = (valPart || listScalar).startsWith(">");
      const blockLines: string[] = [];
      let blockIndent = -1;
      let j = i + 1;
      for (; j < rawLines.length; j += 1) {
        const next = rawLines[j] ?? "";
        if (/^\s*$/.test(next)) {
          if (blockIndent >= 0) blockLines.push("");
          continue;
        }
        const nIndent = next.match(/^ */)?.[0].length ?? 0;
        if (nIndent <= indent) break;
        if (blockIndent < 0) blockIndent = nIndent;
        blockLines.push(next.slice(Math.min(nIndent, blockIndent)));
      }
      const joined = folded
        ? blockLines.join(" ").replace(/\s+/g, " ").trim()
        : blockLines.join("\n");
      const prefix =
        colonIdx >= 0 ? `${stripped.slice(0, colonIdx + 1)} ` : "- ";
      lines.push({ indent, text: `${prefix}${JSON.stringify(joined)}` });
      i = j - 1;
      continue;
    }
    lines.push({ indent, text: stripped });
  }

  let pos = 0;
  const anchors = new Map<string, YamlValue>();
  const parseBlock = (minIndent: number): YamlValue => {
    const cur = lines[pos];
    if (!cur || cur.indent < minIndent) return null;
    if (cur.text.startsWith("- ") || cur.text === "-") {
      const seqIndent = cur.indent;
      const arr: YamlValue[] = [];
      while (pos < lines.length) {
        const line = lines[pos];
        if (
          !line ||
          line.indent !== seqIndent ||
          !(line.text.startsWith("- ") || line.text === "-")
        )
          break;
        const rest = line.text === "-" ? "" : line.text.slice(2).trim();
        pos += 1;
        if (!rest) {
          arr.push(parseBlock(seqIndent + 1));
          continue;
        }
        const colon = findKeyColon(rest);
        if (colon >= 0) {
          const itemObj: YamlObject = {};
          const k = String(parseScalar(rest.slice(0, colon)));
          const v = rest.slice(colon + 1).trim();
          itemObj[k] = v ? parseScalar(v) : parseBlock(seqIndent + 1);
          while (pos < lines.length && (lines[pos]?.indent ?? 0) > seqIndent) {
            const extra = parseObjectEntries(lines[pos]?.indent ?? 0);
            Object.assign(itemObj, extra);
          }
          arr.push(itemObj);
        } else {
          arr.push(parseScalar(rest));
        }
      }
      return arr;
    }
    return parseObjectEntries(cur.indent);
  };

  const parseObjectEntries = (objIndent: number): YamlObject => {
    const obj: YamlObject = {};
    while (pos < lines.length) {
      const line = lines[pos];
      if (!line || line.indent !== objIndent || line.text.startsWith("- "))
        break;
      const colon = findKeyColon(line.text);
      if (colon < 0) {
        pos += 1;
        continue;
      }
      const key = String(parseScalar(line.text.slice(0, colon)));
      const val = line.text.slice(colon + 1).trim();
      pos += 1;
      if (/^&[A-Za-z0-9_-]+$/.test(val)) {
        const anchored = parseBlock(objIndent + 1);
        anchors.set(val.slice(1), anchored);
        obj[key] = anchored;
      } else if (/^\*[A-Za-z0-9_-]+$/.test(val) && anchors.has(val.slice(1))) {
        obj[key] = anchors.get(val.slice(1)) ?? null;
      } else {
        obj[key] = val ? parseScalar(val) : parseBlock(objIndent + 1);
      }
    }
    return obj;
  };

  return (parseBlock(0) ?? {}) as WorkflowDocument;
}

function stringifyJobNode(value: unknown): string {
  return JSON.stringify(value ?? {});
}

const LOCAL_ACTION_PREFIX = "./.toheros/.github/actions/";

function substituteInputs(
  value: YamlValue,
  inputs: Record<string, YamlValue>,
): YamlValue {
  if (typeof value === "string") {
    const whole = value.match(/^\$\{\{\s*inputs\.([A-Za-z0-9_-]+)\s*\}\}$/);
    if (whole?.[1] !== undefined && whole[1] in inputs) {
      return inputs[whole[1]] ?? null;
    }
    return value.replace(
      /\$\{\{\s*inputs\.([A-Za-z0-9_-]+)\s*\}\}/g,
      (m, name: string) => (name in inputs ? String(inputs[name]) : m),
    );
  }
  if (Array.isArray(value))
    return value.map((v) => substituteInputs(v, inputs));
  if (value && typeof value === "object") {
    const out: YamlObject = {};
    for (const [k, v] of Object.entries(value))
      out[k] = substituteInputs(v, inputs);
    return out;
  }
  return value;
}

function splitLogicalTopLevel(expr: string, op: "||" | "&&"): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let start = 0;
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && expr[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && expr[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (!inSingle && !inDouble) {
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      else if (depth === 0 && expr.slice(i, i + op.length) === op) {
        parts.push(expr.slice(start, i).trim());
        i += op.length - 1;
        start = i + 1;
      }
    }
  }
  parts.push(expr.slice(start).trim());
  return parts;
}

function unquoteGhaLiteral(raw: string): string | null {
  const s = raw.trim();
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replaceAll("''", "'");
  }
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return s.slice(1, -1);
  }
  return null;
}

function resolveConcreteInput(
  name: string,
  inputs: Record<string, YamlValue>,
): string | null {
  if (!(name in inputs)) return null;
  const val = String(inputs[name] ?? "");
  return val.includes("${{") ? null : val;
}

/**
 * 3-valued (`true` | `false` | `null` = unknown) evaluator for composite step `if:` expressions
 * over concrete `inputs.*` values. Returns `false` ONLY when statically guaranteed not to run.
 */
function evaluateCompositeIf(
  rawExpr: string,
  inputs: Record<string, YamlValue>,
): boolean | null {
  let s = rawExpr.trim();
  if (s.startsWith("${{") && s.endsWith("}}")) {
    s = s.slice(3, -2).trim();
  }
  if (!s) return null;

  const orParts = splitLogicalTopLevel(s, "||");
  if (orParts.length > 1) {
    let allFalse = true;
    for (const p of orParts) {
      const r = evaluateCompositeIf(p, inputs);
      if (r === true) return true;
      if (r !== false) allFalse = false;
    }
    return allFalse ? false : null;
  }

  const andParts = splitLogicalTopLevel(s, "&&");
  if (andParts.length > 1) {
    let allTrue = true;
    for (const p of andParts) {
      const r = evaluateCompositeIf(p, inputs);
      if (r === false) return false;
      if (r !== true) allTrue = false;
    }
    return allTrue ? true : null;
  }

  if (s.startsWith("!") && !s.startsWith("!=")) {
    const inner = evaluateCompositeIf(s.slice(1), inputs);
    return inner === null ? null : !inner;
  }

  if (s.startsWith("(") && s.endsWith(")")) {
    let depth = 0;
    let wrapsAll = true;
    for (let i = 0; i < s.length - 1; i += 1) {
      if (s[i] === "(") depth += 1;
      else if (s[i] === ")") depth -= 1;
      if (depth === 0) {
        wrapsAll = false;
        break;
      }
    }
    if (wrapsAll) return evaluateCompositeIf(s.slice(1, -1), inputs);
  }

  const fnMatch = s.match(
    /^(startsWith|endsWith)\(\s*inputs\.([A-Za-z0-9_-]+)\s*,\s*('(?:''|[^'])*'|"(?:\\.|[^"])*")\s*\)$/,
  );
  if (fnMatch?.[1] && fnMatch[2] && fnMatch[3]) {
    const actual = resolveConcreteInput(fnMatch[2], inputs);
    const needle = unquoteGhaLiteral(fnMatch[3]);
    if (actual === null || needle === null) return null;
    return fnMatch[1] === "startsWith"
      ? actual.startsWith(needle)
      : actual.endsWith(needle);
  }

  const cmpMatch = s.match(
    /^inputs\.([A-Za-z0-9_-]+)\s*(==|!=)\s*('(?:''|[^'])*'|"(?:\\.|[^"])*")$/,
  );
  if (cmpMatch?.[1] && cmpMatch[2] && cmpMatch[3]) {
    const actual = resolveConcreteInput(cmpMatch[1], inputs);
    const expected = unquoteGhaLiteral(cmpMatch[3]);
    if (actual === null || expected === null) return null;
    return cmpMatch[2] === "==" ? actual === expected : actual !== expected;
  }

  return null;
}

/**
 * `uses: ./.toheros/.github/actions/<name>` のステップを `.github/actions/<name>/action.yml` の
 * `runs.steps` に展開する（`with:` は `${{ inputs.* }}` に反映、呼び出し側 env は内部ステップへ継承、
 * `inputs.*` 条件が静的に `false` と確定する分岐ステップは除外）。
 * 存在しない composite action は Error を投げる。該当 `uses` が無いジョブは何も変更しない。
 */
export function expandLocalCompositeSteps(
  job: WorkflowJobSpec,
  repoRoot: string,
  depth = 0,
): WorkflowJobSpec {
  if (!job.steps) return job;
  if (depth > 5) throw new Error("composite action の展開が深すぎます。");
  const steps: WorkflowStepSpec[] = [];
  for (const step of job.steps) {
    const uses = step.uses ?? "";
    if (!uses.startsWith(LOCAL_ACTION_PREFIX)) {
      steps.push(step);
      continue;
    }
    const name = uses.slice(LOCAL_ACTION_PREFIX.length).replace(/\/+$/, "");
    const file = path.join(repoRoot, ".github", "actions", name, "action.yml");
    if (!existsSync(file)) {
      throw new Error(`composite action が見つかりません: ${uses} (${file})`);
    }
    const action = parseWorkflowYaml(readFileSync(file, "utf8")) as YamlObject;
    const inner = (action.runs as YamlObject | undefined)?.steps;
    if (!Array.isArray(inner)) {
      throw new Error(`composite action に runs.steps がありません: ${uses}`);
    }
    const inputs: Record<string, YamlValue> = {};
    const declared = (action.inputs ?? {}) as YamlObject;
    for (const [k, v] of Object.entries(declared)) {
      const def = (v as YamlObject | null)?.default;
      if (def !== undefined && def !== null) inputs[k] = def;
    }
    for (const [k, v] of Object.entries(step.with ?? {})) inputs[k] = v;
    const activeInner = inner.filter((rawStep) => {
      const rawIf = (rawStep as YamlObject | null)?.if;
      return (
        typeof rawIf !== "string" ||
        evaluateCompositeIf(rawIf, inputs) !== false
      );
    });
    const expandedJob = expandLocalCompositeSteps(
      {
        steps: activeInner.map(
          (s) => substituteInputs(s, inputs) as unknown as WorkflowStepSpec,
        ),
      },
      repoRoot,
      depth + 1,
    );
    for (const s of expandedJob.steps ?? []) {
      steps.push(
        step.env ? { ...s, env: { ...step.env, ...(s.env ?? {}) } } : s,
      );
    }
  }
  return { ...job, steps };
}

export type ThreeJobIsolationOptions = {
  /** 指定時、`uses: ./.toheros/.github/actions/*` を展開してから検査する。 */
  readonly repoRoot?: string;
  /** Prepare の `id-token: write` を専用 audience `toheros-engine-ref` のみで許容する。 */
  readonly allowPrepareEngineOidc?: boolean;
  readonly prepareJobId?: string;
  readonly decideJobId?: string;
  readonly thinkJobId?: string;
  readonly applyJobId?: string;
  readonly allowOidcInThink?: boolean;
};

const ENGINE_AUDIENCE = "toheros-engine-ref";

function onlyEngineAudience(serialized: string): boolean {
  const found = [
    ...serialized.matchAll(/audience[=:\\"'\s]*([A-Za-z0-9_.:/-]+)/gi),
  ];
  return found.length > 0 && found.every((m) => m[1] === ENGINE_AUDIENCE);
}

/**
 * Validates the Prepare / Think / Apply 3-job security invariants on a parsed reusable workflow:
 * 1. `think` permissions are `contents: read` only (plus `id-token: write` when `allowOidcInThink`),
 *    with zero `secrets.*`, zero write tokens, and zero cache-save actions.
 * 2. Any job holding GitHub write tokens / App tokens (`prepare`, `apply`) never invokes Claude,
 *    passes `ANTHROPIC_*` variables, or executes untrusted quality gates.
 * 3. `apply` downloads artifacts strictly by explicit `with.name` (no unnamed or wildcard downloads).
 */
export function validateThreeJobWorkflowIsolation(
  doc: WorkflowDocument,
  options: ThreeJobIsolationOptions = {},
): string[] {
  const violations: string[] = [];
  const prepareId = options.prepareJobId ?? "prepare";
  const decideId = options.decideJobId ?? "decide";
  const thinkId = options.thinkJobId ?? "think";
  const applyId = options.applyJobId ?? "apply";
  const allowOidc = options.allowOidcInThink ?? true;
  const jobs: Record<string, WorkflowJobSpec> = {};
  for (const [id, job] of Object.entries(doc.jobs ?? {})) {
    jobs[id] = options.repoRoot
      ? expandLocalCompositeSteps(job, options.repoRoot)
      : job;
  }

  for (const requiredId of [prepareId, thinkId, applyId]) {
    if (!jobs[requiredId]) violations.push(`Missing job "${requiredId}".`);
  }
  const think = jobs[thinkId];
  const apply = jobs[applyId];
  if (!think || !apply) return violations;

  // 1. Isolated LLM jobs (Decide & Think) permissions & secret / token / cache-save isolation
  const isolatedEntries: Array<[string, WorkflowJobSpec]> = [
    ...(jobs[decideId]
      ? [[decideId, jobs[decideId]] as [string, WorkflowJobSpec]]
      : []),
    [thinkId, think],
  ];
  for (const [isoId, isoJob] of isolatedEntries) {
    const isoPerms = isoJob.permissions;
    if (!isoPerms || typeof isoPerms !== "object") {
      violations.push(
        `Job "${isoId}" must declare an explicit permissions map.`,
      );
    } else {
      const allowedPermKeys = allowOidc
        ? new Set(["contents", "id-token"])
        : new Set(["contents"]);
      for (const [scope, level] of Object.entries(isoPerms)) {
        if (!allowedPermKeys.has(scope)) {
          violations.push(
            `Job "${isoId}" grants unexpected permission "${scope}: ${level}".`,
          );
        }
        if (scope === "contents" && level !== "read") {
          violations.push(
            `Job "${isoId}" must set contents: read (got "${level}").`,
          );
        }
        if (scope === "id-token" && level !== "write") {
          violations.push(
            `Job "${isoId}" id-token permission must be "write" when enabled (got "${level}").`,
          );
        }
      }
      if (isoPerms.contents !== "read") {
        violations.push(`Job "${isoId}" must explicitly set contents: read.`);
      }
    }

    const isoSerialized = stringifyJobNode(isoJob);
    if (/\bsecrets\./.test(isoSerialized)) {
      violations.push(`Job "${isoId}" must not reference secrets.*.`);
    }
    if (
      /\b(?:GH_TOKEN|GITHUB_TOKEN|PROJECT_PAT|GH_APP_PRIVATE_KEY|ANTHROPIC_API_KEY)\b/.test(
        isoSerialized,
      )
    ) {
      violations.push(
        `Job "${isoId}" must not receive GitHub tokens or static API keys.`,
      );
    }
    for (const step of isoJob.steps ?? []) {
      const uses = step.uses ?? "";
      if (/^actions\/create-github-app-token@/.test(uses)) {
        violations.push(`Job "${isoId}" must not mint a GitHub App token.`);
      }
      if (
        /^actions\/cache@/.test(uses) ||
        /^actions\/cache\/save@/.test(uses)
      ) {
        violations.push(
          `Job "${isoId}" must not save cache (found "${uses}"); use actions/cache/restore only.`,
        );
      }
      if (/^actions\/checkout@/.test(uses)) {
        if (step.with?.["persist-credentials"] !== false) {
          violations.push(
            `Job "${isoId}" checkout must set persist-credentials: false.`,
          );
        }
        if (step.with?.token !== undefined) {
          violations.push(
            `Job "${isoId}" checkout must not pass a custom token.`,
          );
        }
      }
      if (
        typeof step.run === "string" &&
        /credential\.helper\s+'!f\(\)/.test(step.run)
      ) {
        violations.push(
          `Job "${isoId}" must not configure a token-Injecting git credential.helper.`,
        );
      }
    }
  }

  // 1b. Prepare の専用 audience OIDC 許容時は Anthropic 関連 env を常に禁止する
  const prepare = jobs[prepareId];
  if (
    options.allowPrepareEngineOidc &&
    prepare &&
    typeof prepare.permissions === "object" &&
    prepare.permissions["id-token"] &&
    /\bANTHROPIC_|TOHEROS_CLAUDE_CLI_PREFIX/.test(stringifyJobNode(prepare))
  ) {
    violations.push(
      `Job "${prepareId}" must not receive Anthropic/Claude environment variables.`,
    );
  }

  // 2. Jobs with write tokens / secrets must never run Claude or quality gates
  for (const [jobId, job] of Object.entries(jobs)) {
    const raw = stringifyJobNode(job);
    const hasWriteCredentials =
      /\bsecrets\.(?:GH_APP_PRIVATE_KEY|PROJECT_PAT)\b/.test(raw) ||
      (job.steps ?? []).some((s) =>
        /^actions\/create-github-app-token@/.test(s.uses ?? ""),
      ) ||
      (typeof job.permissions === "object" &&
        Object.entries(job.permissions).some(
          ([k, v]) => k !== "id-token" && v === "write",
        ));
    if (!hasWriteCredentials) continue;

    if (typeof job.permissions === "object" && job.permissions["id-token"]) {
      const engineOidc =
        options.allowPrepareEngineOidc === true &&
        jobId === prepareId &&
        job.permissions["id-token"] === "write" &&
        onlyEngineAudience(raw);
      if (!engineOidc) {
        violations.push(
          `Write-credentialed job "${jobId}" must not request id-token permissions.`,
        );
      }
    }
    if (/\bANTHROPIC_|TOHEROS_CLAUDE_CLI_PREFIX/.test(raw)) {
      violations.push(
        `Write-credentialed job "${jobId}" must not receive Anthropic/Claude environment variables.`,
      );
    }
    for (const step of job.steps ?? []) {
      const run = step.run ?? "";
      const uses = step.uses ?? "";
      if (/anthropics\/claude/i.test(uses)) {
        violations.push(
          `Write-credentialed job "${jobId}" must not invoke a Claude GitHub Action.`,
        );
      }
      if (
        /(?:^|\s|\/)claude(?:\s|$)/.test(run) ||
        /(?:dist\/bundled\/stages|src\/stages)\/(?:implement|revise-pr|promote-release|evaluate-gate|implement-decide|revise-pr-decide|implement-think|revise-pr-think|promote-release-think|evaluate-gate-think)\.(?:ts|mjs)/.test(
          run,
        )
      ) {
        violations.push(
          `Write-credentialed job "${jobId}" must not execute Claude or Think/monolithic stages (step "${step.name ?? ""}").`,
        );
      }
    }
  }

  // 3. Apply must download artifacts strictly by explicit name (no unnamed or wildcard downloads)
  const applyDownloads = (apply.steps ?? []).filter((s) =>
    /^actions\/download-artifact@/.test(s.uses ?? ""),
  );
  if (applyDownloads.length === 0) {
    violations.push(
      `Job "${applyId}" must download named artifacts via actions/download-artifact.`,
    );
  }
  for (const step of applyDownloads) {
    const name = step.with?.name;
    if (typeof name !== "string" || !name.trim()) {
      violations.push(
        `Job "${applyId}" download-artifact step "${step.name ?? ""}" must specify an explicit with.name.`,
      );
    }
    if (step.with?.pattern !== undefined) {
      violations.push(
        `Job "${applyId}" download-artifact step "${step.name ?? ""}" must not use wildcard with.pattern.`,
      );
    }
    if (step.with?.["merge-multiple"] !== undefined) {
      violations.push(
        `Job "${applyId}" download-artifact step "${step.name ?? ""}" must not enable merge-multiple.`,
      );
    }
  }

  return violations;
}
