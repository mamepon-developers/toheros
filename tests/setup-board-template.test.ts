import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

const SCRIPT_PATH = join(
  import.meta.dirname,
  "..",
  "templates",
  "caller-repo",
  "child",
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
    assert.equal(selfScript, script);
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
        [SCRIPT_PATH, "--check-workflows", "acme/app", "1"],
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
        [SCRIPT_PATH, "--check-workflows", "acme/app", "1"],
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
