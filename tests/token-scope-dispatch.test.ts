import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { AppError, ErrorCode } from "../core/entities/errors/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
} from "../core/entities/utility/index.ts";
import {
  IssueNumber,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import {
  GitHubWorkflowDispatchApi,
  MISSING_DISPATCH_TOKEN_ERROR_MESSAGE,
} from "../src/client/implement/GitHubWorkflowDispatchApi.ts";
import { TokenScopeLogic } from "../src/logic/implement/TokenScopeLogic.ts";
import {
  parseWorkflowYaml,
  type YamlObject,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");

describe("TokenScopeLogic pure unit tests (#1168)", () => {
  const logic = new TokenScopeLogic();

  it("adopts selfRepo when EXPLICIT_REPOS is empty (and falls back to CALLER_REPOSITORY when EVENT_REPO_NAME is empty)", () => {
    const res = logic.resolveTokenRepositories({
      callerOwner: new TextVo("my-org"),
      callerRepository: new TextVo("my-org/parent-repo"),
      eventRepoName: new TextVo(""),
      explicitRepos: new TextVo(""),
      defaultConfigJson: null,
      outputFilePath: null,
    });
    assert.deepEqual(
      res.repositories.map((r) => r.getValue()),
      ["parent-repo"],
    );
    assert.equal(res.selfRepository.getValue(), "parent-repo");
    assert.equal(res.hasRelated.getValue(), false);
  });

  it("splits comma/newline-delimited repos, trims whitespace, deduplicates case-insensitively, and drops invalid names", () => {
    const res = logic.resolveTokenRepositories({
      callerOwner: new TextVo("my-org"),
      callerRepository: new TextVo("my-org/parent-repo"),
      eventRepoName: new TextVo("parent-repo"),
      explicitRepos: new TextVo(
        "  repo-a , REPO-A\nrepo.b_1\r\nbad/name, bad space, bad$char , ",
      ),
      defaultConfigJson: null,
      outputFilePath: null,
    });
    assert.deepEqual(
      res.repositories.map((r) => r.getValue()),
      ["repo-a", "repo.b_1"],
    );
    assert.equal(res.hasRelated.getValue(), false);
  });

  it("expands same-owner repositories.children / parents when isDefault and ignores other-owner slugs", () => {
    const cfg = JSON.stringify({
      repositories: {
        children: [
          { slug: "my-org/child-a" },
          { slug: "MY-ORG/child-b" },
          { slug: "my-org/CHILD-A" },
          { slug: "other-org/external-repo" },
          { slug: "invalid-slug" },
        ],
        parents: [{ slug: "my-org/umbrella-repo" }],
      },
    });
    const res = logic.resolveTokenRepositories({
      callerOwner: new TextVo("my-org"),
      callerRepository: new TextVo("my-org/parent-repo"),
      eventRepoName: new TextVo("parent-repo"),
      explicitRepos: new TextVo("parent-repo"),
      defaultConfigJson: new TextVo(cfg),
      outputFilePath: null,
    });
    assert.deepEqual(
      res.repositories.map((r) => r.getValue()),
      ["parent-repo", "child-a", "child-b", "umbrella-repo"],
    );
    assert.equal(res.selfRepository.getValue(), "parent-repo");
    assert.equal(res.hasRelated.getValue(), true);
  });

  it("sets hasRelated=false when no additional related repos exist or when explicit multiple repos override config", () => {
    const selfOnlyCfg = JSON.stringify({
      repositories: {
        children: [
          { slug: "other-org/external-repo" },
          { slug: "my-org/PARENT-REPO" },
        ],
      },
    });
    const r1 = logic.resolveTokenRepositories({
      callerOwner: new TextVo("my-org"),
      callerRepository: new TextVo("my-org/parent-repo"),
      eventRepoName: new TextVo("parent-repo"),
      explicitRepos: new TextVo(""),
      defaultConfigJson: new TextVo(selfOnlyCfg),
      outputFilePath: null,
    });
    assert.deepEqual(
      r1.repositories.map((r) => r.getValue()),
      ["parent-repo"],
    );
    assert.equal(r1.hasRelated.getValue(), false);

    const multiExplicit = logic.resolveTokenRepositories({
      callerOwner: new TextVo("my-org"),
      callerRepository: new TextVo("my-org/parent-repo"),
      eventRepoName: new TextVo("parent-repo"),
      explicitRepos: new TextVo("parent-repo,custom-b"),
      defaultConfigJson: new TextVo(
        JSON.stringify({
          repositories: { children: [{ slug: "my-org/child-a" }] },
        }),
      ),
      outputFilePath: null,
    });
    assert.deepEqual(
      multiExplicit.repositories.map((r) => r.getValue()),
      ["parent-repo", "custom-b"],
    );
    assert.equal(multiExplicit.hasRelated.getValue(), false);
  });

  it("continues safely with selfRepo only when config JSON is malformed or missing", () => {
    for (const bad of [null, new TextVo("{ broken json"), new TextVo("[]")]) {
      const res = logic.resolveTokenRepositories({
        callerOwner: new TextVo("my-org"),
        callerRepository: new TextVo("my-org/parent-repo"),
        eventRepoName: new TextVo("parent-repo"),
        explicitRepos: new TextVo(""),
        defaultConfigJson: bad,
        outputFilePath: null,
      });
      assert.deepEqual(
        res.repositories.map((r) => r.getValue()),
        ["parent-repo"],
      );
      assert.equal(res.hasRelated.getValue(), false);
    }
  });

  it("resolveOwnerDispatchRepositories filters by owner case-insensitively, deduplicates, and excludes a/b/c or other owners", () => {
    const res = logic.resolveOwnerDispatchRepositories(
      new TextVo("My-Org"),
      new TextVo(
        "my-org/parent-a, MY-ORG/parent-b, my-org/parent-a, other-org/parent-c, my-org/sub/extra, single",
      ),
    );
    assert.deepEqual(
      res.map((r) => r.getValue()),
      ["parent-a", "parent-b"],
    );
  });

  it("resolveCrossRepoDispatchTargets pairs CROSS_REPOS and CROSS_ISSUES by index and skips invalid slugs or invalid issue numbers", () => {
    const targets = logic.resolveCrossRepoDispatchTargets(
      new TextVo(
        "my-org/parent-a, bad-slug, my-org/parent-b, my-org/parent-c, my-org/parent-d, my-org/parent-e",
      ),
      new TextVo("100, 200, 0, -5, 012, 42"),
    );
    assert.deepEqual(
      targets.map((t) => ({
        repo: t.repository.getValue(),
        issue: t.parentIssueNumber.getValue(),
      })),
      [
        { repo: "my-org/parent-a", issue: 100 },
        { repo: "my-org/parent-e", issue: 42 },
      ],
    );
  });
});

describe("GitHubWorkflowDispatchApi unit tests (#1168)", () => {
  const target = {
    repository: new RepositorySlug("my-org/parent-repo"),
    parentIssueNumber: new IssueNumber(100),
  };

  it("fetches GET /repos/{slug} default_branch and POSTs board-sync.yml/dispatches with parent_issue_number & parent_repository", async () => {
    const calls: Array<{ path: string; method: string; body: unknown }> = [];
    const mockHttp: IGitHubHttpClient = {
      async rest<T>(path: string, init?: RequestInit): Promise<T> {
        calls.push({
          path,
          method: init?.method ?? "GET",
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        if (path === "/repos/my-org/parent-repo") {
          return { default_branch: "develop" } as T;
        }
        return null as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubWorkflowDispatchApi(mockHttp);
    const ref = await api.dispatchParentAdvance(target);
    assert.equal(ref.getValue(), "develop");
    assert.deepEqual(calls, [
      { path: "/repos/my-org/parent-repo", method: "GET", body: null },
      {
        path: "/repos/my-org/parent-repo/actions/workflows/board-sync.yml/dispatches",
        method: "POST",
        body: {
          ref: "develop",
          inputs: {
            parent_issue_number: "100",
            parent_repository: "my-org/parent-repo",
          },
        },
      },
    ]);
  });

  it("does not fall back to legacy kanban-sync.yml when board-sync.yml dispatch returns 404 (#1373)", async () => {
    const calls: string[] = [];
    const api = new GitHubWorkflowDispatchApi({
      async rest<T>(path: string): Promise<T> {
        calls.push(path);
        if (path === "/repos/my-org/parent-repo") {
          return { default_branch: "develop" } as T;
        }
        throw new GitHubHttpError("Not Found", 404);
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    });
    await assert.rejects(
      () => api.dispatchParentAdvance(target),
      (err: unknown) =>
        err instanceof AppError && err.code === ErrorCode.ExternalServiceError,
    );
    assert.deepEqual(calls, [
      "/repos/my-org/parent-repo",
      "/repos/my-org/parent-repo/actions/workflows/board-sync.yml/dispatches",
    ]);
  });

  it("fails with equivalent ::error:: messages on missing token, default_branch failure, and dispatch failure", async () => {
    const unauthorizedApi = new GitHubWorkflowDispatchApi({
      async rest(): Promise<never> {
        throw new AppError(ErrorCode.Unauthorized, "GitHub token is required.");
      },
      async graphql(): Promise<never> {
        throw new Error("unexpected");
      },
    });
    await assert.rejects(
      () => unauthorizedApi.dispatchParentAdvance(target),
      (err: unknown) =>
        err instanceof AppError &&
        err.message === MISSING_DISPATCH_TOKEN_ERROR_MESSAGE,
    );

    const metaFailApi = new GitHubWorkflowDispatchApi({
      async rest(): Promise<never> {
        throw new GitHubHttpError("Not Found", 404);
      },
      async graphql(): Promise<never> {
        throw new Error("unexpected");
      },
    });
    await assert.rejects(
      () => metaFailApi.dispatchParentAdvance(target),
      (err: unknown) =>
        err instanceof AppError &&
        err.message ===
          "::error::Failed to resolve default_branch of my-org/parent-repo (404).",
    );

    const dispatchFailApi = new GitHubWorkflowDispatchApi({
      async rest<T>(path: string): Promise<T> {
        if (path === "/repos/my-org/parent-repo") {
          return { default_branch: "develop" } as T;
        }
        throw new GitHubHttpError("Forbidden", 403);
      },
      async graphql(): Promise<never> {
        throw new Error("unexpected");
      },
    });
    await assert.rejects(
      () => dispatchFailApi.dispatchParentAdvance(target),
      (err: unknown) =>
        err instanceof AppError &&
        err.message ===
          "::error::Failed to dispatch advance-parent on my-org/parent-repo#100 (403). Ensure the child GitHub App has Actions: Read and write on my-org/parent-repo.",
    );
  });

  it("paginates GET /installation/repositories across pages of 100 items", async () => {
    const paths: string[] = [];
    const api = new GitHubWorkflowDispatchApi({
      async rest<T>(path: string): Promise<T> {
        paths.push(path);
        if (path.endsWith("page=1")) {
          return {
            total_count: 101,
            repositories: Array.from({ length: 100 }, (_, i) => ({
              full_name: `my-org/repo-${i}`,
            })),
          } as T;
        }
        return {
          total_count: 101,
          repositories: [{ full_name: "my-org/repo-100" }],
        } as T;
      },
      async graphql(): Promise<never> {
        throw new Error("unexpected");
      },
    });
    const list = await api.listInstallationRepositories();
    assert.equal(list.length, 101);
    assert.deepEqual(paths, [
      "/installation/repositories?per_page=100&page=1",
      "/installation/repositories?per_page=100&page=2",
    ]);
  });
});

describe("Composite actions thin TS stage shims (#1168)", () => {
  it("removes all inline node -e scripts from prepare-trusted-stage and run-stage and runs engine install before token-repos", () => {
    for (const actionName of ["prepare-trusted-stage", "run-stage"] as const) {
      const raw = readFileSync(
        join(REPO_ROOT, ".github", "actions", actionName, "action.yml"),
        "utf8",
      );
      assert.doesNotMatch(
        raw,
        /node\s+--input-type=commonjs\s+-e/,
        `${actionName} must not contain inline node -e JS`,
      );
    }

    const prepDoc = parseWorkflowYaml(
      readFileSync(
        join(
          REPO_ROOT,
          ".github",
          "actions",
          "prepare-trusted-stage",
          "action.yml",
        ),
        "utf8",
      ),
    ) as YamlObject;
    const steps = ((prepDoc.runs as YamlObject)?.steps ?? []) as Array<{
      id?: string;
      name?: string;
      run?: string;
    }>;
    const installIdx = steps.findIndex(
      (s) => s.name === "Install AI Loop Engine Dependencies",
    );
    const scopeIdx = steps.findIndex((s) => s.id === "token-repos");
    const verifyIdx = steps.findIndex((s) => s.id === "verify-app-repos");
    assert.ok(installIdx >= 0);
    assert.ok(installIdx < scopeIdx, "engine install must precede token-repos");
    assert.ok(
      installIdx < verifyIdx,
      "engine install must precede verify-app-repos",
    );
    assert.match(
      steps[scopeIdx]?.run ?? "",
      /dist\/bundled\/stages\/resolve-token-scope\.mjs[\s\S]*src\/stages\/resolve-token-scope\.ts/,
    );
    assert.match(
      steps[verifyIdx]?.run ?? "",
      /dist\/bundled\/stages\/verify-app-repos\.mjs[\s\S]*src\/stages\/verify-app-repos\.ts/,
    );
  });
});
