#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   ./.github/scripts/setup-board.sh --role <parent|child> [owner/repo] [project_number] ["Project Title"]
#   ./.github/scripts/setup-board.sh --role <parent|child> --check-workflows [owner/repo] [project_number]
#
# Creates or updates a repository-linked GitHub Projects v2 Kanban board,
# links it to the target repository (never sharing an unlinked Organization board),
# and configures the 8 Status options and Impact / Severity single-select fields:
#   - ProjectGroup / TaskGroup : ORANGE (parent repo: ProjectGroup, child/standalone: TaskGroup)
#   - Backlog    : GRAY
#   - Ready      : BLUE
#   - InProgress : GREEN
#   - InReview   : YELLOW
#   - Release    : PURPLE
#   - Wait       : RED
#   - Done       : PINK
#
# Board layout view ("Kanban") is created automatically via the REST API
# (POST /orgs/{org}|/users/{user_id}/projectsV2/{number}/views, layout=board)
# unless a BOARD_LAYOUT view already exists. Override the name with the
# BOARD_VIEW_NAME env var. If the API call fails, a warning with manual steps
# ("+ New view" → "Board") is printed and the script still exits 0.
# The default "View 1" (table layout) cannot be changed via API and remains.
#
# Built-in workflows audit (read-only):
#   GitHub's GraphQL / REST API exposes `ProjectV2.workflows { name enabled }`
#   for reading, so this script inspects and warns about missing required-ON or
#   conflicting-ON built-in workflows (pass `--check-workflows` to run a
#   non-mutating audit that exits 1 when manual fixes are needed).
#   However, GitHub provides NO API mutation to toggle built-in workflows ON/OFF
#   or to set/read their filter (`is:issue is:open`) and field value
#   (`Status: Backlog`), nor to toggle visible card fields (`Labels`, `Impact`,
#   `Severity`) on a Board view; those steps must be completed in the Web UI.
#
# Prerequisites:
#   `gh` CLI authenticated with `repo` and `project` scopes (or GitHub App token in GH_TOKEN).

usage() {
  echo "Usage: $0 --role <parent|child> [--check-workflows] [owner/repo] [project_number] [project_title]" >&2
}

CHECK_WORKFLOWS_ONLY="${CHECK_WORKFLOWS_ONLY:-0}"
ROLE=""
POS_REPO=""
POS_NUMBER=""
POS_TITLE=""
POS_COUNT=0

while [ $# -gt 0 ]; do
  case "$1" in
    --role)
      if [ $# -lt 2 ]; then
        echo "Error: --role requires a value (parent or child)." >&2
        usage
        exit 1
      fi
      ROLE="$2"
      shift 2
      ;;
    --role=*)
      ROLE="${1#--role=}"
      shift
      ;;
    --check-workflows)
      CHECK_WORKFLOWS_ONLY="1"
      shift
      ;;
    -*)
      echo "Error: Unknown option: $1" >&2
      usage
      exit 1
      ;;
    *)
      POS_COUNT=$((POS_COUNT + 1))
      case "$POS_COUNT" in
        1) POS_REPO="$1" ;;
        2) POS_NUMBER="$1" ;;
        3) POS_TITLE="$1" ;;
        *)
          echo "Error: Unexpected argument: $1" >&2
          usage
          exit 1
          ;;
      esac
      shift
      ;;
  esac
done

if [ "$ROLE" != "parent" ] && [ "$ROLE" != "child" ]; then
  if [ -z "$ROLE" ]; then
    echo "Error: --role <parent|child> is required." >&2
  else
    echo "Error: Invalid --role value '${ROLE}' (expected 'parent' or 'child')." >&2
  fi
  usage
  exit 1
fi

CONFIG_FILE=".github/toheros.config.json"
REPO="${POS_REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)}"

if [ -z "$REPO" ]; then
  usage
  exit 1
fi

REPO_OWNER="${REPO%%/*}"
REPO_NAME="${REPO##*/}"

