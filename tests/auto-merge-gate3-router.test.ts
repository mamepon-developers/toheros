import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { ClientEventPayloadDto } from "../core/entities/dto/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { getExpectedStarterFileText } from "../scripts/build-caller-templates.mjs";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../src/client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IAutoMergeGate3Handler } from "../src/handler/interfaces/IAutoMergeGate3Handler.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import {
  type IWorkflowRouter,
  WORKFLOW_STAGES,
} from "../src/router/interfaces/IWorkflowRouter.ts";

const REPO = new vo.RepositorySlug("mamepon-developers/toheros"),
  DEV = new vo.BranchName("develop");

const labeledEvent = (
  label: string,
  sender?: { login: string; type: string },
): ClientEventPayloadDto => ({
  action: vo.EventActionVo.Labeled,
  label: new vo.LabelName(label),
  sender: sender ? vo.ClientActorVo.fromPlain(sender) : null,
  issue: null,
  pullRequest: {
    pullRequestNumber: new vo.PullRequestNumber(42),
    state: vo.ItemStateVo.Open,
    title: new vo.TextVo("PR"),
    body: new vo.BodyVo(""),
    mergeable: new vo.FlagVo(true),
    mergeableState: vo.PullRequestMergeableStateVo.Clean,
    headBranch: new vo.BranchName("feature/issue-7"),
    baseBranch: DEV,
    labels: [new vo.LabelName("AI"), new vo.LabelName("auto-release:eligible")],
  },
  defaultBranch: null,
  headCommitMessage: null,
  review: null,
});

import {
  createMockClientPullRequestApi,
  createMockClientRunContext,
} from "./helpers/mocks.ts";

const build = (
  ev: ClientEventPayloadDto | null,
  permissions: Record<string, string> = {},
) => {
  const c = createContainer({}),
    permissionChecks: string[] = [];
  c.rebind<IClientRunContext>(DI_TYPES.ClientRunContext).toConstantValue(
    createMockClientRunContext({
      repository: () => REPO,
      runUrl: () => new vo.TextVo("https://e.test/runs/1"),
      outputFilePath: () => null,
      readEventPayload: () => ev,
      resolveDefaultBranch: async () => DEV,
    }),
  );
  c.rebind<IClientPullRequestApi>(
    DI_TYPES.ClientPullRequestApi,
  ).toConstantValue(
    createMockClientPullRequestApi({
      getCollaboratorPermission: async (_r, login: string) => {
        permissionChecks.push(login);
        return vo.CollaboratorPermissionVo.from(permissions[login] ?? "none");
      },
    }),
  );
  c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
    new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
  );
  return { c, permissionChecks };
};

const reject = (
  ev: ClientEventPayloadDto | null,
  permissions?: Record<string, string>,
) =>
  build(ev, permissions)
    .c.get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
    .rejectUntrustedLabelTrigger();

