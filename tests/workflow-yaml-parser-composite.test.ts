import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import {
  expandLocalCompositeSteps,
  parseWorkflowYaml,
  validateThreeJobWorkflowIsolation,
} from "./helpers/workflow-yaml-parser.ts";

const roots: string[] = [];
function makeRoot(actions: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "toheros-composite-"));
  roots.push(root);
  for (const [name, body] of Object.entries(actions)) {
    const dir = path.join(root, ".github", "actions", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "action.yml"), body);
  }
  return root;
}
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

const CHECKOUT_ACTION = `name: checkout
inputs:
  persist:
    default: "false"
runs:
  using: composite
  steps:
    - uses: actions/checkout@v4
      with:
        persist-credentials: \${{ inputs.persist }}
    - uses: actions/cache@v4
      with:
        path: x
`;

function workflow(opts: {
  thinkUses?: string;
  thinkExtra?: string;
  applyPerms?: string;
  preparePerms?: string;
  prepareEnv?: string;
  prepareRun?: string;
}): string {
  return `name: t
jobs:
  prepare:
    permissions:
      contents: read
      ${opts.preparePerms ?? "id-token: write"}
    steps:
      - uses: actions/create-github-app-token@v1
${opts.prepareEnv ?? ""}      - run: ${opts.prepareRun ?? "echo audience=toheros-engine-ref"}
  think:
    permissions:
      contents: read
    steps:
      - uses: ${opts.thinkUses ?? "actions/checkout@v4"}
${opts.thinkExtra ?? ""}  apply:
    permissions:
      contents: write
      ${opts.applyPerms ?? "pull-requests: write"}
    steps:
      - uses: actions/download-artifact@v4
        with:
          name: out
`;
}

describe("expandLocalCompositeSteps", () => {
  it("with 入力を inputs.* に反映して展開する", () => {
    const root = makeRoot({ co: CHECKOUT_ACTION });
    const doc = parseWorkflowYaml(
      workflow({
        thinkUses: "./.toheros/.github/actions/co",
        thinkExtra: "        with:\n          persist: false\n",
      }),
    );
    const job = expandLocalCompositeSteps(doc.jobs?.think ?? {}, root);
    assert.equal(job.steps?.length, 2);
    assert.equal(job.steps?.[0]?.with?.["persist-credentials"], false);
  });

  it("存在しない composite action はエラーにする", () => {
    const root = makeRoot({});
    assert.throws(
      () =>
        expandLocalCompositeSteps(
          { steps: [{ uses: "./.toheros/.github/actions/none" }] },
          root,
        ),
      /見つかりません/,
    );
  });

  it("ローカル composite 以外は無処理", () => {
    const job = { steps: [{ uses: "actions/checkout@v4" }] };
    assert.deepEqual(expandLocalCompositeSteps(job, "/nonexistent"), job);
  });

  it("inputs.* の if 条件が静的に false の分岐ステップのみ除外し、未確定条件は保持する", () => {
    const root = makeRoot({
      branched: `inputs:
  mode:
    default: "none"
  stage:
    default: "implement-think"
runs:
  using: composite
  steps:
    - name: restore
      if: \${{ inputs.mode == 'restore-only' && steps.c.outputs.enabled == 'true' }}
      uses: actions/cache/restore@v4
    - name: save
      if: \${{ inputs.mode == 'read-write' && steps.c.outputs.enabled == 'true' }}
      uses: actions/cache@v4
    - name: think-only
      if: \${{ endsWith(inputs.stage, '-think') }}
      run: echo think
    - name: apply-only
      if: \${{ endsWith(inputs.stage, '-apply') || inputs.stage == 'sync-kanban' }}
      run: echo apply
`,
    });
    const job = expandLocalCompositeSteps(
      {
        steps: [
          {
            uses: "./.toheros/.github/actions/branched",
            with: { mode: "restore-only", stage: "implement-think" },
          },
        ],
      },
      root,
    );
    assert.deepEqual(
      (job.steps ?? []).map((s) => s.name),
      ["restore", "think-only"],
    );
  });
});

describe("validateThreeJobWorkflowIsolation (composite / Prepare OIDC)", () => {
  const think = (extra = "") => ({
    thinkUses: "./.toheros/.github/actions/co",
    thinkExtra: `        with:\n          persist: false\n${extra}`,
  });

  it("展開後の Think で actions/cache@ を違反として検出する", () => {
    const root = makeRoot({ co: CHECKOUT_ACTION });
    const v = validateThreeJobWorkflowIsolation(
      parseWorkflowYaml(workflow(think())),
      { repoRoot: root, allowPrepareEngineOidc: true },
    );
    assert.ok(v.some((m) => m.includes("must not save cache")));
  });

  it("展開後の Think の persist-credentials 欠落と secrets を検出する", () => {
    const root = makeRoot({
      co: `runs:
  steps:
    - uses: actions/checkout@v4
      with:
        persist-credentials: \${{ inputs.persist }}
    - run: echo \${{ secrets.FOO }}
`,
    });
    const v = validateThreeJobWorkflowIsolation(
      parseWorkflowYaml(
        workflow({
          thinkUses: "./.toheros/.github/actions/co",
          thinkExtra: "        with:\n          persist: true\n",
        }),
      ),
      { repoRoot: root, allowPrepareEngineOidc: true },
    );
    assert.ok(v.some((m) => m.includes("persist-credentials: false")));
    assert.ok(v.some((m) => m.includes("secrets.*")));
  });

  const okAction = `runs:
  steps:
    - uses: actions/cache/restore@v4
      with:
        path: x
    - uses: actions/checkout@v4
      with:
        persist-credentials: \${{ inputs.persist }}
`;

  it("正常系: Prepare 専用 audience OIDC を許容する", () => {
    const root = makeRoot({ co: okAction });
    const doc = parseWorkflowYaml(workflow(think()));
    const v = validateThreeJobWorkflowIsolation(doc, {
      repoRoot: root,
      allowPrepareEngineOidc: true,
    });
    assert.deepEqual(v, []);
    const strict = validateThreeJobWorkflowIsolation(doc, { repoRoot: root });
    assert.ok(strict.some((m) => m.includes("must not request id-token")));
  });

  it("Prepare に別 audience があれば違反", () => {
    const root = makeRoot({ co: okAction });
    const v = validateThreeJobWorkflowIsolation(
      parseWorkflowYaml(
        workflow({
          ...think(),
          prepareRun: "echo audience=toheros-engine-ref audience=other",
        }),
      ),
      { repoRoot: root, allowPrepareEngineOidc: true },
    );
    assert.ok(v.some((m) => m.includes("must not request id-token")));
  });

  it("Prepare に Anthropic env があれば違反", () => {
    const root = makeRoot({ co: okAction });
    const v = validateThreeJobWorkflowIsolation(
      parseWorkflowYaml(
        workflow({
          ...think(),
          prepareEnv: "        env:\n          ANTHROPIC_API_KEY: x\n",
        }),
      ),
      { repoRoot: root, allowPrepareEngineOidc: true },
    );
    assert.ok(v.some((m) => m.includes("Anthropic")));
  });

  it("Apply に id-token: write があれば違反", () => {
    const root = makeRoot({ co: okAction });
    const v = validateThreeJobWorkflowIsolation(
      parseWorkflowYaml(
        workflow({ ...think(), applyPerms: "id-token: write" }),
      ),
      { repoRoot: root, allowPrepareEngineOidc: true },
    );
    assert.ok(v.some((m) => m.includes('"apply" must not request id-token')));
  });
});