CFG_OWNER=""
CFG_NUMBER=""
GROUP_STATUS_NAME=""
SYNC_STATUS_NAME=""
if [ -f "$CONFIG_FILE" ]; then
  CFG_OWNER="$(node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String(c?.board?.owner || ""));' "$CONFIG_FILE")"
  CFG_NUMBER="$(node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String(c?.board?.projectNumber || ""));' "$CONFIG_FILE")"
  GROUP_STATUS_NAME="$(node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")),st=c?.board?.statuses||{},role=process.argv[2];process.stdout.write(String((role==="parent"?st.projectgroup:st.taskgroup)||"").trim());' "$CONFIG_FILE" "$ROLE")"
  SYNC_STATUS_NAME="$(node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")),st=c?.board?.statuses||{};process.stdout.write(String(st.sync||"").trim());' "$CONFIG_FILE")"
fi

BOARD_OWNER="${CFG_OWNER:-$REPO_OWNER}"
if [ -z "$BOARD_OWNER" ] || [[ "$BOARD_OWNER" == "<"* ]]; then
  BOARD_OWNER="$REPO_OWNER"
fi
PROJECT_NUMBER="${POS_NUMBER:-$CFG_NUMBER}"
PROJECT_TITLE="${POS_TITLE:-${REPO_NAME} Kanban}"

if [ "$CHECK_WORKFLOWS_ONLY" = "1" ]; then
  echo "Auditing GitHub Projects v2 built-in workflows for ${REPO} (owner: ${BOARD_OWNER}, role: ${ROLE})..."
else
  echo "Configuring GitHub Projects v2 Kanban for ${REPO} (owner: ${BOARD_OWNER}, role: ${ROLE})..."
fi

export REPO_OWNER REPO_NAME BOARD_OWNER PROJECT_NUMBER PROJECT_TITLE CHECK_WORKFLOWS_ONLY ROLE GROUP_STATUS_NAME SYNC_STATUS_NAME

node --input-type=module <<'EOF'
import { execFileSync } from "node:child_process";

const repoOwner = process.env.REPO_OWNER;
const repoName = process.env.REPO_NAME;
const boardOwner = process.env.BOARD_OWNER;
const targetProjectNumber = process.env.PROJECT_NUMBER
  ? Number(process.env.PROJECT_NUMBER)
  : null;
const projectTitle = process.env.PROJECT_TITLE || `${repoName} Kanban`;
const boardViewName = process.env.BOARD_VIEW_NAME || "Kanban";
const checkWorkflowsOnly = process.env.CHECK_WORKFLOWS_ONLY === "1";
const role = process.env.ROLE;
if (role !== "parent" && role !== "child") {
  console.error("Error: Invalid or missing ROLE (expected 'parent' or 'child').");
  process.exit(1);
}
const groupStatusName =
  (process.env.GROUP_STATUS_NAME || "").trim() ||
  (role === "parent" ? "ProjectGroup" : "TaskGroup");
const syncStatusName =
  (process.env.SYNC_STATUS_NAME || "").trim() || "Sync";

function graphql(query, variables = {}) {
  const inputPayload = { query, variables };
  const out = execFileSync("gh", ["api", "graphql", "--input", "-"], {
    input: JSON.stringify(inputPayload),
    encoding: "utf8",
  });
  const parsed = JSON.parse(out);
  if (parsed.errors?.length) {
    throw new Error(JSON.stringify(parsed.errors, null, 2));
  }
  return parsed.data;
}

const repoData = graphql(
  `query($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      id
      owner { id __typename login }
      projectsV2(first: 20) {
        nodes { id number title url }
      }
    }
  }`,
  { owner: repoOwner, name: repoName },
);
const repositoryId = repoData.repository.id;

let ownerId = repoData.repository.owner.id;
let ownerType = repoData.repository.owner.__typename;
if (boardOwner.toLowerCase() !== repoOwner.toLowerCase()) {
  try {
    const orgData = graphql(
      `query($login: String!) { organization(login: $login) { id } }`,
      { login: boardOwner },
    );
    if (orgData?.organization?.id) {
      ownerId = orgData.organization.id;
      ownerType = "Organization";
    }
  } catch {
    const userData = graphql(
      `query($login: String!) { user(login: $login) { id } }`,
      { login: boardOwner },
    );
    ownerId = userData.user.id;
    ownerType = "User";
  }
}

const projectFragment = `
  id
  number
  title
  url
  views(first: 20) {
    nodes { id name layout }
  }
  fields(first: 50) {
    nodes {
      ... on ProjectV2SingleSelectField {
        id
        name
        options { id name color description }
      }
    }
  }
`;