describe("auto-merge-gate3 trust boundary", () => {
  it("registers the auto-merge-gate3 stage", () => {
    assert.ok(
      (WORKFLOW_STAGES as readonly string[]).includes("auto-merge-gate3"),
    );
  });
  it("allows auto-release:eligible labeled by a user with write permission", async () => {
    for (const perm of ["admin", "maintain", "write"])
      assert.equal(
        await reject(
          labeledEvent("auto-release:eligible", { login: "dev", type: "User" }),
          { dev: perm },
        ),
        null,
        perm,
      );
  });
  it("allows a trusted bot sender without a permission lookup", async () => {
    const { c, permissionChecks } = build(
      labeledEvent("auto-release:eligible", {
        login: "toheros[bot]",
        type: "Bot",
      }),
    );
    assert.equal(
      await c
        .get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
        .rejectUntrustedLabelTrigger(),
      null,
    );
    assert.deepEqual(permissionChecks, []);
  });
  it("rejects labels other than auto-release:eligible", async () => {
    assert.match(
      String(
        await reject(labeledEvent("AI", { login: "dev", type: "User" }), {
          dev: "admin",
        }),
      ),
      /Ignored label/,
    );
  });
  it("rejects senders without write permission (fail closed)", async () => {
    for (const perm of ["triage", "read", "none"])
      assert.match(
        String(
          await reject(
            labeledEvent("auto-release:eligible", {
              login: "outsider",
              type: "User",
            }),
            { outsider: perm },
          ),
        ),
        /untrusted user/,
        perm,
      );
  });
  it("rejects when the event, label or sender is missing", async () => {
    assert.ok(await reject(null));
    assert.ok(
      await reject({
        ...labeledEvent("auto-release:eligible"),
        action: vo.EventActionVo.Opened,
      }),
    );
    assert.match(
      String(await reject(labeledEvent("auto-release:eligible"))),
      /sender is unknown/,
    );
  });
  it("router skips untrusted label triggers without loading the context or merging", async () => {
    const { c } = build(
      labeledEvent("auto-release:eligible", {
        login: "outsider",
        type: "User",
      }),
    );
    let loaded = false,
      handled = false;
    const real = c.get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader);
    c.rebind<IWorkflowContextLoader>(
      DI_TYPES.WorkflowContextLoader,
    ).toConstantValue({
      rejectUntrustedLabelTrigger: () => real.rejectUntrustedLabelTrigger(),
      loadAutoMergeGate3Context: async () => {
        loaded = true;
        throw new Error("must not load");
      },
    } as unknown as IWorkflowContextLoader);
    c.rebind<IAutoMergeGate3Handler>(
      DI_TYPES.AutoMergeGate3Handler,
    ).toConstantValue({
      handle: async () => {
        handled = true;
        throw new Error("must not handle");
      },
    });
    const res = await c
      .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
      .run("auto-merge-gate3");
    assert.equal(res.success, true);
    assert.equal(
      res.success && (res.data as { outcome?: string } | undefined)?.outcome,
      "skipped_untrusted",
    );
    assert.equal(loaded, false);
    assert.equal(handled, false);
  });
  it("router invokes IAutoMergeGate3Handler for a trusted label trigger", async () => {
    const { c } = build(
      labeledEvent("auto-release:eligible", { login: "dev", type: "User" }),
      { dev: "write" },
    );
    const real = c.get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader);
    let handledCtx: unknown;
    c.rebind<IWorkflowContextLoader>(
      DI_TYPES.WorkflowContextLoader,
    ).toConstantValue({
      rejectUntrustedLabelTrigger: () => real.rejectUntrustedLabelTrigger(),
      loadAutoMergeGate3Context: async () => ({ tag: "gate3" }) as never,
    } as unknown as IWorkflowContextLoader);
    c.rebind<IAutoMergeGate3Handler>(
      DI_TYPES.AutoMergeGate3Handler,
    ).toConstantValue({
      handle: async (ctx: unknown) => {
        handledCtx = ctx;
        return {
          success: true,
          code: 0,
          data: { outcome: "skipped" },
        } as never;
      },
    });
    const res = await c
      .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
      .run("auto-merge-gate3");
    assert.equal(res.success, true);
    assert.deepEqual(handledCtx, { tag: "gate3" });
  });
});

describe("auto-merge-gate3 workflows", () => {
  const root = join(import.meta.dirname, ".."),
    read = (...p: string[]) => readFileSync(join(root, ...p), "utf8"),
    caller = read(".github", "workflows", "auto-merge-gate3.yml"),
    template = read(
      "templates",
      "caller-repo",
      "child",
      ".github",
      "workflows",
      "auto-merge-gate3.yml",
    ),
    reusable = read(".github", "workflows", "reusable-auto-merge-gate3.yml");
  it("keeps the self-hosted caller identical to the caller-repo template", () => {
    assert.equal(
      caller,
      getExpectedStarterFileText(
        "toheros",
        ".github/workflows/auto-merge-gate3.yml",
      ),
    );
    assert.equal(
      template,
      getExpectedStarterFileText(
        "child",
        ".github/workflows/auto-merge-gate3.yml",
      ),
    );
  });
  it("triggers on labeled via pull_request and filters on auto-release:eligible", () => {
    assert.match(
      caller,
      /^on:\s*\n\s+pull_request:\s*\n\s+types:\s*\[labeled\]/m,
    );
    assert.match(
      caller,
      /github\.event\.label\.name == 'auto-release:eligible'/,
    );
    assert.match(caller, /contents: write/);
    assert.match(caller, /pull-requests: write/);
  });
  it("never checks out the PR head and runs the gate3 stage", () => {
    for (const f of [caller, reusable]) {
      assert.doesNotMatch(f, /pull_request\.head\.(sha|ref)\s*\}\}\s*$/m);
      assert.doesNotMatch(
        f,
        /ref:\s*\$\{\{\s*github\.event\.pull_request\.head/,
      );
    }
    assert.match(reusable, /src\/stages\/auto-merge-gate3\.ts/);
    assert.match(reusable, /contents: write/);
    assert.match(reusable, /pull-requests: write/);
  });
});
