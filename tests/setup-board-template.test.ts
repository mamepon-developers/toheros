import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { getExpectedStarterFileText } from "../scripts/build-caller-templates.mjs";
import { ensureGeneratedStarters } from "./helpers/generated-starters.ts";

const { parentDir: GENERATED_PARENT_DIR, childDir: GENERATED_CHILD_DIR } =
  await ensureGeneratedStarters();
const SCRIPT_PATH = join(
  GENERATED_CHILD_DIR,
  ".github",
  "scripts",
  "setup-board.sh",
);
const PARENT_SCRIPT_PATH = join(
  GENERATED_PARENT_DIR,
  ".github",
  "scripts",
  "setup-board.sh",
);
const SELF_SCRIPT_PATH = join(
  import.meta.dirname,
  "..",
  ".github",
  "scripts",
  "setup-board.sh",
);
const script = readFileSync(SCRIPT_PATH, "utf8");
const selfScript = readFileSync(SELF_SCRIPT_PATH, "utf8");

function extractNodeHeredoc(source: string): string {
  const match = source.match(
    /node --input-type=module <<'EOF'\n([\s\S]*?)\nEOF\n/,
  );
  assert.ok(match, "node heredoc block should exist");
  return match[1];
}

describe("templates/caller-repo setup-board.sh board view creation", () => {
  it("creates a Board layout view via the REST views endpoint", () => {
    assert.match(script, /"layout=board"/);
    assert.match(script, /\/projectsV2\/\$\{project\.number\}\/views/);
    assert.match(script, /"-X", "POST"/);
    assert.match(script, /X-GitHub-Api-Version: 2022-11-28/);
  });

  it("switches the endpoint between organization and user owners", () => {
    assert.match(script, /\/orgs\/\$\{encodeURIComponent\(boardOwner\)\}/);
    assert.match(script, /\/users\/\$\{userId\}/);
  });

  it("fetches existing views and skips creation when a BOARD_LAYOUT view exists", () => {
    assert.match(
      script,
      /views\(first: \d+\)\s*\{\s*nodes \{ id name layout \}/,
    );
    assert.match(script, /layout === "BOARD_LAYOUT"/);
    assert.match(script, /Board view already exists/);
  });

  it("defaults the view name to Kanban and allows BOARD_VIEW_NAME override", () => {
    assert.match(script, /process\.env\.BOARD_VIEW_NAME \|\| "Kanban"/);
    assert.match(script, /Created board view/);
  });

  it("falls back to a warning with manual steps instead of failing", () => {
    assert.match(script, /console\.warn\(/);
    assert.match(script, /Board view could not be created automatically/);
    assert.match(script, /\+ New view" → "Board"/);
    const ensureIdx = script.indexOf("ensureBoardView();");
    const successIdx = script.indexOf("Board configured successfully");
    assert.ok(ensureIdx > 0 && successIdx > ensureIdx);
  });

  it("documents automatic board view creation in the header comment", () => {
    assert.match(
      script,
      /# Board layout view \("Kanban"\) is created automatically/,
    );
  });

  it("prints next-step instructions for Projects v2 built-in workflows to Backlog", () => {
    assert.match(script, /Auto-add to project/);
    assert.match(script, /Item added to project/);
    assert.match(script, /Status: Backlog/);
  });

  it("final message lists built-in workflows to turn ON and OFF with the reason", () => {
    const successIdx = script.indexOf("Board configured successfully");
    assert.ok(successIdx > 0);
    const finalMessage = script.slice(successIdx);
    for (const name of [
      '"Auto-add to project"',
      '"Item added to project"',
      "Status: Backlog",
      '"Item closed"',
      '"Pull request merged"',
      '"Code review approved"',
      '"Code changes requested"',
    ]) {
      assert.ok(
        finalMessage.includes(name),
        `final message should mention ${name}`,
      );
    }
    assert.match(finalMessage, /disable \(turn OFF\)/);
    assert.match(finalMessage, /"Release"/);
    assert.match(finalMessage, /"Wait"/);
  });

  it("has valid bash syntax and valid embedded JavaScript", () => {
    execFileSync("bash", ["-n", SCRIPT_PATH]);
    const dir = mkdtempSync(join(tmpdir(), "setup-board-"));
    try {
      const jsPath = join(dir, "board.mjs");
      writeFileSync(jsPath, extractNodeHeredoc(script));
      execFileSync(process.execPath, ["--check", jsPath]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps self-hosted .github/scripts/setup-board.sh synced with starter template", () => {
    assert.equal(
      selfScript,
      getExpectedStarterFileText("toheros", ".github/scripts/setup-board.sh"),
    );
    assert.equal(
      script,
      getExpectedStarterFileText("child", ".github/scripts/setup-board.sh"),
    );
  });

  it("audits built-in workflows via --check-workflows (passes when valid, exits 1 with details when misconfigured)", () => {
    const dir = mkdtempSync(join(tmpdir(), "setup-board-audit-"));
    try {
      const mockGhPath = join(dir, "gh");
      writeFileSync(
        mockGhPath,
        `#!/usr/bin/env node
const fs = require("node:fs");
const input = JSON.parse(fs.readFileSync(0, "utf8"));
const q = input.query || "";
const workflows = JSON.parse(process.env.MOCK_WORKFLOWS_JSON || "[]");
if (q.includes("repository(owner:")) {
  process.stdout.write(JSON.stringify({
    data: {
      repository: {
        id: "R_1",
        owner: { id: "O_1", __typename: "Organization", login: "acme" },
        projectsV2: { nodes: [{ id: "PVT_1", number: 1, title: "Acme Kanban", url: "https://github.com/orgs/acme/projects/1" }] }
      }
    }
  }));
} else if (q.includes("projectV2(number:")) {
  process.stdout.write(JSON.stringify({
    data: {
      organization: {
        projectV2: {
          id: "PVT_1",
          number: 1,
          title: "Acme Kanban",
          url: "https://github.com/orgs/acme/projects/1",
          views: { nodes: [{ id: "V_1", name: "Kanban", layout: "BOARD_LAYOUT" }] },
          fields: { nodes: [] }
        }
      }
    }
  }));
} else if (q.includes("workflows(first:")) {
  process.stdout.write(JSON.stringify({
    data: { node: { workflows: { nodes: workflows } } }
  }));
} else {
  process.exit(2);
}
`,
      );
      chmodSync(mockGhPath, 0o755);

      const baseEnv = {
        ...process.env,
        PATH: `${dir}:${process.env.PATH ?? ""}`,
      };

      const passRun = spawnSync(
        "bash",
        [SCRIPT_PATH, "--role", "child", "--check-workflows", "acme/app", "1"],
        {
          cwd: dir,
          encoding: "utf8",
          env: {
            ...baseEnv,
            MOCK_WORKFLOWS_JSON: JSON.stringify([
              { number: 1, name: "Auto-add to project", enabled: true },
              {
                number: 2,
                name: "Auto-add sub-issues to project",
                enabled: true,
              },
              { number: 3, name: "Item added to project", enabled: true },
              { number: 4, name: "Item closed", enabled: false },
              { number: 5, name: "Pull request merged", enabled: false },
              { number: 6, name: "Auto-close issue", enabled: false },
              {
                number: 7,
                name: "Pull request linked to issue",
                enabled: false,
              },
            ]),
          },
        },
      );
      assert.equal(passRun.status, 0, passRun.stderr);
      assert.match(passRun.stdout, /Built-in workflows check passed/);

      const failRun = spawnSync(
        "bash",
        [SCRIPT_PATH, "--role", "child", "--check-workflows", "acme/app", "1"],
        {
          cwd: dir,
          encoding: "utf8",
          env: {
            ...baseEnv,
            MOCK_WORKFLOWS_JSON: JSON.stringify([
              {
                number: 2,
                name: "Auto-add sub-issues to project",
                enabled: true,
              },
              { number: 3, name: "Item added to project", enabled: false },
              { number: 6, name: "Auto-close issue", enabled: true },
              {
                number: 7,
                name: "Pull request linked to issue",
                enabled: true,
              },
            ]),
          },
        },
      );
      assert.equal(failRun.status, 1);
      assert.match(
        failRun.stderr,
        /Turn ON : "Auto-add to project" \(not configured/,
      );
      assert.match(
        failRun.stderr,
        /Turn ON : "Item added to project" \(currently OFF/,
      );
      assert.match(
        failRun.stderr,
        /Turn OFF: "Auto-close issue" \(currently ON/,
      );
      assert.match(
        failRun.stderr,
        /Turn OFF: "Pull request linked to issue" \(currently ON/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("setup-board.sh --role 必須オプション (#1224)", () => {
  function withMockBoardGh<T>(
    fn: (ctx: {
      dir: string;
      env: NodeJS.ProcessEnv;
      readCalls: () => Array<{
        kind: "graphql" | "rest";
        args: string[];
        payload?: {
          query?: string;
          variables?: Record<string, unknown>;
        };
      }>;
    }) => T,
  ): T {
    const dir = mkdtempSync(join(tmpdir(), "setup-board-role-"));
    try {
      const logPath = join(dir, "gh-calls.jsonl");
      writeFileSync(logPath, "", "utf8");
      const mockGhPath = join(dir, "gh");
      writeFileSync(
        mockGhPath,
        [
          "#!/usr/bin/env node",
          'const fs = require("node:fs");',
          `const logPath = ${JSON.stringify(logPath)};`,
          "const args = process.argv.slice(2);",
          'if (args[0] === "repo" && args[1] === "view") {',
          '  process.stdout.write("acme/app");',
          "  process.exit(0);",
          "}",
          'if (args[0] === "api" && args[1] === "graphql") {',
          '  const payload = JSON.parse(fs.readFileSync(0, "utf8"));',
          '  fs.appendFileSync(logPath, JSON.stringify({ kind: "graphql", args, payload }) + "\\n");',
          '  const q = payload.query || "";',
          '  if (q.includes("repository(owner:")) {',
          "    process.stdout.write(JSON.stringify({",
          "      data: {",
          "        repository: {",
          '          id: "R_1",',
          '          owner: { id: "O_1", __typename: "Organization", login: "acme" },',
          "          projectsV2: { nodes: [] }",
          "        }",
          "      }",
          "    }));",
          "    process.exit(0);",
          "  }",
          '  if (q.includes("createProjectV2(")) {',
          "    process.stdout.write(JSON.stringify({",
          "      data: {",
          "        createProjectV2: {",
          "          projectV2: {",
          '            id: "PVT_1",',
          "            number: 1,",
          '            title: "Acme Kanban",',
          '            url: "https://github.com/orgs/acme/projects/1",',
          "            views: { nodes: [] },",
          "            fields: { nodes: [] }",
          "          }",
          "        }",
          "      }",
          "    }));",
          "    process.exit(0);",
          "  }",
          '  if (q.includes("createProjectV2Field(") || q.includes("updateProjectV2Field(")) {',
          "    process.stdout.write(JSON.stringify({",
          '      data: { createProjectV2Field: { projectV2Field: { id: "F_1", name: "Status" } } }',
          "    }));",
          "    process.exit(0);",
          "  }",
          '  if (q.includes("workflows(first:")) {',
          "    process.stdout.write(JSON.stringify({",
          "      data: {",
          "        node: {",
          "          workflows: {",
          "            nodes: [",
          '              { number: 1, name: "Auto-add to project", enabled: true },',
          '              { number: 2, name: "Item added to project", enabled: true }',
          "            ]",
          "          }",
          "        }",
          "      }",
          "    }));",
          "    process.exit(0);",
          "  }",
          "  process.stdout.write(JSON.stringify({ data: {} }));",
          "  process.exit(0);",
          "}",
          'if (args[0] === "api") {',
          '  fs.appendFileSync(logPath, JSON.stringify({ kind: "rest", args }) + "\\n");',
          '  process.stdout.write("{}");',
          "  process.exit(0);",
          "}",
          "process.exit(2);",
          "",
        ].join("\n"),
        "utf8",
      );
      chmodSync(mockGhPath, 0o755);

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        PATH: `${dir}:${process.env.PATH ?? ""}`,
      };
      delete env.REPO_ROLE;
      delete env.ROLE;
      delete env.CHECK_WORKFLOWS_ONLY;
      delete env.BOARD_VIEW_NAME;

      const readCalls = () =>
        readFileSync(logPath, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line));

      return fn({ dir, env, readCalls });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("parent / child 両セットの setup-board.sh が同一内容で実行権限を維持している", () => {
    const childSrc = readFileSync(SCRIPT_PATH, "utf8");
    const parentSrc = readFileSync(PARENT_SCRIPT_PATH, "utf8");
    assert.equal(
      parentSrc,
      getExpectedStarterFileText("parent", ".github/scripts/setup-board.sh"),
    );
    assert.equal(
      childSrc,
      getExpectedStarterFileText("child", ".github/scripts/setup-board.sh"),
    );
    assert.notEqual(statSync(SCRIPT_PATH).mode & 0o111, 0);
    assert.notEqual(statSync(PARENT_SCRIPT_PATH).mode & 0o111, 0);
  });

  it("REPO_ROLE 環境変数・repositories 設定からの自動判定・child フォールバックが残っていない", () => {
    for (const p of [SCRIPT_PATH, PARENT_SCRIPT_PATH]) {
      const content = readFileSync(p, "utf8");
      assert.doesNotMatch(content, /REPO_ROLE/);
      assert.doesNotMatch(content, /repositories/);
      assert.doesNotMatch(content, /:-child\}/);
      assert.doesNotMatch(content, /\?\s*"parent"\s*:\s*"child"/);
    }
  });

  it("--role 省略時（REPO_ROLE 環境変数・config・--check-workflows があっても）および不正値の場合は stderr に Usage を出力して非 0 で終了する", () => {
    withMockBoardGh(({ dir, env, readCalls }) => {
      mkdirSync(join(dir, ".github"), { recursive: true });
      writeFileSync(
        join(dir, ".github", "toheros.config.json"),
        JSON.stringify({
          repositories: { role: "parent", children: ["acme/child"] },
        }),
        "utf8",
      );

      const invalidCases: string[][] = [
        [],
        ["acme/app", "1"],
        ["--check-workflows", "acme/app", "1"],
        ["--role"],
        ["--role", ""],
        ["--role="],
        ["--role", "standalone", "acme/app"],
        ["--role=invalid", "acme/app"],
        ["--unknown", "--role", "child"],
        ["--role", "child", "acme/app", "1", "Title", "extra-arg"],
      ];

      for (const args of invalidCases) {
        const res = spawnSync("bash", [SCRIPT_PATH, ...args], {
          cwd: dir,
          env: { ...env, REPO_ROLE: "parent" },
          encoding: "utf8",
        });
        assert.notEqual(
          res.status,
          0,
          `expected non-zero exit for args: ${JSON.stringify(args)}`,
        );
        assert.match(
          res.stderr,
          /Usage: .*--role <parent\|child>/,
          `expected usage on stderr for args: ${JSON.stringify(args)} (got: ${res.stderr})`,
        );
      }
      assert.deepEqual(readCalls(), []);
    });
  });

  it("--role parent で board.statuses.projectgroup、--role child で board.statuses.taskgroup が Status フィールドに設定され、CHECK_WORKFLOWS_ONLY / BOARD_VIEW_NAME も動作する", () => {
    withMockBoardGh(({ dir, env, readCalls }) => {
      mkdirSync(join(dir, ".github"), { recursive: true });
      writeFileSync(
        join(dir, ".github", "toheros.config.json"),
        JSON.stringify({
          board: {
            owner: "acme",
            projectNumber: 1,
            statuses: {
              projectgroup: "CustomProjectGroup",
              taskgroup: "CustomTaskGroup",
            },
          },
        }),
        "utf8",
      );

      const parentRun = spawnSync(
        "bash",
        [PARENT_SCRIPT_PATH, "--role", "parent", "acme/parent-repo"],
        {
          cwd: dir,
          env: { ...env, BOARD_VIEW_NAME: "ParentKanban" },
          encoding: "utf8",
        },
      );
      assert.equal(parentRun.status, 0, parentRun.stderr);

      const parentCalls = readCalls();
      const parentStatusCall = parentCalls.find(
        (c) =>
          c.kind === "graphql" &&
          c.payload?.query?.includes("createProjectV2Field(") &&
          c.payload?.variables?.name === "Status",
      );
      assert.ok(parentStatusCall, "Status field creation mutation expected");
      const parentOptions = parentStatusCall.payload?.variables
        ?.options as Array<{
        name: string;
        description: string;
      }>;
      assert.equal(parentOptions[0]?.name, "CustomProjectGroup");
      assert.match(parentOptions[0]?.description ?? "", /Parent repository/);

      const restViewCall = parentCalls.find((c) => c.kind === "rest");
      assert.ok(
        restViewCall?.args.includes("name=ParentKanban"),
        "BOARD_VIEW_NAME env var should customize created board view name",
      );
    });

    withMockBoardGh(({ dir, env, readCalls }) => {
      mkdirSync(join(dir, ".github"), { recursive: true });
      writeFileSync(
        join(dir, ".github", "toheros.config.json"),
        JSON.stringify({
          board: {
            owner: "acme",
            projectNumber: 1,
            statuses: {
              projectgroup: "CustomProjectGroup",
              taskgroup: "CustomTaskGroup",
            },
          },
        }),
        "utf8",
      );

      const childRun = spawnSync(
        "bash",
        [SCRIPT_PATH, "acme/child-repo", "--role=child"],
        { cwd: dir, env, encoding: "utf8" },
      );
      assert.equal(childRun.status, 0, childRun.stderr);

      const childCalls = readCalls();
      const childStatusCall = childCalls.find(
        (c) =>
          c.kind === "graphql" &&
          c.payload?.query?.includes("createProjectV2Field(") &&
          c.payload?.variables?.name === "Status",
      );
      assert.ok(childStatusCall, "Status field creation mutation expected");
      const childOptions = childStatusCall.payload?.variables
        ?.options as Array<{
        name: string;
        description: string;
      }>;
      assert.equal(childOptions[0]?.name, "CustomTaskGroup");
      assert.match(childOptions[0]?.description ?? "", /Child\/standalone/);
    });

    // CHECK_WORKFLOWS_ONLY=1 環境変数による非破壊監査モードの回帰確認
    withMockBoardGh(({ dir, env, readCalls }) => {
      const envCheckRun = spawnSync(
        "bash",
        [SCRIPT_PATH, "--role", "child", "acme/app"],
        {
          cwd: dir,
          env: { ...env, CHECK_WORKFLOWS_ONLY: "1" },
          encoding: "utf8",
        },
      );
      // リンク済み Project が無いため Error メッセージを出力し、createProjectV2 を呼ばずに終了する
      assert.equal(envCheckRun.status, 1);
      assert.match(
        envCheckRun.stderr,
        /Could not find a repository-linked Project v2/,
      );
      assert.equal(
        readCalls().some((c) => c.payload?.query?.includes("createProjectV2(")),
        false,
      );
    });
  });
});