function loadLinkedProject(num) {
  const linked = (repoData?.repository?.projectsV2?.nodes ?? []).filter(
    Boolean,
  );
  const hit = num ? linked.find((p) => p.number === num) : linked[0];
  if (!hit) return null;
  if (checkWorkflowsOnly) return hit;
  try {
    const d = graphql(
      `query($id: ID!) {
        node(id: $id) { ... on ProjectV2 { ${projectFragment} } }
      }`,
      { id: hit.id },
    );
    return d?.node ?? hit;
  } catch {
    return hit;
  }
}

let project = loadLinkedProject(targetProjectNumber);

const normalize = (s) => s.toLowerCase().replace(/[\s_-]+/g, "");

const REQUIRED_ON_WORKFLOWS = [
  {
    name: "Auto-add to project",
    matches: (wfName) =>
      wfName.trim().toLowerCase().startsWith("auto-add to project"),
    hint: `repository: ${repoOwner}/${repoName}, filter: is:issue is:open`,
  },
  {
    name: "Item added to project",
    matches: (wfName) =>
      normalize(wfName) === normalize("Item added to project"),
    hint: "Set value → Status: Backlog",
  },
];

const CONFLICTING_OFF_WORKFLOWS = [
  {
    name: "Item closed",
    reason: 'moves closed items to "Done" and overwrites "Release"',
  },
  {
    name: "Pull request merged",
    reason: 'moves merged PR items to "Done" and overwrites "Release"',
  },
  {
    name: "Pull request linked to issue",
    reason:
      'overwrites Status when a PR is linked and can clobber "Wait" / label sync',
  },
  {
    name: "Auto-close issue",
    reason:
      "auto-closes issues on board Status changes before smoke tests finish",
  },
  {
    name: "Code review approved",
    reason: 'changes Status on review approval and overwrites "Wait"',
  },
  {
    name: "Code changes requested",
    reason: 'changes Status on review changes requested and overwrites "Wait"',
  },
  {
    name: "Item reopened",
    reason: "overwrites Status when an issue is reopened",
  },
];

function inspectBuiltInWorkflows(targetProject) {
  try {
    const wfData = graphql(
      `query($id: ID!) {
        node(id: $id) {
          ... on ProjectV2 {
            workflows(first: 30) {
              nodes { number name enabled }
            }
          }
        }
      }`,
      { id: targetProject.id },
    );
    const nodes = (wfData?.node?.workflows?.nodes ?? []).filter(Boolean);

    const missingOn = [];
    for (const req of REQUIRED_ON_WORKFLOWS) {
      const matched = nodes.filter((w) => req.matches(String(w.name || "")));
      if (!matched.some((w) => w.enabled === true)) {
        missingOn.push({
          ...req,
          state: matched.length > 0 ? "currently OFF" : "not configured",
        });
      }
    }

    const conflictingOn = [];
    for (const wf of nodes) {
      if (wf.enabled !== true) continue;
      const rule = CONFLICTING_OFF_WORKFLOWS.find(
        (c) => normalize(c.name) === normalize(String(wf.name || "")),
      );
      if (rule) {
        conflictingOn.push({ name: wf.name, reason: rule.reason });
      }
    }

    if (missingOn.length === 0 && conflictingOn.length === 0) {
      console.log(
        '  ✔ Built-in workflows check passed ("Auto-add to project": ON, "Item added to project": ON, conflicting workflows: OFF)',
      );
      console.log(
        '    (Note: GitHub API cannot inspect workflow filters/values; verify filter "is:issue is:open" and "Status: Backlog" in Web UI.)',
      );
      return { passed: true, inspected: true };
    }

    const lines = [
      `  ⚠ Built-in workflows need manual update in Web UI (${targetProject.url} → "..." → "Workflows"):`,
      "    (GitHub API provides no mutation to toggle Projects v2 built-in workflows automatically.)",
    ];
    for (const item of missingOn) {
      lines.push(
        `    - Turn ON : "${item.name}" (${item.state} — ${item.hint})`,
      );
    }
    for (const item of conflictingOn) {
      lines.push(
        `    - Turn OFF: "${item.name}" (currently ON — ${item.reason})`,
      );
    }
    console.warn(lines.join("\n"));
    return { passed: false, inspected: true };
  } catch (err) {
    const reason = String(err?.stderr || err?.message || err).trim();
    console.warn(
      `  ⚠ Could not inspect built-in workflows via GraphQL (${reason}). Check Web UI manually.`,
    );
    return { passed: false, inspected: false };
  }
}

if (checkWorkflowsOnly) {
  if (!project) {
    project = loadLinkedProject(null);
  }
  if (!project) {
    console.error(
      `Error: Could not find a repository-linked Project v2 for ${repoOwner}/${repoName} (projectNumber: ${targetProjectNumber ?? "auto"}).`,
    );
    process.exit(1);
  }
  console.log(
    `Project #${project.number} ("${project.title}"): ${project.url}`,
  );
  const audit = inspectBuiltInWorkflows(project);
  if (!audit.passed) {
    process.exit(1);
  }
  process.exit(0);
}

if (!project) {
  console.log(`Creating new Project v2 "${projectTitle}" under ${boardOwner}...`);
  const created = graphql(
    `mutation($ownerId: ID!, $title: String!, $repositoryId: ID!) {
      createProjectV2(input: { ownerId: $ownerId, title: $title, repositoryId: $repositoryId }) {
        projectV2 { ${projectFragment} }
      }
    }`,
    { ownerId, title: projectTitle, repositoryId },
  );
  project = created.createProjectV2.projectV2;
} else {
  console.log(`Updating existing Project #${project.number} ("${project.title}")...`);
  try {
    graphql(
      `mutation($projectId: ID!, $repositoryId: ID!) {
        linkProjectV2ToRepository(input: { projectId: $projectId, repositoryId: $repositoryId }) {
          repository { id }
        }
      }`,
      { projectId: project.id, repositoryId },
    );
  } catch {
    // Already linked
  }
}

const desiredFields = [
  {
    name: "Status",
    options: [
      {
        name: groupStatusName,
        color: "ORANGE",
        description:
          role === "parent"
            ? "Parent repository umbrella issue (ProjectGroup); decomposed into child Project / cross-repo TaskGroup issues when AI-labeled"
            : "Child/standalone repository umbrella issue (TaskGroup); decomposed into child Task sub-issues when AI-labeled",
      },
      ...(role === "parent"
        ? [
            {
              name: syncStatusName,
              color: "BLUE",
              description:
                "Parent repository cross-repo sync issue; emits 1 issue per impacted child repository and closes when all child issues close",
            },
          ]
        : []),
      { name: "Backlog", color: "GRAY", description: "AI specification research / backlog" },
      { name: "Ready", color: "BLUE", description: "Approved by human; triggers AI Implementer for AI-tagged issues" },
      { name: "InProgress", color: "GREEN", description: "AI implementation and quality gates in progress" },
      { name: "InReview", color: "YELLOW", description: "PR created; AI diff review gate and human approval" },
      { name: "Release", color: "PURPLE", description: "Auto-merged upon human approval; completion state for child/standalone tasks" },
      { name: "Wait", color: "RED", description: "Escalated for human judgment or error resolution" },
      { name: "Done", color: "PINK", description: "Completion state for Project parent issues (moved when the integration PR is merged, or on manual Close)" },
    ],
  },
  {
    name: "Impact",
    options: [
      { name: "Low", color: "GREEN", description: "System Impact: Low" },
      { name: "Medium", color: "YELLOW", description: "System Impact: Medium" },
      { name: "High", color: "RED", description: "System Impact: High" },
    ],
  },
  {
    name: "Severity",
    options: [
      { name: "Low", color: "GREEN", description: "Business/Functional Severity: Low" },
      { name: "Medium", color: "YELLOW", description: "Business/Functional Severity: Medium" },
      { name: "High", color: "RED", description: "Business/Functional Severity: High" },
    ],
  },
];

for (const spec of desiredFields) {
  const existing = (project.fields?.nodes ?? []).find(
    (f) => f?.name && normalize(f.name) === normalize(spec.name),
  );

  if (existing?.id) {
    const mergedOptions = spec.options.map((opt) => {
      const prev = (existing.options ?? []).find(
        (o) => normalize(o.name) === normalize(opt.name),
      );
      return prev?.id ? { id: prev.id, ...opt } : opt;
    });
    graphql(
      `mutation($fieldId: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]) {
        updateProjectV2Field(input: { fieldId: $fieldId, singleSelectOptions: $options }) {
          projectV2Field { ... on ProjectV2SingleSelectField { id name } }
        }
      }`,
      { fieldId: existing.id, options: mergedOptions },
    );
    console.log(`  ✔ Updated field "${spec.name}" (${spec.options.map((o) => `${o.name}:${o.color}`).join(", ")})`);
  } else {
    graphql(
      `mutation($projectId: ID!, $name: String!, $options: [ProjectV2SingleSelectFieldOptionInput!]) {
        createProjectV2Field(input: {
          projectId: $projectId,
          name: $name,
          dataType: SINGLE_SELECT,
          singleSelectOptions: $options
        }) {
          projectV2Field { ... on ProjectV2SingleSelectField { id name } }
        }
      }`,
      { projectId: project.id, name: spec.name, options: spec.options },
    );
    console.log(`  ✔ Created field "${spec.name}" (${spec.options.map((o) => `${o.name}:${o.color}`).join(", ")})`);
  }
}

// GraphQL has no mutation to create/update Projects v2 views, and the default
// "View 1" is always TABLE_LAYOUT. Add a Board layout view via the REST API.
function ensureBoardView() {
  const views = project.views?.nodes ?? [];
  const existingBoard = views.find((v) => v?.layout === "BOARD_LAYOUT");
  if (existingBoard) {
    console.log(`  ✔ Board view already exists ("${existingBoard.name}")`);
    return;
  }

  try {
    let ownerPath;
    if (ownerType === "Organization") {
      ownerPath = `/orgs/${encodeURIComponent(boardOwner)}`;
    } else {
      const userId = execFileSync(
        "gh",
        ["api", `/users/${encodeURIComponent(boardOwner)}`, "-q", ".id"],
        { encoding: "utf8" },
      ).trim();
      if (!userId) throw new Error(`Could not resolve user id for ${boardOwner}`);
      ownerPath = `/users/${userId}`;
    }
    const viewsPath = `${ownerPath}/projectsV2/${project.number}/views`;
    execFileSync(
      "gh",
      [
        "api", "-X", "POST", viewsPath,
        "-H", "X-GitHub-Api-Version: 2022-11-28",
        "-f", `name=${boardViewName}`,
        "-f", "layout=board",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    console.log(`  ✔ Created board view "${boardViewName}"`);
  } catch (err) {
    const reason = String(err?.stderr || err?.message || err).trim();
    console.warn(
      `  ⚠ Board view could not be created automatically (${reason}).\n` +
        `    Open ${project.url}, click "+ New view" → "Board", and name it "${boardViewName}".\n` +
        `    The Board layout groups columns by the Status field by default.`,
    );
  }
}

ensureBoardView();
inspectBuiltInWorkflows(project);

console.log(`Board configured successfully: ${project.url} (projectNumber: ${project.number})`);
console.log(
  `  Next step (manual Web UI — GitHub API does not support modifying built-in workflows):\n` +
    `  Open ${project.url} → "..." (top-right) → "Workflows", and enable:\n` +
    `    1. "Auto-add to project" (repository: ${repoOwner}/${repoName}, filter: is:issue is:open)\n` +
    `    2. "Item added to project" (Set value → Status: Backlog)\n` +
    `  Then disable (turn OFF) the following built-in workflows:\n` +
    `    - "Item closed"\n` +
    `    - "Pull request merged"\n` +
    `    - "Pull request linked to issue"\n` +
    `    - "Auto-close issue"\n` +
    `    - "Code review approved"\n` +
    `    - "Code changes requested"\n` +
    `    - "Item reopened"\n` +
    `    (If left ON, they overwrite the Status set by toheros's label sync,\n` +
    `     e.g. "Release" on issue close or "Wait" on errors, or close issues prematurely.)\n` +
    `  After updating in Web UI, run: bash .github/scripts/setup-board.sh --role ${role} --check-workflows ${repoOwner}/${repoName} ${project.number}`,
);
EOF
