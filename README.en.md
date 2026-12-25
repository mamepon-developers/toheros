# Toheros

**A magic workflow that reduces toil and makes tasks disappear 🪄**

**A set of shared workflow modules for loop engineering with GitHub Projects v2 × GitHub Actions × GitHub App × Anthropic × TypeScript**

[![Toheros Overview](docs/slide-cover.svg)](https://mamepon-developers.github.io/toheros/)

## Overview

Just add a label to an Issue, and the AI carries it through implementation → PR creation → revisions → merge. Run the scripts to get the Kanban board and labels ready, create a GitHub App and install it on your repository, and connect Claude authentication. From there, everything runs on the Kanban board: the AI creates Issues, opens PRs, handles review feedback, and takes work all the way to release. For larger Issues, adding the Project label makes it the parent Issue and automatically breaks the work down into child Issues.

## Concept

- **Humans make the "decisions"**:
  - Hand an Issue to the AI; if you judge its importance or impact to be high, turn it into a Project and review the PRs that are created
- **The AI does the "work"**:
  - Splitting a Project into child Issues, drafting specs, implementing, verifying, addressing review comments, closing completed work, and filing improvement ideas
- **When in doubt, it "stops"**:
  - It interrupts the work, moves the status to Wait, and escalates to a human via an Issue comment

## Approach

- **Visible progress and separated settings**: Track progress across 8 statuses on a GitHub Projects v2 Kanban board
- **Easy to configure**: Product-specific settings such as the Kanban board, commands, protected files, and reviewers are kept in the adopting repository
- **Product-agnostic**: Usable for any development; only the GitHub Actions configuration lives on the product side

---

This English `README.en.md` is automatically translated from the Japanese original, `README.md`.

[日本語](README.md)

---

## Table of Contents

1. [Overall Structure](#1-overall-structure)
2. [Functional Requirements](#2-functional-requirements)
3. [Non-Functional Requirements](#3-non-functional-requirements)
4. [Workflow Classification and Responsibilities](#4-workflow-classification-and-responsibilities)
5. [Directory Structure](#5-directory-structure)
6. [Architecture Diagrams](#6-architecture-diagrams)
7. [Installation Guide](#7-installation-guide)
8. [Configuration Reference](#8-configuration-reference)
9. [Developing This Repository](#9-developing-this-repository)
10. [License](#10-license)

---

## 1. Overall Structure

This repository (the workflow engine) and the product repositories that actually adopt it are managed separately. They work as is even when the Organizations are different.

```mermaid
flowchart LR
    Human["👤 Developer"]

    subgraph ProductOrg["ProductOrg"]
        Repo["📦 Product Repo"]
        Board["📋 Projects v2"]
        Bot["🤖 GitHub App"]
    end

    subgraph EngineOrg["WorkflowOrg"]
        Engine["⚙️ Toheros (Public)"]
    end

    subgraph Anthropic["Anthropic"]
        Claude["🧠 Claude OIDC"]
    end

    Human -->|"Issue/ Review / Close"| Repo
    Repo -->|"workflow_call"| Engine
    Repo <-->|"PR/ Labels"| Bot
    Bot -->|"GraphQL"| Board
    Bot -.->|"Review Request"| Human
    Repo -->|"OIDC JWT"| Claude
```

| Component | Location | Role |
| :--- | :--- | :--- |
| **This repository** | Public | Holds the workflow engine, TypeScript code, prompts, and templates. Because it is Public, it can be called without a token even from a Private repository in a different Org. |
| **Product repository** | Private / Public | Only holds the calling workflows (9 files) and the configuration file `.github/toheros.config.json`. |
| **Kanban board (GitHub Projects v2)** | Organization | Created in the product-side Org. Owning it at the Org level lets it be updated with GitHub App permissions alone, so no personal PAT is needed. |
| **GitHub App (Bot)** | Product-side Org | A bot account that performs the AI's operations. It issues a token valid for one hour per job, and because PRs and commits are made under the bot's name, **a human can Approve the PRs themselves**. |
| **Anthropic (OIDC authentication)** | Anthropic Console | A mechanism in which Anthropic verifies the temporary GitHub Actions token and issues credentials. No fixed API key management or rotation is needed. |

---

## 2. Functional Requirements

### Details for each status

The Kanban board on GitHub Projects v2 consists of the following 8 columns, from left to right.

```mermaid
block-beta
  columns 8

  block:col_project
    columns 1
    h_project["Project"]
    m_project["Parent Issue umbrella Issue<br/>Adding AI splits into child Issues"]
    space
    p1("Introduce OIDC auth foundation<br/>#110 (1/4) · 🤖")
    p2("Multilingual template support<br/>#120 (2/5) · 🤖")
    p3("Separate DI container into 6 layers<br/>#130 (3/6) · 🤖")
    p4("Build cache mechanism<br/>#140 (0/3) · 👤")
    p5("Externalize PR templates<br/>#150 (1/3) · 🤖")
  end

  block:col_backlog
    columns 1
    h_backlog["Backlog"]
    m_backlog["Spec research / backlog<br/>AI drafts spec from empty body"]
    space
    b1("Add boundary value tests<br/>#201 · 🤖")
    b2("Add per-role model settings<br/>#202 · 🤖")
    b3("Normalize numeric settings<br/>#203 · 🤖")
    b4("Extract shared constants into VOs<br/>#204 · 🤖")
    b5("Add notes to installation guide<br/>#205 · 👤")
  end

  block:col_ready
    columns 1
    h_ready["Ready"]
    m_ready["Spec approved by a human<br/>Waiting for AI implementation to start"]
    space
    r1("Tune API retry interval<br/>#191 · 👤")
    r2("Skip empty commands<br/>#192 · 👤")
    r3("Add locale aliases<br/>#193 · 👤")
    r4("Unify output formatting<br/>#194 · 👤")
    r5("Unit tests for Gate 1 checks<br/>#195 · 👤")
  end

  block:col_inprogress
    columns 1
    h_inprogress["InProgress"]
    m_inprogress["AI implementing / fixing code<br/>Running quality gates"]
    space
    ip1("Implement branch name validation<br/>#181 · 🤖")
    ip2("Fix CRLF check update<br/>#182 · 🤖")
    ip3("Revert unedited diffs<br/>#183 · 🤖")
    ip4("Fix types from review feedback<br/>#184 · 🤖")
    ip5("Sub-issues hierarchy tests<br/>#185 · 🤖")
  end

  block:col_inreview
    columns 1
    h_inreview["InReview"]
    m_inreview["PR created / diff audit<br/>Waiting for human review"]
    space
    ir1("Implement automatic Kanban sync<br/>#171 · 👤")
    ir2("Variable expansion in integration PR body<br/>#172 · 👤")
    ir3("Prevent exclusive label conflicts<br/>#173 · 👤")
    ir4("Separate Client layer abstraction<br/>#174 · 👤")
    ir5("Auto-reply with revision summary<br/>#175 · 👤")
  end

  block:col_release
    columns 1
    h_release["Release"]
    m_release["Auto-merge / connectivity check<br/>Standalone / child Issue complete"]
    space
    rel1("Implement domain VOs<br/>#154 · 🤖")
    rel2("pnpm and CLI cache<br/>#155 · 🤖")
    rel3("Auto-create Board view<br/>#156 · 🤖")
    rel4("Auto-reflect acceptance criteria<br/>#157 · 🤖")
    rel5("Prevent conflicts when drafting specs<br/>#158 · 🤖")
  end

  block:col_wait
    columns 1
    h_wait["Wait"]
    m_wait["Needs decision / error occurred<br/>Waiting for human answer or resolution"]
    space
    w1("Decide on DB schema change<br/>#161 · 👤")
    w2("Risk of auth permission change<br/>#162 · 👤")
    w3("Detect protected path change<br/>#163 · 👤")
    w4("Human decision on spec branching<br/>#164 · 👤")
    w5("Resolve rebase conflict<br/>#165 · 👤")
  end

  block:col_done
    columns 1
    h_done["Done"]
    m_done["Integration PR merged<br/>Parent Issue completed"]
    space
    d1("Auto-draft spec from empty body<br/>#41 (4/4 100%)")
    d2("Make branches / PRs configurable<br/>#60 (2/2 100%)")
    d3("Staged dev on integration branch<br/>#64 (7/7 100%)")
    d4("Revamp to 6-layer DIP structure<br/>#152 (14/14 100%)")
    d5("Migrate to pnpm and parallel CI<br/>#170 (5/5 100%)")
  end

  classDef card fill:#ffffff,stroke:#d0d7de,color:#1f2328,stroke-width:1px
  class p1,p2,p3,p4,p5,b1,b2,b3,b4,b5,r1,r2,r3,r4,r5,ip1,ip2,ip3,ip4,ip5,ir1,ir2,ir3,ir4,ir5,rel1,rel2,rel3,rel4,rel5,w1,w2,w3,w4,w5,d1,d2,d3,d4,d5 card

  style col_project fill:#fff4e6,stroke:#fb8500,stroke-width:2px
  style h_project fill:#fb8500,stroke:#d97200,color:#ffffff,font-weight:bold
  style m_project fill:#ffe8cc,stroke:#fb8500,color:#7c3a00

  style col_backlog fill:#f6f8fa,stroke:#8c959f,stroke-width:2px
  style h_backlog fill:#cfd3d7,stroke:#8c959f,color:#1f2328,font-weight:bold
  style m_backlog fill:#eaeef2,stroke:#8c959f,color:#24292f

  style col_ready fill:#ddf4ff,stroke:#0969da,stroke-width:2px
  style h_ready fill:#0969da,stroke:#0550ae,color:#ffffff,font-weight:bold
  style m_ready fill:#b6e3ff,stroke:#0969da,color:#0550ae

  style col_inprogress fill:#dafbe1,stroke:#1a7f37,stroke-width:2px
  style h_inprogress fill:#1a7f37,stroke:#116329,color:#ffffff,font-weight:bold
  style m_inprogress fill:#aceebb,stroke:#1a7f37,color:#116329

  style col_inreview fill:#fff8c5,stroke:#d4a72c,stroke-width:2px
  style h_inreview fill:#fbca04,stroke:#bf8700,color:#1f2328,font-weight:bold
  style m_inreview fill:#fae17d,stroke:#bf8700,color:#4d2d00

  style col_release fill:#fbefff,stroke:#8250df,stroke-width:2px
  style h_release fill:#8250df,stroke:#6639ba,color:#ffffff,font-weight:bold
  style m_release fill:#ecd8ff,stroke:#8250df,color:#512a97

  style col_wait fill:#ffebe9,stroke:#cf222e,stroke-width:2px
  style h_wait fill:#cf222e,stroke:#a40e26,color:#ffffff,font-weight:bold
  style m_wait fill:#ffcecb,stroke:#cf222e,color:#82071e

  style col_done fill:#ffeff7,stroke:#bf3989,stroke-width:2px
  style h_done fill:#f778ba,stroke:#bf3989,color:#1f2328,font-weight:bold
  style m_done fill:#ffd3eb,stroke:#bf3989,color:#772057
```

The role of each status (column) and the workflow it triggers are as follows.

| Status | Label | Operated by | Trigger | Role and workflow triggered |
| :--- | :--- | :---: | :--- | :--- |
| **`TaskGroup` / `ProjectGroup`** | `status:taskgroup` / `status:projectgroup` | 👤🤖 | `status:taskgroup` (`status:projectgroup` in the parent Repo) (+ `AI`) is added | A parent unit that bundles multiple child Issues (parent repository: parent = `ProjectGroup`, child = `Project`; child / single repository: parent = `TaskGroup`, child = `Task`). In child / single repositories, the parent integration branch `ai/project-<N>` (`branches.projectBase`) is created automatically if it does not exist yet, and when combined with `AI`, the Issue is automatically decomposed into multiple child Issues (Sub-issues) within the guardrails (`issue-decompose-project.yml` / `board-sync.yml`). In a repository that has adopted the parent starter, `status:projectgroup` + `AI` (without `status:sync`) launches only `issue-decompose-group.yml`, which creates `Backlog` child Issues (without the `AI` label) within the same repository for each `##` heading in the body (or each incomplete `- [ ]` if there are none). The integration PR is created once all child Issues reach `Release`. |
| **`Backlog`** | `status:backlog` | 👤🤖 | Issue created / `AI` added to an empty-body Issue | Placed automatically by the standard Projects v2 Workflows when an Issue is created. When `AI` is added to an Issue with an empty body (or only an HTML comment), it appends the spec, acceptance criteria, and Impact / Severity (`issue-write-spec.yml`; filled-in specs are never overwritten). If `spec-decider` or `spec-writer` finds that a human decision is needed, it adds `human-decision-required` while the Issue stays in `Backlog`, automatically removes the `AI` label, and posts to the Issue comments in a unified format (categorized by `decision_items`, with a list of questions, options, a recommended option, the rationale for the recommendation, and steps to resume); no body banner is used. |
| **`Ready`** | `status:ready` | 👤 | `status:ready` (+ `AI`) added | Regardless of whether the `AI` label is present, the corresponding `feature/tag-<x.y.z>` (and, for a child Issue, the parent integration branch if not yet created) is created automatically. An Issue with `AI` starts implementation (`issue-implement.yml`); before starting, it checks for a remaining `human-decision-required` and the risk table, and moves ineligible Issues to `Wait`. |
| **`InProgress`** | `status:inprogress` | 🤖 | Implementation started / `Request changes` or CI failure on the PR | Implements the code or fixes review feedback / CI failures, and runs the `lint` / `typecheck` / `build` quality gates. Full regression `test` runs are delegated to CI, and CI failures trigger automatic self-repair from masked, truncated Check Run summaries (`issue-implement.yml` / `pr-revise.yml`). |
| **`InReview`** | `status:inreview` | 🤖👤 | PR created / updated | Immediately after creating the PR, reflects the PR link in the `## Pull Request` section of its own Issue (and the parent Issue), assigns reviewers, updates the acceptance criteria, and checks the diff. The result is recorded on the Issue, and if it passes, `auto-release:eligible` is added to the PR to await human review (`pr-review.yml`). When `gate3.enabled: true` and all conditions are met, the PR is auto-merged without waiting for a human Approve (`pr-auto-merge.yml`). |
| **`Release`** | `status:release` | 🤖👤 | PR merged (by the Bot / manually by a human) / child or standalone Issue closed | The **completed state for child Issues, standalone Issues, and parent Issues whose child Issues are in other repositories (`status:sync`, etc.)**. Regardless of whether the `AI` label is present and whether the merge is by the Bot or manually by a human, a child Issue is closed immediately after the merge into the integration branch and a standalone Issue immediately after the merge into the `tag` branch. On a `tag` merge, the release-candidate PR is created/updated, and `release-deploy.yml` performs smoke verification and has Haiku determine whether a next Issue needs to be filed. |
| **`Wait`** | `status:wait` | 🤖👤 | A problem occurred / `status:wait` added | The **waiting-for-human-decision state**. In all stages alike, the AI adds `human-decision-required`, removes the `AI` label, and posts only to the Issue comments in a unified format (with options, a recommended option, and steps to resume); on the PR side it does not comment and manages the state with labels and Check Runs. Work resumes when a human answers, removes `human-decision-required`, and re-adds `AI` and the resume label. |
| **`Done`** | `status:done` | 🤖👤 | Integration PR merged (by the Bot / manually by a human) / Project closed | The **completed state for parent Issues that have child Issues in the same repository (`TaskGroup` / `ProjectGroup`)**. Immediately after the integration PR created once all child Issues reach `Release` is merged into the `tag` branch (both a Bot merge on Approve of a parent with `AI` and a manual merge by a human), or when the parent Issue is closed, it is closed at once and transitions to `Done`. |

The main cases that transition to `Wait` (an Issue in `Backlog` is not moved to `Wait`; transitions happen only from `Ready` onward):

- When `AI` + `status:ready` is added while the `human-decision-required` label is still present
- When the risk table (`Impact × Severity`) judges that "a human should handle it"
- When a quality gate such as `lint` / `typecheck` / `build` / `test`, or a required acceptance criterion, fails
- When a protected file was changed, or the number of changed files or lines exceeds the limit
- When automatic fixes triggered by `Request changes` exceed the limit (`maxReviewIterations`)
- When a rebase conflict at merge time cannot be resolved automatically
- When the post-release smoke test fails

### Basic flow (state transitions across 8 statuses)

The Kanban board manages progress with 8 statuses, and the completion status differs depending on the unit of the task.

- **Completion of a standalone Issue / child Issue**: **`Release`** is the final (completed) state.
- **Completion of a parent Issue**: For a parent that has child Issues in the same repository (`TaskGroup` / `ProjectGroup`), the completed state is **`Done`**; for a parent whose child Issues are only in other repositories (`status:sync`, etc.), it is **`Release`**. When an Issue synced from a parent repository is split into a `TaskGroup` in a child repository, it is `Done`. In judging the completion of a parent, a child Issue counts as complete whether it is `Release` or `Done`. This rule applies only to future state transitions; Issues that are already `Done` are not rewritten.
- **Hierarchy spanning multiple repositories (Cross-Repo)**: In a parent repository (`repositories.children` is configured, or `repositories.role: "parent"`), the parent umbrella Issue is called **`ProjectGroup`** (`status:projectgroup`); in child repositories and single repositories (only `repositories.parents`, `repositories.role: "child"`, or `repositories` not set), the parent umbrella Issue is called **`TaskGroup`** (`status:taskgroup`). The Kanban (Projects v2) refers individually to the **Kanban linked to each repository itself (`repository.projectsV2`)** rather than to a shared Organization-wide board. In child / single repositories, `issue-decompose-project.yml` is launched by `status:taskgroup` (or `status:projectgroup`) + `AI` and automatically creates **Task sub-Issues within the same repository** and the integration branch `ai/project-<N>`. On the other hand, a parent repository that has adopted the parent starter (`templates/caller-repo/parent/`) follows one of the following two routes.
  - **Parent-Repo-only decomposition (`issue-decompose-group.yml` / `split-parent-project`)**:
    - **Launch condition**: Only this new workflow is launched **when a parent Issue has both `status:projectgroup` and `AI` (regardless of the order in which they are added)**. It is not launched for Issues with `status:sync`, and the existing `issue-decompose-project.yml` of the parent starter is not launched by `status:projectgroup` (`status:sync` and `status:taskgroup` + `AI` launch the existing `issue-decompose-project.yml` as before). Also, no child Issues are created when the label is added by an untrusted operator without write permission.
    - **Splitting rules (mechanical splitting by syntax parsing, without Claude)**: (1) if the parent Issue body has one or more `##` headings, one child Issue is created per `##` heading; (2) only when there are no `##` headings, one is created per incomplete checklist item (`- [ ]`); (3) if both are 0, no child Issue is created, and processing stops after posting a `Wait` (`human-decision-required`) comment (`##` and `- [ ]` inside code blocks, HTML comments, and the engine's managed blocks are excluded). Each created child Issue is given `status:backlog` (the `AI` label is not added), linked as a Sub-issue of the parent Issue, and its Status on the board is synced to `Backlog` (no integration branch or Issues in child repositories are created; it is idempotent and creates only the missing ones on re-runs).
    - **Operational note (`##` headings in the parent Issue)**: Since there is no rule to exclude template sections (overview, test plan, etc.), **use `##` headings in a parent Issue only for "units of development" (the features or experience areas you want to split)**.
  - **1Repo1Issue synchronization to child repositories (`status:sync`)**: When **`status:sync`** is added to a parent Issue (the `AI` label is not required), it is synced to the blue-toned Kanban status **`Sync`** (the name can be changed with `board.statuses.sync`; defaults to `"Sync"`), and then the AI determines which child repositories in `repositories.children` are affected and idempotently files exactly one Issue per affected child repository (**1Repo1Issue**, without the `AI` label, with a cross-reference marker and Cross-Repo Sub-issue linking); once all of the filed child repository Issues are closed, the parent Issue is also automatically synced to `Release` (`status:release`) and closed. (Note that child Issues whose parent is in the same repository are currently not covered by `status:sync`.)
    - **Risk assessment shown on child Issues**: The body of each newly created child Issue shows a table of "Initial Impact / Initial Severity / Next action (human)" and a "**Version impact (SemVer)**: `version:*`" line (the values are the same for all child Issues). The values are inherited from the parent Issue. For Impact / Severity, the assessment table in the parent body takes precedence, and items that cannot be read from it are filled in from the parent's `impact:*` / `severity:*` labels. The version impact is the parent's `version:*` label as it was before sync replaced it with the AI-determined value. Items with no value are shown as `-`. Child Issue labels are still assigned from the AI-determined values for each child as before, so they may differ from what the body shows (the bodies of already filed child Issues are not updated on re-runs).
- **Completion of a parent Issue (`TaskGroup` / `ProjectGroup`)**: The PRs of child Issues are stacked onto an integration branch `ai/project-<parent Issue number>` (default; changeable via `branches.projectBase`), and once all child Issues reach `Release`, an integration PR (integration branch → `feature/tag-<x.y.z>`) is created. **At the moment a human reviews and approves this integration PR, the Bot merges it, and the smoke test passes** (or when the parent Issue is closed manually), it becomes **`Done`** and is complete (the only merge a human performs themselves is the release PR from `feature/tag-<x.y.z>` → `develop`).
- **Legend**: Thick arrows `==>` (`👤`) represent **human operations** (adding a label or merging/closing an integration PR), solid arrows `-->` (`🤖`) represent normal **workflow** transitions, and dotted arrows `-.->` (`🤖`) represent **workflow** escalations to `Wait` (in a parent repository, `TaskGroup` / `status:taskgroup` are replaced with `ProjectGroup` / `status:projectgroup`).

<!-- toheros:state-diagram:start -->
```mermaid
flowchart LR
    PRJ["TaskGroup"]
    B["Backlog"]
    RD["Ready"]
    IP["InProgress"]
    IR["InReview"]
    REL["Release"]
    W["Wait"]
    DN["Done"]
    PRJ ~~~ B ~~~ RD ~~~ IP ~~~ IR ~~~ REL ~~~ W ~~~ DN
    PRJ ==>|"👤 Close → status:done"| DN
    B ==>|"👤 status:taskgroup"| PRJ
    B ==>|"👤 status:ready"| RD
    W ==>|"👤 status:taskgroup"| PRJ
    W ==>|"👤 status:ready"| RD
    PRJ -->|"🤖 1. project-decomposer<br/>🤖 6/7/9. advance-parent"| PRJ
    PRJ -->|"🤖 6/7/9. advance-parent"| IP
    PRJ -->|"🤖 6/7/9. advance-parent"| IR
    PRJ -->|"🤖 6/7/9. advance-parent"| W
    PRJ -->|"🤖 6. approve-release<br/>🤖 6/7/9. advance-parent"| DN
    B -->|"🤖 2. spec-writer"| B
    B -->|"🤖 6. approve-release"| REL
    RD -->|"🤖 3. implementer"| IP
    RD -->|"🤖 6. approve-release"| REL
    IP -->|"🤖 3. implementer<br/>🤖 5. revise-pr"| IR
    IP -->|"🤖 6. approve-release"| REL
    IR -->|"🤖 5. revise-pr"| IP
    IR -->|"🤖 4. review-gate"| IR
    IR -->|"🤖 6. approve-release<br/>🤖 7. auto-merge-gate3"| REL
    REL -->|"🤖 8. deploy-and-loop"| REL
    W -->|"🤖 5. revise-pr"| IP
    W -->|"🤖 4. review-gate"| IR
    W -->|"🤖 6. approve-release"| REL
    PRJ -.->|"🤖 1. project-decomposer"| W
    RD -.->|"🤖 3. implementer"| W
    IP -.->|"🤖 3. implementer<br/>🤖 5. revise-pr"| W
    IR -.->|"🤖 4. review-gate<br/>🤖 5. revise-pr<br/>🤖 6. approve-release<br/>🤖 7. auto-merge-gate3"| W
    REL -.->|"🤖 8. deploy-and-loop"| W
```
<!-- toheros:state-diagram:end -->

### From start to finish of one Issue (or Project)

| # | Title | Who | What happens | Status |
| :---: | :--- | :---: | :--- | :--- |
| 0 | **Split Project** | 👤🤖 | (For large developments) Create a parent Issue with `status:taskgroup` (`status:projectgroup` in the parent Repo) and add `AI` → the AI automatically splits it into multiple child Issues (Sub-issues) and creates the integration branch `ai/project-<parent Issue number>` (adds an uncreated placeholder under a `## Pull Request` heading at the top of the parent Issue body) | `TaskGroup` / `ProjectGroup` → children are `Backlog` |
| 1 | **File an Issue** | 👤 | (For a standalone task) Create an Issue with an empty body (write any supplementary content in comments) and add the `AI` label | `Backlog` |
| 2 | **Write the spec** | 🤖 | Reads the code and Issue comments, appends the spec and acceptance criteria to the Issue body, and adds `status:backlog` and the Impact / Severity labels | `Backlog` |
| 3 | **Approve the spec** | 👤 | Review the content and add the `status:ready` label (the `AI` label stays) | `Ready` |
| 4 | **Implement** | 🤖 | Implements on the branch `ai/issue-<number>` (changeable via `branches.issue` / `branches.childIssue`) and runs `lint` / `typecheck` / `build` / `test` | `InProgress` |
| 5 | **Create the PR** | 🤖 | Creates a PR, adds the `AI` label, and assigns reviewers (the PR base for a child Issue is `ai/project-<N>`). Reflects the acceptance-criteria checks and the PR link in the Issue | `InReview` |
| 6 | **Diff audit (Gate 2)** | 🤖 | Checks the diff ([3. Non-Functional Requirements](#3-non-functional-requirements)). If there are no problems, adds the `auto-release:eligible` label to the PR (when `gate3.enabled: true`, eligible PRs that satisfy all conditions are auto-merged directly via Gate 3) | `InReview` |
| 7 | **Human review** | 👤 | Review the PR.<br/>・**Request changes** → the AI fixes it, posts a summary and thread replies, and requests re-review (up to `guardrails.maxReviewIterations` times, default 3)<br/>・**Approve** → proceed | `InReview` |
| 8 | **Merge** | 🤖 | Squash-merges the PR (a child Issue's PR is merged into the integration branch) | `Release` |
| 9 | **Smoke test and close** | 🤖 | Runs the smoke test after the merge and, if it passes, closes the target Issue as completed (and files the next improvement idea). Child Issues are not auto-closed, so they are closed explicitly | `Release` |
| 10 | **Create the integration PR** | 🤖 | Once all child Issues of the parent `TaskGroup` / `ProjectGroup` are `Release`, creates the integration PR (`ai/project-<N>` → base branch), assigns reviewers, and updates the link in the parent Issue body | `TaskGroup` / `ProjectGroup` |
| 11 | **Merge the integration PR / complete** | 👤 | Review and merge the integration PR → the parent `TaskGroup` / `ProjectGroup` moves to `Done` and is closed as completed | `Done` |

- **Resume flow when something goes wrong**: The AI moves the Issue to `Wait` and comments the reason on the Issue. When a human answers in an Issue comment and re-adds `status:ready`, it resumes after reading that comment (when resuming from a `Wait` during review fixes, it takes over the existing PR branch, applies the unaddressed feedback, posts a summary and inline replies, and requests re-review).

> [!NOTE]
> **There are two ways to create an Issue**
> - **Let the AI write the spec**: Create the Issue with an empty body (no status label needed), write any background or requirements in an **Issue comment**, and then add the **`AI` label**. After you confirm that the AI has added the spec, `status:backlog`, and Impact / Severity, add `status:ready` (if you add `status:ready` from the start, the Issue is excluded from spec drafting and stops at Gate 1).
> - **Write the spec yourself from the start**: Use the Issue template `.github/ISSUE_TEMPLATE/task-spec.md`. The AI does not overwrite the spec and uses what you wrote as is.

### Overview of the 9 Workflows

The triggers, state transitions, and responsibilities of the 9 workflows placed in the target repository (numbered `🤖 1`–`8` in the state diagram) are as follows.

| # | Workflow | Trigger | State Transition | Role & Main Actions |
| :---: | :--- | :--- | :--- | :--- |
| 1 | 🤖 **`issue-decompose-project.yml`** | `issues: [labeled]`<br/>(`status:taskgroup` / `status:projectgroup` + `AI`) | `TaskGroup` / `ProjectGroup` (same status kept)<br/>(`Wait` on decision needed / error) | Investigates the parent `TaskGroup` / `ProjectGroup` Issue and automatically creates multiple self-contained child Issues (Sub-issues, initial status `Backlog`) within guardrail limits, a critical-path graph (for reference only; start order and transitions are not enforced), and an integration branch (default `ai/project-<parent>`). |
| 2 | 🤖 **`issue-write-spec.yml`** | `issues: [labeled]`<br/>(`AI` on empty-body `Backlog`) | `Backlog` → `Backlog`<br/>(never escalates to `Wait`) | Drafts the specification, acceptance criteria, test plan, initial `Impact / Severity`, and `version:*` from the Issue title, human comments, and related code, appending them to the Issue body (never overwrites existing specs). |
| 3 | 🤖 **`issue-implement.yml`** | `issues: [labeled]`<br/>(`status:ready` + `AI`) | `Ready` → `InProgress` → `InReview`<br/>(`Wait` if ineligible / failed) | After passing Check 1 (Gate 1) and the decision check, implements the code on a working branch, runs quality gates and acceptance-criteria verification, opens a PR, adds the `AI` label, and requests reviewers (resumes existing PR branches when returning from `Wait`). |
| 4 | 🤖 **`pr-review.yml`** | `pull_request: [opened, synchronize, labeled]` | `InReview` / `Wait` → `InReview`<br/>(`Wait` on violation / failure) | Runs quality gates and Check 2 (Gate 2: protected paths, diff size limits, test deletion check, risk re-evaluation, and spec alignment) on the PR diff, adding `auto-release:eligible` on pass or `auto-release:blocked` on failure. |
| 5 | 🤖 **`pr-revise.yml`** | `pull_request_review: [submitted]` (`Request changes`)<br/>`workflow_run: [completed]` (CI failure) | `InReview` / `Wait` → `InProgress` → `InReview`<br/>(`Wait` on limit exceeded / failure) | Automatically fixes code based on human `Request changes` feedback or failed CI Check Run summaries, pushes the fix, posts a revision summary and inline thread replies, and re-requests review (up to `guardrails.maxReviewIterations`, default 3). |
| 6 | 🤖 **`release-promote.yml`** | `pull_request_review: [submitted]` (`Approve` of a PR with `AI`)<br/>`pull_request: [closed]` (manual merge by a human of a PR targeting a non-default branch) | `Backlog` / `Ready` / `InProgress` / `InReview` / `Wait` → `Release`<br/>`TaskGroup` / `ProjectGroup` → `Done`<br/>(`Wait` on unresolvable conflict / error) | Squash-merges human-approved PRs that have the `AI` label (standalone / child PRs and parent integration PRs with `AI`). PRs without the `AI` label are not auto-merged on a human Approve; when a human merges them manually, the same post-processing as for a Bot merge runs. Immediately after the merge, it closes child Issues and standalone Issues (`Release`) and parent Issues (`Done`), triggers `advance-parent` when a child Issue finishes, and creates/updates a release-candidate PR when merged into a `tag` branch. |
| 7 | 🤖 **`pr-auto-merge.yml`** | `pull_request: [labeled]` (`auto-release:eligible`)<br/>`workflow_run: [completed]` | `InReview` → `Release`<br/>(stays `InReview` without a PR comment if conditions are not met; `Wait` only on merge error) | When `guardrails.gate3.enabled: true` (opt-in), squash-merges PRs without human approval if all of the risk table, change size, protected paths, passing CI, no conflicts, and no unresolved comments are satisfied, closes the target Issue immediately after the merge, and triggers `advance-parent` if needed. |
| 8 | 🤖 **`release-deploy.yml`** | `pull_request: [closed]` (merge of (1) a child PR → integration branch, (2) a standalone PR → `tag`, or (3) a parent integration PR → `tag`)<br/>`workflow_dispatch` (`discover_only` supported) | `Release` → `Release`<br/>(`Wait` on failure) | On a merge into a `tag` branch, runs smoke tests (and optional SSH deploy). In addition, triggered by any of the 3 kinds of PR merge, when `loop.enabled: true` and within the filing quota, Haiku (`issue-discoverer`) determines whether a new Issue needs to be filed, and only if needed automatically files one improvement Issue (zero if not needed) in `Backlog` (`AI` + `ai-discovered`). When `repositories.parents` is set, the Issue is filed in the first parent repository ([Where improvement Issues are filed](#where-improvement-issues-are-filed-with-parent-repository-linkage)). |
| 9 | 🤖 **`board-sync.yml`** | `issues: [labeled, closed]`<br/>`pull_request: [opened, edited]`<br/>(human actions only; Bots excluded) | One-way sync from `status:*` labels to Kanban<br/>(on Close: `TaskGroup` / `ProjectGroup` → `Done`; parents whose children are only in other repositories (`status:sync`, etc.) and other Issues → `Release`) | Deduplicates human-applied `status:*` / `impact:*` / `severity:*` labels and syncs them one-way to the GitHub Projects v2 Kanban board. It also automatically creates the integration branch when an Issue becomes a parent group, automatically creates the `tag` branch (and the parent integration branch if not yet created) when work starts with `status:ready`, and records the `## Pull Request` section in the Issue body when a PR is created manually. Also triggers `advance-parent` when a child Issue closes. |

- **Note (title of the release candidate PR)**: The default title of a release candidate PR is `release: v<VERSION>` (e.g., `release: v3.0.0`). This is the default used when `pullRequest.*.titleTemplate` is not specified; there is no new configuration item.
- **Note (`6/7/9. advance-parent`)**: `🤖 6/7/9. advance-parent` in the state diagram is not a separate workflow file; it is a common stage that runs as a follow-up job of `6. release-promote.yml`, `7. pr-auto-merge.yml`, and `9. board-sync.yml` (as well as `workflow_dispatch` from Cross-Repo children). It aggregates the states of the child Issues to update the parent Issue's status (any `Wait` → `Wait`; all children at review or later → `InReview`; any child started → `InProgress`; when all children are complete, an integration PR is created if there is an integration branch, and if there is none, the parent becomes `Done` when it is a `TaskGroup` / `ProjectGroup` with children in the same repository, or `Release` when its children are only in other repositories or it is a `Task`), and advances the parent integration.

### Main features and behavior of the autonomous loop

| Feature | Overview / behavior |
| :--- | :--- |
| **Limiting execution to the `AI` label** | For an Issue without the `AI` label (the name can be changed via `aiLabel`), the AI never touches it regardless of its status (only the Kanban sync runs). |
| **One-way automatic sync to the Kanban board with labels as the source of truth** | The status uses the `status:*` labels, whose change history remains on the Issue, as the sole source of truth. On label changes and Issue close, `board-sync.yml` reflects them one way only, from labels → Kanban (moving cards on the Kanban side is not synced back). When labels of the same prefix (`status:*` / `impact:*` / `severity:*`) are duplicated, only the one added last is kept; on Issue close, standalone and child Issues move to `status:release` (`Release`), a parent `Project` with children in the same repository moves to `status:done` (`Done`), and a parent whose children are only in other repositories (`status:sync`, etc.) moves to `status:release` (`Release`). |
| **Avoiding conflicts with the standard Projects v2 Workflows** | Turn **OFF** the standard Projects v2 Workflows (`Item closed` / `Pull request merged` / `Pull request linked to issue` / `Auto-close issue` / `Code review approved` / `Code changes requested` / `Item reopened`). If left ON, they rewrite the Kanban board on their own or auto-close Issues, overwriting the `Release` (completion of standalone / child Issues) and `Wait` (fallback on errors) set by the AI loop (only `Auto-add to project` and `Item added to project` must be ON; `Auto-add sub-issues to project` may be ON. See [Step 3](#step-3-create-labels-and-the-kanban-board)). |
| **Staged Project development on an integration branch** | Splitting a parent `TaskGroup` / `ProjectGroup` creates the integration branch `ai/project-<parent Issue number>`, and the working branches and PRs of all child Issues stack up against this integration branch (branch names can be changed via [`branches.*`](#branch-naming-and-pr-templates)). Because the automatic close via `Closes #<number>` does not work when merging into the integration branch, the AI closes child Issues explicitly, and creates the integration PR once all child Issues reach `Release` (a parent Issue without an integration branch is completed immediately, moving to `Release` if its children are only in other repositories and to `Done` otherwise). |
| **Automatic rebase and resolution of conflicts between PRs** | When several PRs progress in parallel and the base branch has moved ahead by the time of Approve, they are automatically rebased onto the latest base branch one by one. If there are conflicts, the AI resolves them except for protected files, and merges after re-running the tests and Check 2 (if unresolvable, it lists the conflicting files and moves to `Wait`). |
| **Reflecting human instructions via Issue comments** | If you write an answer to `Wait` or additional instructions in an Issue comment, the AI refers to it in its next work (spec writing, implementation, checks, fixes), so there is no need to rewrite the Issue body (the bot's automatic comments are skipped). |
| **Multi-runtime support (`commands.setup`) and skipping unnecessary steps** | The only runtime pre-configured by the engine in jobs such as Think is Node.js for running the engine itself. For non-Node.js repositories (Python / Go / Rust / Java / Ruby, etc.), disable Corepack with `packageManager: ""` and use `commands.setup` to prepare your target runtime or toolchain before `commands.install` and quality gates run. For Node.js repositories, setting `packageManager` to `"pnpm@10.11.0"` or `"yarn@4.5.0"` aligns the version via Corepack, while `"npm"` (or `"npm@..."`) skips Corepack automatically and uses the bundled `npm`. Unneeded commands are skipped by setting them to `""` (such as `commands.setup: ""` / `commands.typecheck: ""` / `commands.build: ""`). |

---

## 3. Non-Functional Requirements

### Safety mechanisms (three-stage guardrails)

To keep the AI from merging dangerous changes as is, inspection happens in two stages: **before implementation starts (Check 1)** and **after the PR is created (Check 2)**. In addition, the opt-in **Check 3 (auto-merge)** lets only PRs that meet the conditions be merged without waiting for a human Approve (disabled by default). Every check can be tuned or disabled through `guardrails` in `.github/toheros.config.json`.

The decision flow for Checks 1 to 3 is as follows.

```mermaid
flowchart LR
    RD["Ready<br/>(AI + status:ready)"] --> G1{"Check 1 Gate 1<br/>Before implementation"}
    G1 -->|"⚠️ Human judgment required<br/>(human-decision-required remains / risk labels missing / human per risk table)"| W["Wait"]
    G1 -->|"✅ OK"| IMPL["🤖 Implement → create PR<br/>(InReview)"]
    IMPL --> G2{"Check 2 Gate 2<br/>After PR creation"}
    G2 -->|"🛑 Violation<br/>(protectedGlobs / maxChangedFiles / maxChangedLines / forbidTestDeletion / AI audit: risk re-evaluation, spec alignment)"| BL["auto-release:blocked<br/>+ Wait"]
    G2 -->|"✅ Pass"| EL["auto-release:eligible"]
    EL --> G3{"Check 3 Gate 3<br/>(only when gate3.enabled: true)"}
    G3 -->|"Disabled / conditions not met<br/>(risk table / limits / protected paths / CI / conflicts, etc.)"| HR["👤 Human review → merge on Approve"]
    G3 -->|"✅ All conditions met"| AM["🤖 Auto Squash Merge"]
```

#### Risk table (`Impact × Severity`)

Each Issue is given an **Impact (the magnitude of its effect on the system)** and a **Severity (how serious it is functionally and for the business)**, each as Low / Medium / High, and the combination decides whether to leave it to the AI (default values; `gate1.riskMatrix` / `gate2.riskMatrix` can override it per gate, and when omitted the default `Low×Low` / `Low×Medium` / `Medium×Low` is used. The former top-level `guardrails.riskMatrix` has been removed and is ignored; if you customized it, move it to `gate1.riskMatrix` / `gate2.riskMatrix`).

| Impact ＼ Severity | **Low** | **Medium** | **High** |
| :---: | :---: | :---: | :---: |
| **Low** | 🤖 **AI** | 🤖 **AI** | 👤 **Human** |
| **Medium** | 🤖 **AI** | 👤 **Human** | 👤 **Human** |
| **High** | 👤 **Human** | 👤 **Human** | 👤 **Human** |

#### Definitions of Impact / Severity

- **Impact**: measures the scope of the system a change reaches and how far a breakage would ripple (number of affected files, and whether it touches public APIs, external contracts, the shared core, or protected paths).
- **Severity**: measures how serious it is functionally and for the business if it malfunctions.

| Metric | Level | Criteria |
| :--- | :---: | :--- |
| **Impact** | **Low** | Self-contained within a single module; no effect on external contracts |
| **Impact** | **Medium** | Spans multiple modules or layers, but backward compatibility is kept |
| **Impact** | **High** | Touches protected paths, authentication/authorization, shared foundations, or external contracts, or exceeds the size limits |
| **Severity** | **Low** | Minor inconvenience, with a workaround available |
| **Severity** | **Medium** | Part of a main feature degrades; recovery is easy |
| **Severity** | **High** | Leads to data loss, a security issue, billing problems, or a total outage |

If a change touches protected paths (`protectedGlobs`), or is expected to exceed each gate's limits (`maxChangedFiles` / `maxChangedLines`), Impact is raised to `High` when judging. In particular, in Check 2 (Gate 2), when a size limit (`gate2.maxChangedFiles` / `gate2.maxChangedLines`) is exceeded or a guardrail violation is detected, the Logic mechanically applies a minimum Impact (`High`) and adopts the higher of the AI-judged Impact and that floor when evaluating the risk table (Severity remains as judged by the AI). The allowed cells of the risk table above are unchanged.

#### Check 1: Before implementation starts (`guardrails.gate1`)

- **Risk table and required-label check**: If an Issue's `Impact × Severity` is "Human" in the table above, or the Impact / Severity labels are missing, implementation does not start and the Issue is moved to `Wait`.
- **Risk table (`gate1.riskMatrix`)**: when omitted, the default (`Low×Low` / `Low×Medium` / `Medium×Low`) is used. The top-level `guardrails.riskMatrix` has been removed; migrate it to `gate1.riskMatrix` / `gate2.riskMatrix`. `gate2.riskMatrix` / `gate3.riskMatrix` have the same shape (gate3 defaults to `Low × Low` only).
- **Disable options**: To turn off Check 1 itself, set `gate1.enabled: false`; to proceed even without risk labels, set `gate1.requireRiskLabels: false`.
- **Estimated file count limit (`gate1.maxChangedFiles`)**: Used as the estimation criterion for spec writing and Project splitting (default 12 files). If the expected number of changed files exceeds it, Impact / Severity is raised, and the child Issues of a Project are split to stay within this number of files.
- **Estimated line count limit (`gate1.maxChangedLines`)**: Used as the estimation criterion for spec writing and Project splitting (default 400 lines). If the expected number of changed lines exceeds it, Impact / Severity is raised, and the child Issues of a Project are split to stay within this number of lines.

> [!NOTE]
> The limits on changed files and lines are always normalized so that **`gate1.maxChangedFiles` <= `gate2.maxChangedFiles`** and **`gate1.maxChangedLines` <= `gate2.maxChangedLines`**. If `gate1` is larger than `gate2`, or `gate2` has a limit while `gate1` is unlimited (`null` / `0`), `gate1` is clamped to the `gate2` value, and when `gate1` is omitted the `gate2` value is used (for example, with files `gate1: 12` / `gate2: 15` and lines `gate1: 400` / `gate2: 500`, you can run with "strict estimates, slightly more headroom for the actual diff").

#### Check 2: After the PR is created (`guardrails.gate2`)

The actual diff is inspected, and if any of the following applies, the PR gets `auto-release:blocked` and the Issue is moved to `Wait` (to disable it entirely, use `gate2.enabled: false`).

| What is checked | Default | How to disable |
| :--- | :--- | :--- |
| **A file that must not be touched was changed** (DB migrations, authentication, Dockerfile, `.github/**`, `CLAUDE.md`, `.claude/**`, `prompts/**`, `package.json`, lockfiles, etc.) | Listed in `protectedGlobs` | `[]` (empty array) |
| **Too many changed files** | Up to 12 files (`gate2.maxChangedFiles`; starter config is `40`) | `null` or `0` |
| **Too many changed lines** | Up to 400 lines (`gate2.maxChangedLines`; starter config is `800`) | `null` or `0` |
| **Existing tests were deleted** (deleted test files, a decrease in the number of `it()` / `test()`) | Forbidden (`forbidTestDeletion: true`) | `false` |
| **The risk turned out to be high on re-review of the diff** (the AI re-evaluates `Impact × Severity` from the actual diff, and the higher of the AI-judged Impact and the minimum Impact (`High`) on size-limit breaches or guardrail violations is judged with `gate2.riskMatrix`; default when omitted) | Enabled (`checkRiskMatrix`) | `false` |
| **Deviates from the Issue's spec** | Enabled (`checkSpecAlignment`) | `false` |

#### Check 3: Auto-merge (`guardrails.gate3`)

An **opt-in** mechanism that automatically squash-merges a PR that passed Check 2 (`auto-release:eligible`) without waiting for a human Approve. **It is disabled by default (`enabled: false`).**

| Setting key | Default | Description |
| :--- | :--- | :--- |
| `gate3.enabled` | `false` | Set to `true` to enable auto-merge |
| `gate3.riskMatrix` | Only `Low × Low` allowed | The `Impact × Severity` cells allowed for auto-merge. Same shape as `gate1` / `gate2`, but with a stricter default |
| `gate3.maxChangedFiles` | `12` | Upper limit on changed files (`null` or `0` means unlimited) |
| `gate3.maxChangedLines` | `400` | Upper limit on changed lines (additions + deletions) (`null` or `0` means unlimited) |
| `gate3.excludeProjectChildPr` | `false` | When `true`, PRs whose base is a parent `TaskGroup` / `ProjectGroup` integration branch (default `ai/project-<parent Issue number>`, i.e. Project child PRs) are excluded from auto-merge and left for human review |

**Trigger**: A separate workflow, `pr-auto-merge.yml` (`reusable-pr-auto-merge.yml`), starts and evaluates / re-evaluates Gate 3 when the `auto-release:eligible` label is added (`pull_request: [labeled]`) to a PR or when a CI workflow completes (`workflow_run: [completed]`) (while CI is still pending it holds without posting a comment, and comments the reason on the PR only when CI completes with failure or another condition is not met).

**Required conditions for auto-merge** (merged only if all are met):

- `gate3.enabled: true`, the PR has the `AI` and `auto-release:eligible` labels, and does not have `auto-release:blocked`
- No `status:wait` (`Wait`) label
- The PR's `Impact` / `Severity` is allowed by `gate3.riskMatrix`
- Changed files and lines are within `gate3.maxChangedFiles` / `gate3.maxChangedLines`
- No changes to `protectedGlobs` (protected paths)
- CI has succeeded
- No conflicts (mergeable)
- No unresolved review comments
- Not a parent `TaskGroup` / `ProjectGroup` integration PR (parent integration PRs are excluded from auto-merge)
- When `gate3.excludeProjectChildPr: true`, not a Project child PR (base is a parent integration branch)

**Notes**:

- **Opt-in**: It is disabled by default, so operation stays as before until you enable it.
- **Protected paths excluded**: A PR that changes files matching `protectedGlobs` is not auto-merged.
- **Waits for human Approve when not allowed**: If the conditions are not met, the PR is not merged and waits for a human Approve as before.
- **Existing Approve path unchanged**: Merging by `release-promote.yml` when a human approves is unchanged.

#### Excluding test directories from size checks (`guardrails.testDirs`)

So that a PR with extensive tests does not go to `Wait` solely because of the changed-file and changed-line limits (`maxChangedFiles` / `maxChangedLines`), you can exclude directories specified in `guardrails.testDirs` (an array of strings, default `[]`) from the size-check counts.

- **Default**: `[]` (an empty array. When unset or empty, test files are counted as before)
- **Format**: a root-relative directory prefix such as `"tests"` or `"tests/"`, or a glob pattern such as `"src/**/__tests__"`
- **Applicable gates**: the calculation of changed files and changed lines in Check 1 (`gate1` spec creation / Project split estimation and size check), pre-patch-application verification (`PatchVerificationLogic`), Check 2 (`gate2` size check of the actual PR diff), and Check 3 (`gate3` size check for auto-merge)
- **Safety checks are retained (not excluded)**: `protectedGlobs` (forbidding changes to protected paths) and `forbidTestDeletion` (forbidding deletion of existing test files and `it()` / `test()`) are **not excluded and are checked as before**, even for files under `testDirs`.

#### Recommended gate settings (by phase)

Recommended gate1 / gate2 / gate3 settings according to the growth stage of your product. In all three phases, gate1 and gate2 are enabled (`enabled: true`), and only gate3 is switched per phase.

**Strictness of the risk table** (the `Impact × Severity` cells that are allowed; no cell containing `High` is allowed in any of them):

| Name | Allowed cells | Notes |
| :---: | :--- | :--- |
| **Normal** | `Low×Low` / `Low×Medium` / `Medium×Low` | Default for gate1 / gate2 |
| **Relaxed** | `Low×Low` / `Low×Medium` / `Medium×Low` / `Medium×Medium` | Normal plus `Medium×Medium` |
| **Strict** | `Low×Low` only | Default for gate3 |

| Item | Prototype | Service improvement | Service operation |
| :--- | :--- | :--- | :--- |
| **Situation** | Fast development, no users | Fast development, few users | Slow development, many users |
| **gate1** (before implementation) | on / Normal / 500 lines / 25 files | on / Normal / 500 lines / 25 files | on / Normal / 500 lines / 25 files |
| **gate2** (after PR creation) | on / Relaxed / 1000 lines / 50 files | on / Normal / 800 lines / 40 files | on / Normal / 800 lines / 40 files |
| **gate3** (auto-merge) | on / Strict / 500 lines / 25 files | on / Strict / 500 lines / 25 files | Not used (`enabled: false`) |
| **Operating policy** | Limit gate1 to an amount a human can judge, and by default leave gate2 to the AI without halting development. Release as is if the impact is small | gate1 is an amount a human can judge. gate2 is collaborative development between humans and the AI. Release as is if the impact is small | Large changes are rare and there are many users, so do not take the risk of auto-merge and require a human Approve |

Example excerpts from `toheros.config.json` (under `guardrails`):

**Prototype**

```json
{
  "guardrails": {
    "gate1": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,
      "maxChangedLines": 500
    },
    "gate2": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": true, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 50,
      "maxChangedLines": 1000
    },
    "gate3": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": false, "High": false },
        "Medium": { "Low": false, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,
      "maxChangedLines": 500
    }
  }
}
```

**Service improvement**

```json
{
  "guardrails": {
    "gate1": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,
      "maxChangedLines": 500
    },
    "gate2": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 40,
      "maxChangedLines": 800
    },
    "gate3": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": false, "High": false },
        "Medium": { "Low": false, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,
      "maxChangedLines": 500
    }
  }
}
```

**Service operation**

```json
{
  "guardrails": {
    "gate1": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,
      "maxChangedLines": 500
    },
    "gate2": {
      "enabled": true,
      "riskMatrix": {
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 40,
      "maxChangedLines": 800
    },
    "gate3": {
      "enabled": false
    }
  }
}
```

**Notes on choosing**:

- **Why gate3 is not used for service operation**: Large code changes are rare and there are many users, so the risk of merging without a human Approve is not taken.
- **Relationship between the limits**: All recommended values satisfy `gate1` <= `gate2` (for both files and lines). As described in the Note above, if `gate1` is larger than `gate2`, it is clamped to the `gate2` value.
- **These are guidelines**: The values shown here are only guidelines. Adjust them to your product's situation (number of users, release frequency, test coverage, etc.).
- **Difference from the defaults**: Values such as the prototype's `gate2` (1000 lines / 50 files) and the starter config's `gate2` (800 lines / 40 files) are larger than the engine defaults (12 files / 400 lines), so they take effect only when explicitly specified in the adopting repository's `toheros.config.json`.

### Reliability

Mechanisms that keep processing stable and converging on the same result even in the face of transient failures or unnecessary AI edits.

| Item | Description |
| :--- | :--- |
| **Excluding unrelated diffs caused by formatters** | To prevent Biome / Prettier and the like from rewriting files the AI did not edit and tripping Check 2, `commands.lint` is run on the base branch before work to record the existing diff, and diffs in files the AI did not edit are reverted before committing. |
| **Single lock per Issue and `decide` / `think` / `apply` separation** | State updates for the same Issue (and its linked PR) are consolidated into a per-job `concurrency` on the `reusable-*.yml` side (`toheros-<owner>/<repo>-issue-<N>`; `-pr-<M>` for a PR with no link; `-deploy` for deployments; all with `cancel-in-progress: false`), and no `concurrency` is placed in the calling workflows (to prevent unnecessary cancellation before `jobs.*.if` is evaluated). In multi-job setups, decision gating is separated into `<lock-key>-decide`, reasoning into `<lock-key>-think`, and state writing into `<lock-key>`, and parent `Project` advancement (`advance-parent`) is serialized as an independent follow-up job under the parent Issue lock. |
| **Automatic retry on transient GitHub API errors** | Transient failures such as rate limits (`403` / `429`), server errors (`5xx`), and network disconnections are retried automatically with exponential backoff that gradually lengthens the wait. |

#### Overview of concurrency control (`concurrency`)

Concurrency control is consolidated into per-job `concurrency` on the `reusable-*.yml` side. The lock-key types are as follows.

| Lock key | Purpose |
| :--- | :--- |
| `toheros-<owner>/<repo>-issue-<N>` | Base per-Issue lock. Used by spec generation, Project decomposition, Kanban sync, and state writes (`apply`) for implementation / revision / release approval. |
| `toheros-<owner>/<repo>-pr-<M>` | Lock for a PR with no linked Issue. Used by the review gate, auto-merge evaluation (gate3), and similar jobs as the `lock-key` resolved by `resolve-lock` / `prepare`. |
| `<lock-key>-decide` | Dedicated decision-gating (`decide`) lock for the 4-job workflows (implementation and PR revision). Does not occupy the reasoning or state-write locks. |
| `<lock-key>-think` | Dedicated reasoning (`think`) lock for the multi-job workflows (implementation, PR revision, and release approval). Does not occupy the state-write lock. |
| `toheros-<owner>/<repo>-issue-<parentIssueNumber>` | Parent Issue lock for parent `TaskGroup` / `ProjectGroup` advancement (`advance-parent`), acquired by an independent follow-up job. |
| `toheros-<owner>/<repo>-deploy` | Lock for the deploy loop (`reusable-release-deploy.yml`). |

```mermaid
flowchart LR
    Caller["Caller workflow<br/>(no concurrency)"]

    subgraph Multi["Multi-job workflows: issue-implement / pr-revise / release-promote"]
        direction LR
        Decide["decide job<br/>lock: lock-key-decide<br/>(issue-implement / pr-revise)"]
        Think["think job<br/>lock: lock-key-think"]
        Apply["apply job<br/>lock: lock-key"]
        Parent["advance-parent job<br/>lock: parent Issue lock"]
        Decide --> Think --> Apply --> Parent
    end

    subgraph Single["Single-lock workflows"]
        direction LR
        Spec["issue-write-spec / issue-decompose-project / issue-decompose-group / board-sync<br/>lock: issue-N"]
        Gate["pr-review / pr-auto-merge<br/>lock: lock-key from resolve-lock<br/>(issue-N or pr-M)"]
        Spec ~~~ Gate
    end

    Deploy["release-deploy<br/>lock: deploy"]

    Caller --> Multi
    Caller --> Single
    Caller --> Deploy
    Queue["Subsequent jobs on the same key wait in queue<br/>cancel-in-progress: false"]
    Apply -.-> Queue
    Spec -.-> Queue
    Deploy -.-> Queue
```

- **Queued waiting**: Subsequent jobs with the same lock key wait in the queue, and in-progress jobs are never cancelled because `cancel-in-progress: false`. Different keys (for example `-decide` / `-think` vs. the base lock, or an Issue lock vs. `-deploy`) do not block one another.
- **Why caller workflows have no `concurrency`**: Placing `concurrency` at the workflow level could cancel an in-progress run on unrelated events before `jobs.*.if` is evaluated.
- **`decide` / `think` / `apply` separation**: In multi-job workflows, decision gating uses `<lock-key>-decide` (`issue-implement` / `pr-revise`), long-running reasoning uses `<lock-key>-think`, and state writes use `<lock-key>`, so other state updates on the same Issue are not blocked while decision gating or reasoning is running.
- **Serializing parent Project advancement**: `advance-parent` runs as an independent follow-up job that acquires the parent Issue lock, serializing completion handling across sibling child Issues under the same parent.

### Safety

Mechanisms that keep external input and secrets away from the AI, and narrow the blast radius and tampering paths of the code the AI runs. The "Category" column in the table indicates authentication / permissions, execution environment, or tamper prevention.

| Category | Item | Description |
| :--- | :--- | :--- |
| Authentication / permissions | **Authentication security with short-lived tokens and OIDC** | On the GitHub side, permissions are minimized with a per-job GitHub App token (valid for 1 hour, under the Bot's name); on the Anthropic side, Workload Identity Federation (OIDC) removes the need to store a long-lived API key. |
| Authentication / permissions | **Blocking input from external users** | The final trust boundary for the event sender, Issue author, Issue comments, PR reviews, and inline review comments is unified on the engine side as `write` or higher (`admin` / `maintain` / `write`) via the Collaborator Permission API, plus allowed Bots. The `author_association` check in the `if:` of the calling workflows (`pr-revise` / `release-promote`) is used alongside as a first-pass filter that prevents unnecessary runner startups caused by obvious external noise. |
| Authentication / permissions | **Least-privilege tokens** | The GitHub App token is issued limited to the calling repository and only the necessary permissions (Contents / Issues / Pull requests, plus Organization Projects only when using the Kanban board). The App installation is also limited to the target repositories with `Only select repositories` ([Step 4](#step-4-prepare-the-github-app-bot)). Even when fetching the engine with a PAT, the PAT is not left in the URL or in `.git/config`. |
| Execution environment | **Isolating secrets from the AI execution environment** | `GH_TOKEN` / `PROJECT_PAT` / the OIDC issuing token / deploy secrets and the like are not passed to Claude Code or the quality gates (commands that run code written by the AI). Checkout uses `persist-credentials: false`, and git authentication is resolved only at run time from the `GH_TOKEN` held by the engine itself. After execution, any tampering with Git config and hooks is reverted. |
| Execution environment | **Handling secrets during deployment** | The smoke test / build run in an environment with tokens and deploy keys removed. The SSH private key is placed in a temporary file only while ssh runs and deleted immediately afterwards. Setting `DEPLOY_SSH_KNOWN_HOSTS` makes the host key verified strictly. Setting `DEPLOY_ENVIRONMENT` lets you apply a GitHub Environment's approval rules to the deployment. |
| Tamper prevention | **Pinning the engine reference** | The starter workflows call the engine pinned to a release tag (see Step 1). |
| Tamper prevention | **Preventing tampering with protected areas and guardrail settings** | Changes to `protectedGlobs` (`.github/**` and the like) are rejected before the push. `pr-review` / `pr-revise` / `release-promote` read `.github/toheros.config.json` from the **base branch** rather than the PR side (falling back to safe defaults if it cannot be fetched). |

> [!WARNING]
> The AI agent runs on a GitHub-hosted runner as the same OS user as the engine itself. The measures above therefore cannot fully isolate secrets on their own (paths such as reading the parent process's `/proc/<pid>/environ` remain). For Public repositories, also set up branch protection on `develop` (require approval from someone with write access, and do not let the App bypass it) and do not grant the GitHub App the `workflows` permission.

### Performance

Mechanisms that shorten workflow wait times by not re-fetching the same dependencies or CLI every time.

| Item | Description |
| :--- | :--- |
| **Caching of dependencies and the Claude Code CLI** | `src/stages/resolve-cache.ts` (`CacheLogic`) at the start of each Reusable Workflow checks for lockfiles (`pnpm-lock.yaml` / `yarn.lock` / `package-lock.json`) and saves / restores the package store with `actions/cache` (it is skipped without an error when there is no lockfile). It also caches the `TOHEROS_CLAUDE_CLI_PREFIX` directory weekly, and on a hit skips reinstalling the Claude Code CLI. |

### Cost

Measures to keep Claude usage (model unit price, number of turns, input volume, number of launches) down while maintaining accuracy. All are enabled by default.

| Item | Description |
| :--- | :--- |
| **Not starting Claude on paths settled by deterministic code** | Cases such as a Gate 1 failure, a hard violation, exceeding `maxReviewIterations`, or a protected-path conflict fall back to `Wait` without starting Claude. |
| **Lazy start of the Claude CLI** | The Claude CLI is started only at the point it is needed. Claude's responsibilities are limited to 12 judgment, reasoning, and editing tasks. |
| **Measured usage log `[claude-usage]`** | In addition to `runJson()` (`--output-format json`), `runAgent()` also runs the Claude Code CLI with `--output-format stream-json --verbose`, measuring `total_cost_usd`, `num_turns`, `duration_ms`, token usage (`input_tokens`, `output_tokens`, cache creation / read), and development-unit metadata (`stage`, `model`, `effort`, `issue`, `parent_issue`, `pr`) from the final `result` event as a single `[claude-usage] prompt=<name> ...` log line. Applies to every stage that invokes Claude (missing fields are omitted, and nothing is logged if all metrics are missing). |
| **Cost dashboard (`cost-dashboard.sh`)** | `.github/scripts/cost-dashboard.sh` (also bundled in the starter template; runs standalone with only `gh` and `node`) collects `[claude-usage]` lines from completed Workflow Runs and Issue parent relations (`Issue.parent`), incrementally caches them under `.cache/toheros-cost/`, and generates a single-file HTML dashboard (`cost-dashboard.html`) plus CSV / JSON aggregated by Project, child Issue, standalone Issue, stage (`Decompose` / `Spec` / `Implement` / `Review` / `Revise`), and daily trend. |
| **Per-role models and reasoning effort** | By default, `specWriter` / `projectDecomposer` / `implementer` / `prReviser` / `conflictResolver` use `sonnet`, and the lightweight `reviewJudge` / `specDecider` / `implementDecider` / `reviseDecider` / `acceptanceChecker` / `revisionSummarizer` / `issueDiscoverer` use `haiku`. You can change them per role with `models`, and specify the reasoning effort (`--effort`) per role with `efforts`. |
| **Per-role `maxTurns` limits** | Reasoning turns are capped (50 for `implementer` / `prReviser`, 20 for `projectDecomposer`, 15 for `specWriter` / `conflictResolver` / `acceptanceChecker`, 12 for `issueDiscoverer`, 8 for `reviewJudge`, and 6 for `revisionSummarizer`). Processing that embeds the diff in the input and needs no tools takes 1 turn. |
| **Truncating input diffs and logs** | The diff passed to Claude is limited to 80,000 characters of body for full PR diffs such as acceptance checking and auditing, and 35,000 characters of body for diffs used in revision summaries. A list of all changed files is prepended, and contents are packed in the order of implementation / configuration code, tests, then documentation (the list does not count toward the limit). Quality-gate failure logs are truncated to the last 3,000 characters, and human comments to 4,000 characters each. |
| **Pre-bundling candidate files to change in the Prepare stage** | The LLM-free `implement-prepare` automatically extracts relative file paths from the Issue spec and pre-attaches type definitions and signature excerpts of the files that actually exist (for TypeScript / JavaScript: `import` / `interface` / `type` / `enum` / `class` and function signatures; for other text files: the leading excerpt) to the end of `implementer.md` (`{{CHANGED_FILE_BUNDLE}}`), reducing early exploration turns. The limits are at most 12 files, 6 KiB per file (128 KiB read limit), and 24 KiB in total (UTF-8). Paths matching `protectedGlobs`, URLs, absolute paths, `..`, directories, lock files, binaries, and paths that escape the repository via symlink are excluded (when there are no candidates or a read fails, processing continues with an empty string). |
| **Limiting output with read-only tools + structured JSON** | Judgment and summarization roles are limited to read-only tools and structured JSON output, and the agents that edit the workspace are separated into the implementation, revision, and conflict-resolution roles. |
| **Early stopping via Gate 1 / Gate 2 / revision-count limit** | Gate 1 at the spec stage, Gate 2 on the actual diff, and `maxReviewIterations` (default 3) stop wasteful runs early for oversized changes, risk violations, and revisions that do not converge. |
| **Ensuring accuracy via acceptance-criteria checking and quality gates** | Using the spec, `CLAUDE.md`, and human comments as input, the acceptance-criteria check by `acceptance-checker` and a self-correction loop that uses the failure logs of the quality gates (lint / typecheck / test, etc.) reduce rework. Diffs in files the AI did not edit are also reverted. |
| **Cap on autonomous Issue filing** | `loop.maxOpenAiBacklogIssues` (default 2) limits the number of unstarted AI-filed Issues, preventing usage from growing through a chain of filing and implementing. When `repositories.parents` is set, in addition to the child's cap on the number of open `ai-discovered` Issues in the parent repository that originate from this repository, the parent can also limit it with `loop.discoveredFromChildren.maxOpenPerChild` (per child) and `maxOpenTotal` (the total across all children). |

#### Using the Cost Dashboard (`cost-dashboard.sh`)

In either an adopting repository or this repository, the script runs with only `gh` (authenticated with `repo` read access) and `node`—no external database or extra packages required. Extracted records for completed Runs are persisted in `.cache/toheros-cost/runs.jsonl`, so subsequent runs fetch only uncached Runs incrementally (add `.cache/` to `.gitignore`).

```bash
# Aggregate the past 30 days (default) or past 14 days by execution date and open in a browser
# Note: --role <parent|child> is a required option (no default value; use child for child / standalone repositories and parent for the parent repository)
bash .github/scripts/cost-dashboard.sh --role child
bash .github/scripts/cost-dashboard.sh --role child --days 14

# Aggregate an explicit UTC execution-date range (YYYY-MM-DD)
bash .github/scripts/cost-dashboard.sh --role child --from 2026-12-01 --to 2026-12-31

# Aggregate lifecycle cumulative cost for a specific parent Project or Issue
bash .github/scripts/cost-dashboard.sh --role child --project 811
bash .github/scripts/cost-dashboard.sh --role child --issue 1066

# Generate HTML / CSV / JSON without opening a browser automatically
bash .github/scripts/cost-dashboard.sh --role child --days 14 --no-open

# (Optional) Provide an Anthropic Admin API key to calibrate daily data with official Anthropic usage/cost reports
# When omitted, missing historical periods are automatically imputed from measured [claude-usage] stage baselines
ANTHROPIC_ADMIN_API_KEY=sk-ant-admin-... bash .github/scripts/cost-dashboard.sh --role child --days 14
```

Output files (`cost-dashboard.html`, `cost-dashboard.csv`, and `cost-dashboard.json`) are written under `.cache/toheros-cost/`, and CSV / JSON can also be downloaded directly from buttons in the HTML dashboard.

> [!NOTE]
> **Generated from a single implementation**: `.github/scripts/cost-dashboard.sh` (and the `cost-dashboard.sh` in the parent and child starters output by `build-caller-templates.mjs`) is bundled into a single ESM file with `esbuild` from `scripts/cost-dashboard/` (CLI, `gh` fetching, and cache I/O) and `src/logic/implement/CostDashboard*.ts` (the pure Logic layer for aggregation, lead time, imputation, and HTML/CSV/JSON rendering). Whenever you modify the dashboard logic or UI, run `pnpm build:cost-dashboard` (or `pnpm build:templates`) to regenerate `.github/scripts/cost-dashboard.sh` (CI's `tests/cost-dashboard-generate.test.ts` and `tests/caller-template-generator.test.ts` check for an exact match against the regenerated output).

### The four workflow stages (prepare → decide → think → apply)

`reusable-issue-implement.yml` / `reusable-pr-revise.yml` / `reusable-release-promote.yml` run the following stages as `src/stages/*.ts` via `./.toheros/.github/actions/run-stage` (for the lock design, see "Single lock per Issue and `decide` / `think` / `apply` separation" under "Reliability").

```mermaid
flowchart LR
  P["prepare<br/>intake / resolve lock key"] --> D["decide<br/>decision-model gate<br/>(implement / revise-pr only)"]
  D --> T["think<br/>Claude reasoning only<br/>(no state writes)"]
  T --> A["apply<br/>verify / update state"]
```

| Stage | Job | Role | Main inputs | Main outputs / side effects | Stage file | Lock |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| prepare | `prepare` | Intake, engine-ref verification, resolving `outcome` and `lock-key` | Event, `toheros.config.json` | `outcome` / `lock-key` (used in later jobs' conditions), prepare artifact | `implement-prepare.ts` / `revise-pr-prepare.ts` / `promote-release-prepare.ts` | None |
| decide | `decide` (`needs: [prepare]`, `implement` / `revise-pr` only) | Layer-3 decision-model judgment before Claude runs (write-isolated `buildDecideContainer`, caller repository not checked out) | prepare artifact | `decision-result.json`, `outcome` (`proceed` / `wait` / `skipped_untrusted`) | `implement-decide.ts` / `revise-pr-decide.ts` (does not exist for `promote-release`) | `<lock-key>-decide` |
| think | `think` (`needs: [prepare, decide]` for `implement` / `revise-pr`; `needs: [prepare]` for `promote-release`) | Claude reasoning / edit proposals only; writes no state | prepare outputs, repository (read-only) | Artifact | `implement-think.ts` / `revise-pr-think.ts` / `promote-release-think.ts` | `<lock-key>-think` |
| apply | `apply` (`needs: [prepare, decide, think]` for `implement` / `revise-pr`; `needs: [prepare, think]` for `promote-release`) | Verifies and applies decide / think artifacts (or performs `Wait` fallback); updates Issue / PR / labels / kanban | prepare / decide / think artifacts, upstream job results | push, Issue / PR / kanban state updates | `implement-apply.ts` / `revise-pr-apply.ts` / `promote-release-apply.ts` | `<lock-key>` |

### Security assumptions of the 3-job configuration (Think / Apply / Publish)

In a configuration that splits AI execution into three jobs — "Think (inference only)", "Apply (verify and apply)", and "Publish (push)" — observe the following assumptions.

- **OIDC propagation risk and countermeasures**: Spillover to other clouds from Think's `id-token: write` is prevented by excluding toheros's Reusable Workflows (`mamepon-developers/toheros/.github/workflows/*`) via `job_workflow_ref` in each cloud's OIDC trust policy. The standard `reusable-issue-implement.yml`, `reusable-pr-revise.yml`, and `reusable-release-promote.yml` use this **OIDC-only approach**, where Think has only `id-token: write` and receives no secrets. If you do not use OIDC (for example in your own fork), you can use the Anthropic API key approach (with a Workspace spending limit configured).
- **Cache**: Think only **restores** the cache and never saves it (so that the AI execution environment cannot poison the cache). Only trusted jobs perform the save.
- **Artifact**: Apply **fetches Think's output by specifying the artifact name** and applies it only after verifying its contents (diff, protected areas, size limits, etc.). It does not do bulk downloads without a name or apply unverified content.
- **Cost**: Because the work is split into three jobs, runners start three times, increasing run time (billed by the minute) and setup overhead.
- **Runner assumption**: **GitHub-hosted ephemeral runners** are assumed. Because files, credentials, and caches can persist between jobs on self-hosted runners, if you use them, isolate each job on a disposable (ephemeral) runner and do not share runners between AI execution jobs and trusted jobs.

---

## 4. Workflow Classification and Responsibilities

To prevent unnecessary runner launches, double updates of the Kanban board, LLM token consumption, and inference variability, all processing is separated into **four layers (1 / 2 / 3 / 4)**. Processing that can be completed in an upper layer (standard features → deterministic code → decision model) is never pushed down to a lower layer (generation / editing by Claude).

Decide which layer a new piece of logic belongs in by following the order below. Never push work down to a lower layer if an upper layer can complete it.

```mermaid
flowchart LR
    Start(["Task to process"]) --> Q1{"Can it complete from standard GitHub events<br/>alone as Kanban registration / initial placement<br/>without config or domain rules?"}
    Q1 -- "Yes" --> L1["Layer 1: Standard Kanban Workflows"]
    Q1 -- "No" --> Q2{"Is the outcome uniquely determined from input<br/>(rule checks, guardrails, state transitions,<br/>Git / API operations)?"}
    Q2 -- "Yes" --> L2["Layer 2: Deterministic code (no LLM)"]
    Q2 -- "No" --> Q3{"Does it only return 'proceed / pass-fail'<br/>from already-embedded input?"}
    Q3 -- "Yes" --> L3["Layer 3: Decision model<br/>(haiku, no tools, 1 turn)"]
    Q3 -- "No" --> Q4{"Does it require code reading, generation,<br/>editing, or drafting?"}
    Q4 -- "Yes" --> L4["Layer 4: Claude generation / editing<br/>(Think stage only)"]
    L3 -. "Validate output & transition state" .-> L2
    L4 -. "Validate output & transition state" .-> L2
```

| Category | Selection criteria (what to delegate) | Execution platform / cost | Boundary rules (what not to let it do) |
| :--- | :--- | :--- | :--- |
| **1. Features that should be handled by the standard GitHub Projects v2 (Kanban) Workflows** | Registering on the Kanban board and initial placement, which complete immediately from standard GitHub events alone without depending on configuration files or domain rules | GitHub standard features (zero Actions runner launches) | Must not be involved in domain-specific status transitions such as `Release` / `Done` / `Wait` (conflicting standard items are turned OFF) |
| **2. Features that should be handled by deterministic code on GitHub Actions (no LLM)** | Rule evaluation, guardrails, state transitions, Git / GitHub API operations, and command execution where the result is uniquely determined by the input | TypeScript on GitHub Actions (zero LLM calls and zero CLI setup) | The LLM is not started on paths where skipping, falling back to `Wait`, or passing is decided deterministically |
| **3. Features that should be handled by the decision model (judgment only)** | Semantic judgments that only return, as structured JSON, "may we proceed / pass or fail / is human judgment needed" from embedded input (diff, spec, guardrail results, etc.) | Lightweight model (default `haiku`), no tools, single-turn Claude Code CLI (isolated Decide container) | It is not allowed to generate or edit files or run tools at all. Its output is validated by deterministic code, and it is not allowed to operate labels, the Kanban board, or PRs |
| **4. Features that should be handled by Claude (generation / editing)** | Tool-using reasoning and editing, such as reading code, design / splitting, code generation / editing, and drafting specs and summaries | Claude Code CLI (started lazily only at the `Think` stage. Default `sonnet`, with `--effort` (`low` / `middle` / `high`) and `--max-turns` (`15` / `50`) dynamically routed according to the Decide `task_category`, the effective risk, and the retry status) | It is not allowed to operate labels, the Kanban board, or PRs directly; validating its output and state transitions are always done by the deterministic code side |

### Boundary rules between 3 and 4 and the reclassification matrix

Layer 3 (decision model) is "judgment only", and layer 4 (Claude) is "generation / editing". Processing that requires tool execution or file editing is never placed in layer 3.

| Layer | Task | Role key (`anthropic.models`, etc.) | Content |
| :--- | :--- | :--- | :--- |
| **3** | Judgment before spec drafting (spec-decider) | `specDecider` | Determines the initial Impact / Severity and whether the granularity is fit to proceed to drafting |
| **3** | Judgment before implementation (implement-decider) | `implementDecider` | Determines whether to proceed to implementation and whether human judgment is needed |
| **3** | Judgment before revision (revise-decider) | `reviseDecider` | Determines whether automatic revision in response to review feedback may proceed |
| **3** | Re-evaluation of the actual PR diff (review-judge) | `reviewJudge` | Determines worsening of Impact / Severity and deviation from the spec |
| **3** | Acceptance check of the acceptance criteria (acceptance-checker) | `acceptanceChecker` | Determines whether each acceptance criterion is met |
| **4** | Drafting the spec (spec-writer) | `specWriter` | Codebase investigation and spec generation |
| **4** | Splitting a Project (project-decomposer) | `projectDecomposer` | Splitting a parent Issue into child Issues |
| **4** | Implementation (implementer) | `implementer` | Code generation / editing |
| **4** | Revising a PR (pr-reviser) | `prReviser` | Code editing in line with review feedback |
| **4** | Conflict resolution (conflict-resolver) | `conflictResolver` | Editing to resolve merge conflicts |
| **4** | Revision summary (revision-summarizer) | `revisionSummarizer` | Generating a summary of the revisions made |
| **4** | Exploring improvement ideas (issue-discoverer) | `issueDiscoverer` | Exploring the next improvement ideas and generating the content of the Issue to file |

### Job structure and fail-safe principles

Reusable Workflows that have Decide / Think (`implement-decide` in `reusable-issue-implement.yml` and `revise-pr-decide` in `reusable-pr-revise.yml`) separate their jobs into 4 stages in the order `Prepare → Decide → Think → Apply` (`reusable-release-promote.yml` has no Decide stage and uses the 3-job `Prepare → Think → Apply` structure).

| Job | Layer | Role |
| :--- | :--- | :--- |
| `Prepare` | 2 | Eligibility check, branch preparation, and input collection (deterministic code) |
| `Decide` | 3 | Decision-model judgment executed between `Prepare` and `Think` (no tools, single turn, write-isolated `buildDecideContainer`, caller repository not checked out). In addition to whether to proceed, protected-path contact, and the effective risk, outputs `decision-result.json` containing the task category `task_category` (`docs` / `test-only` / `refactor` / `feature`) and `outcome` (`proceed` / `wait`, or `skipped_untrusted` on external review triggers in `revise-pr-decide`). When `guardrails.decision.enabled` is `false`, the LLM is bypassed (`bypassed: true`) and `proceed` (or `wait` if ineligible) is returned solely from the deterministic risk-table / pre-check result, continuing along the traditional flow |
| `Think` | 4 | Generation / editing by Claude (started only when `Decide` returns `outcome=proceed`. `ExecutionProfileLogic` deterministically derives an execution profile from the `task_category`, the effective risk, and the retry status in `decision-result.json`: trivial `docs`, low-risk `test-only`, and first-time minor-feedback fixes run with `sonnet` + `--effort low` + `maxTurns: 15`; normal implementation runs with `sonnet` + `middle` effort + `maxTurns: 50`; complex changes at `Medium×Medium` or above and retries run with `sonnet` + `--effort high` + `maxTurns: 50`) |
| `Apply` | 2 | Output validation, push, PR creation, and label / Kanban updates, or `Wait` fallback when `Prepare` / `Decide` decides to hold (deterministic code) |

- **Fail-safe first and `wait` fallback**: When a judgment is ambiguous or inconsistent, or when protected-path contact or a risk-limit violation is detected, it resolves to `outcome=wait`. When `outcome=wait`, `Think` is not started, and `Apply` reads `decision-result.json` to post the Wait reason comment and move the Issue to `status:wait` (removing `AI`) without editing or pushing code.
- **Fallback on error**: A Decide execution failure, invalid JSON output, or timeout does not proceed automatically; it posts a comment and falls back to `Wait`.
- On paths where the result is decided by deterministic conditions alone, neither Decide nor Think is started.

### 1. Features that should be handled by the standard GitHub Projects v2 (Kanban) Workflows

These only take care of the initial registration on the Kanban board and the initial status placement, which need no reference to repository-specific settings (`.github/toheros.config.json`) or the label scheme.

| Trigger | Built-in Workflow name | Setting | What it does / responsibility (reason for disabling when OFF) |
| :--- | :--- | :---: | :--- |
| When a new Issue is opened in the repository<br/>(filter: `is:issue is:open`) | **`Auto-add to project`** | **ON (required)** | Automatically registers newly opened Issues on the Projects v2 Kanban board (zero Actions runner launches). |
| When a child Issue (Sub-issue) is added to a parent Issue | **`Auto-add sub-issues to project`** | **Optional (ON allowed)** | Automatically adds child Issues (Sub-issues) to the Kanban board (it does not overwrite the status, so there is no conflict). |
| When an item (Issue) is added to the Kanban board | **`Item added to project`** | **ON (required)** | Sets the initial field value of the card right after it is added to `Status: Backlog`. |
| When an Issue / PR is closed | `Item closed` | **OFF (required)** | Disabled because it would move the item to `Done` by itself and overwrite the completed state (`Release`) of standalone / child Issues. |
| When a PR is merged | `Pull request merged` | **OFF (required)** | Disabled because it would move the item to `Done` on merge and overwrite `Release`. |
| When a PR is linked to an Issue | `Pull request linked to issue` | **OFF (required)** | Disabled because it would rewrite the status on linking and overwrite `Wait` and the label-sync result. |
| When the Status changes on the Kanban board | `Auto-close issue` | **OFF (required)** | Disabled because it would auto-close the Issue before the smoke test passes. |
| When a PR review is approved | `Code review approved` | **OFF (required)** | Disabled because it would rewrite the status on approval and overwrite `Wait` and the like. |
| When a PR review requests changes | `Code changes requested` | **OFF (required)** | Disabled because it would rewrite the status on a change request and overwrite `Wait` and the like. |
| When an Issue is reopened | `Item reopened` | **OFF (required)** | Disabled because it would rewrite the status on reopening and overwrite the label-sourced state. |

- **What can be scripted**: `setup-board.sh` automates creating the Kanban board, linking the repository, setting up the 8 statuses and the Impact / Severity fields, and creating the `Kanban` (Board) view, as well as a read-only audit of the ON / OFF state of the built-in Workflows (`--check-workflows`).
- **What stays manual because of GitHub API limits**: GitHub's GraphQL / REST APIs have no write API to enable or disable the built-in Workflows or to change their filter conditions or set values, so switching ON / OFF and setting the conditions themselves require manual operation in the Web UI (see [Step 3](#step-3-create-labels-and-the-kanban-board) for details).

### 2. Features that should be handled by deterministic code on GitHub Actions (no Claude)

Control, inspection, and external I/O that must always return the same result for the same input are handled in TypeScript (`router` / `handler` / `logic` / `presenter` / `workspace`). When the outcome is decided by deterministic conditions alone, the Claude Code CLI is neither installed nor invoked (the `ResolveCacheHandler` / `CacheLogic` at the start of every Reusable Workflow only resolves cache keys).

| Trigger (event / firing condition) | Workflow (`reusable-*.yml` / Handler) | What deterministic code does (Claude-free area) |
| :--- | :--- | :--- |
| **`issues: [labeled]`**<br/>When a `status:*` / `impact:*` / `severity:*` label is added | **`board-sync.yml`**<br/>(`reusable-board-sync.yml` / `SyncKanbanHandler`, `AdvanceParentProjectHandler`) | ・Tidying up exclusive labels of the same prefix (keeping only the latest label)<br/>・Consolidating writes to the Projects v2 GraphQL (item lookup → unarchive / add → reflect `Status` / `Impact` / `Severity`)<br/>・When all child Issues are at `Release`, automatically creating the parent `Project`'s integration PR |
| **`issues: [closed]`**<br/>When an Issue is closed | **`board-sync.yml`**<br/>(`reusable-board-sync.yml` / `SyncKanbanHandler`, `AdvanceParentProjectHandler`) | ・Routing and syncing the completion status (standalone / child Issues and parents whose children are only in other repositories → `status:release`, parent `TaskGroup` / `ProjectGroup` Issues with children in the same repository → `status:done`)<br/>・When closing a child Issue brings all child Issues to `Release`, automatically creating the parent `Project`'s integration PR |
| **`issues: [labeled]`**<br/>When `status:projectgroup` and `AI` are both present in the parent Repo (without `status:sync`, in any order) | **`issue-decompose-group.yml`**<br/>(`reusable-issue-decompose-group.yml` / `DecomposeProjectHandler.splitParent`) | ・After checking the trusted operator and eligibility, without calling Claude at all, idempotently creating child Issues with `status:backlog` (no `AI`) within the same repository for each `##` heading in the parent body (or each incomplete `- [ ]` if there are none), recording them in the managed block of the parent body, linking Sub-issues, and syncing to `Backlog` on the Projects v2 board (stops with `status:wait` + `human-decision-required` when there are 0 split units) |
| **`issues: [opened, labeled]`**<br/>When `status:taskgroup` / `status:projectgroup` and the `AI` label are both present (in the parent Repo, `status:sync` or `status:taskgroup` + `AI`) | **`issue-decompose-project.yml`**<br/>(`reusable-issue-decompose-project.yml` / `DecomposeProjectHandler`) | ・Checking that it is not yet split and is eligible to start, and creating / pushing the integration branch (default: `ai/project-<N>`, changeable via `branches.projectBase`)<br/>・*(After Claude splits the work)* as a specification common to `status:taskgroup` / `status:projectgroup`, bulk-creating Task sub-Issues within the same repository (spec body with `<!-- ai-spec-generated -->`), linking parent and children through the Sub-issues API, registering them on the own repository's Projects v2 board, and appending the split list and a `## Pull Request` (not created) section to the parent Issue body (even when `repositories.children` is configured, no splitting into other repositories is performed; if an unregistered `target_repository` is included, it falls back to the own repository with a warning. When a decision is needed, falling back with `status:wait` + `human-decision-required`) |
| **`issues: [labeled]`**<br/>When `AI` is added to an Issue without a generated spec, or `status:backlog` is added to an Issue that has `AI` | **`issue-write-spec.yml`**<br/>(`reusable-issue-write-spec.yml` / `WriteSpecHandler`) | ・Eligibility check (verifying that the body is empty / only an HTML comment and that the status is unset / `status:backlog`; if already filled in, it ends without overwriting)<br/>・*(When the pre-drafting `spec-decider` finds a decision is needed)* without changing the body, adding `human-decision-required` while staying in `Backlog`, removing the `AI` label, and posting a comment with the structured points to confirm (`decision_items`, or a summary of `reason` if absent) to put it on hold<br/>・*(After Claude drafts)* re-fetching the latest Issue to prevent conflicts, updating the body, and adding `status:backlog` and `impact:*` / `severity:*` (points that need confirmation after drafting stay in `Backlog` without adding a label and are flagged by a notice banner in the body that shows `decision_reason` and `decision_items`) |
| **`issues: [labeled]`**<br/>When both `AI` and `status:ready` labels are present | **`issue-implement.yml`**<br/>(`reusable-issue-implement.yml` / `ImplementHandler`, `ImplementDecideHandler`, `ImplementThinkHandler`, `ImplementApplyHandler`) | ・**Check 1 (Gate 1 / `RiskLogic`)**: a remaining `human-decision-required`, required risk labels, and matching against the risk table (if it fails, it falls back to `Wait` without starting Claude)<br/>・Updating `status:inprogress`, preparing the working branch (default: `ai/issue-<N>`; child Issues start from the integration branch, and a resume from `Wait` takes over the existing PR), recording existing formatter diffs<br/>・**`implement-decide` (between `Prepare` and `Think`)**: evaluates in an isolated container whether implementation may proceed, estimated risk (merged with Issue labels via `mergeRiskLevels`, adopting the higher side), and protected-path contact. On `outcome=wait`, `Think` is skipped and `Apply` falls back to `Wait` from `decision-result.json`; when `guardrails.decision.enabled` is `false`, the LLM is bypassed<br/>・*(After Claude implements and verifies)* reverting diffs in unedited files, running the quality gates, and, if there are changes, verifying the patch before pushing and creating the PR (adding `AI`; when everything is met, assigning `reviewers` and updating `status:inreview`; when work is incomplete, a quality gate fails, or required items are unmet, commenting the reason on the PR and falling back to `Wait`) |
| **`pull_request: [opened, synchronize, labeled]`**<br/>When a PR with the `AI` label or on an `ai/issue-*` branch is created / updated / labeled with `AI` | **`pr-review.yml`**<br/>(`reusable-pr-review.yml` / `EvaluateGateHandler`) | ・**Check 2 hard-constraint inspection (Gate 2 / `DiffGuardrailLogic`)**: inspects `protectedGlobs`, `maxChangedFiles`, `maxChangedLines`, and `forbidTestDeletion` (on a hard violation, or when the AI semantic audit is disabled, it short-circuits without starting Claude)<br/>・Posting the audit result on the Issue, adding `auto-release:eligible` to the PR on a pass, or `auto-release:blocked` plus a fall back to `status:wait` on a failure |
| **`pull_request: [labeled]` / `workflow_run: [completed]`**<br/>When `auto-release:eligible` is added to a PR or when CI completes (with the `AI` label) | **`pr-auto-merge.yml`**<br/>(`reusable-pr-auto-merge.yml` / `AutoMergeGate3Handler`) | ・**Check 3 (Gate 3 / `ReleasePromotionLogic`)**: evaluates `gate3.enabled`, the risk matrix (`Impact` / `Severity` are taken from the labels of the linked Issue), change-size limits, protected paths, CI, conflicts, etc., and squash-merges only when all are satisfied (disabled by default; holds while CI is `pending` and re-evaluates on CI completion, or waits for a human Approve when not permitted) |
| **`pull_request_review: [submitted]`** / **`workflow_run: [completed]`**<br/>When a human (non-Bot) sends `changes_requested` on an AI PR, or when a non-Toheros CI workflow fails | **`pr-revise.yml`**<br/>(`reusable-pr-revise.yml` / `RevisePrHandler`, `ReviseDecideHandler`) | ・Checking the combined review + CI revision iteration limit (`maxReviewIterations`) (if exceeded, it falls back to `Wait` without starting Claude), and fetching, secret-masking, and truncating failed Check Run summaries (excluding Toheros's own runs)<br/>・Updating `status:inprogress`, fetching the PR branch, recording existing formatter diffs<br/>・**`revise-pr-decide` (between `Prepare` and `Think`)**: rejects external triggers with `skipped_untrusted` and evaluates in an isolated container whether revision may proceed and whether protected paths are touched. On `outcome=wait`, `Think` is skipped and `Apply` falls back to `Wait`; when `guardrails.decision.enabled` is `false`, the LLM is bypassed<br/>・*(After Claude fixes and summarizes)* reverting unedited diffs, running the quality gates, verifying the patch before pushing, posting the PR revision summary and inline replies, requesting re-review, and updating `status:inreview` |
| **`pull_request_review: [submitted]`** / **`pull_request: [closed]`**<br/>When an AI PR or a parent integration PR is `approved` (or when a parent integration PR is manually merged into a tag branch) | **`release-promote.yml`**<br/>(`reusable-release-promote.yml` / `PromoteReleaseHandler`, `AdvanceParentProjectHandler`) | ・Merge eligibility (`auto-release:eligible`, or trusted Approve + CI success; release-candidate PRs `feature/tag-*` are excluded) and conflict detection. With no conflict, it squash-merges directly<br/>・When the base has advanced, it tries an automatic `git rebase`; on success it re-verifies the quality gates and Check 2 hard constraints without Claude and then squash-merges (on a protected-path conflict, it falls back to `Wait` without starting Claude)<br/>・Updating `status:release` for standalone / child Issues, explicitly closing child Issues, automatically creating the parent `Project`'s integration PR when all child Issues reach `Release`, and creating / updating a release-candidate PR when merged into a tag branch |
| **`push` (`feature/tag-*`, excluding automatic translation commits)**<br/>or **`workflow_dispatch`** (`discover_only` can be specified) | **`release-deploy.yml`**<br/>(`reusable-release-deploy.yml` / `DeployAndDiscoverHandler`, `AdvanceParentProjectHandler`) | ・(On a normal run) running `commands.smokeTest` and an optional SSH deployment. On a pass, it closes as completed the target `Release` Issue and the parent Issue of a merged parent integration PR, and sends the Cross-Repo parent progress notification; on a failure, it falls back to `Wait`<br/>・Deciding the start conditions for filing the next improvement Issue (`loop.enabled`, the open-backlog cap `maxOpenAiBacklogIssues`), and *(after Claude proposes)* filing a new Issue with an empty body plus the `AI` and `ai-discovered` labels (when `repositories.parents` is set, filing in the first parent repository an Issue whose body contains only the origin line) |

> [!NOTE]
> In addition to the 9 workflows above, this repository (`toheros`) itself also contains 3 CI workflows (`lint.yml` / `typecheck.yml` / `test.yml`) that run in parallel on `push` / `pull_request` triggers, plus `translate-readme.yml` which automatically translates `README.md` (see ["Automatic README translation"](#automatic-readme-translation)).

### 3. Features that should be handled by Claude (an LLM)

Only the **12 judgment, reasoning, and editing tasks (`prompts/*.md`)** that deterministic code cannot express are handled here, such as understanding the context of the whole codebase, interpreting natural-language requirements and review feedback, semantic proceed / wait gating, design and code editing, and judging semantic validity (`ClaudeRepositoryImpl` starts the CLI lazily, only when needed).

Each prompt is assigned to Haiku or Sonnet according to its default model (`models` setting; defaults described below). If multiple models are involved in a single row, it is placed under Sonnet. You can override the model used via the `models` setting.

#### 3-1. Haiku (lightweight judgment / summarization)

| Trigger (calling workflow and start condition) | Prompt definition (`prompts/*.md`) | Permissions / output format | Reasoning and editing Claude performs |
| :--- | :--- | :--- | :--- |
| **`issue-write-spec.yml`**<br/>When `AI` is added to an empty-body Backlog Issue (when `decision.enabled` is true) | **`spec-decider.md`** | No tools, single turn<br/>+ structured JSON | Pre-evaluates the initial `Impact / Severity` and whether the granularity is fit to proceed to spec drafting from the Issue title and comments; when a decision is needed, it outputs a summary `reason` and `decision_items`, structured questions in 4 categories (with options, a recommended option, and the rationale for the recommendation). |
| **`issue-implement.yml`**<br/>During `implement-decide` after `implement-prepare` and before `Think` (when `decision.enabled` is true) | **`implement-decider.md`** | No tools, single turn<br/>+ structured JSON | Evaluates from the spec and human reply comments whether implementation may proceed, whether protected paths are touched, the estimated `Impact / Severity`, and the task category `task_category` (`docs` / `test-only` / `refactor` / `feature`) (falls back to `Wait` when blocked). |
| **`issue-implement.yml`**<br/>After implementation and the quality gates pass, when unchecked acceptance criteria remain | **`acceptance-checker.md`** | Read-only tools<br/>+ structured JSON | Verifies whether the implementation diff (`git diff`) and test results satisfy each acceptance criterion (if a required item is not met, the deterministic code side falls back to `Wait`). |
| **`pr-review.yml`**<br/>After Check 2 hard constraints pass, when `checkRiskMatrix` / `checkSpecAlignment` is enabled | **`review-judge.md`** | Read-only tools<br/>+ structured JSON | Re-evaluates the semantic risk (`Impact / Severity`) of the actual diff that passed the hard constraints, and audits for deviations from the Issue spec. |
| **`pr-revise.yml`**<br/>During `revise-pr-decide` after `revise-pr-prepare` and before `Think` (when `decision.enabled` is true) | **`revise-decider.md`** | No tools, single turn<br/>+ structured JSON | Evaluates from the review feedback and spec whether automatic revision may proceed, whether protected paths are touched, whether human judgment is needed, and the `task_category` of the fix (falls back to `Wait` when blocked). |
| **`pr-revise.yml`** or **`issue-implement.yml`**<br/>Right after pushing a review revision (including a resume from `Wait`) | **`revision-summarizer.md`** | Read-only tools<br/>+ structured JSON | Generates an overall revision summary of what was fixed and how in response to the review feedback, plus reply text for each inline thread. |
| **`release-deploy.yml`**<br/>After release completes (or when `discover_only: true`), when within the filing quota | **`issue-discoverer.md`** | Read-only tools<br/>+ structured JSON | Investigates the code in `focusAreas` and recent Issues, and finds and proposes one non-duplicate candidate (title) for the next autonomous improvement Issue. |

#### 3-2. Sonnet (generation / editing / design)

| Trigger (calling workflow and start condition) | Prompt definition (`prompts/*.md`) | Permissions / output format | Reasoning and editing Claude performs |
| :--- | :--- | :--- | :--- |
| **`issue-decompose-project.yml`**<br/>When `status:taskgroup` / `status:projectgroup` + `AI` is added (after passing the eligibility check) | **`project-decomposer.md`** | Read-only tools<br/>+ structured JSON | Investigates the parent `TaskGroup` / `ProjectGroup`'s code, splits and designs it into self-contained child Issues within the guardrail line limit, and separates what the AI handles from what needs human judgment. |
| **`issue-write-spec.yml`**<br/>When `AI` is added to an empty-body Backlog Issue (after passing the eligibility check) | **`spec-writer.md`** | Read-only tools<br/>+ structured JSON | Drafts the spec, the acceptance-criteria checklist, and the initial `Impact / Severity` (and, when confirmation is needed, `decision_reason` and `decision_items`) from the Issue title, human comments, and an investigation of the related code. |
| **`issue-implement.yml`**<br/>After `AI` + `status:ready` is added and Gate 1 / `implement-decide` pass | **`implementer.md`** | Workspace-editing agent | Implements code and adds unit tests based on the spec, `CLAUDE.md`, and human comments (including unaddressed review feedback when resuming from `Wait`). |
| **`pr-revise.yml`**<br/>When `Request changes` is submitted on a PR within the revision limit and `revise-pr-decide` passes | **`pr-reviser.md`** | Workspace-editing agent | Fixes the code and updates the tests based on the PR's `Request changes` feedback (overall review and inline comments) and the Issue spec. |
| **`release-promote.yml`**<br/>When an automatic `git rebase` hits a conflict outside protected paths | **`conflict-resolver.md`** | Workspace-editing agent | Resolves Git rebase conflicts (outside protected paths) from a base-branch update by reconciling the intent of both changes. |

---

## 5. Directory Structure

- **Direct execution with no build step**: TypeScript runs directly with `tsx` (which supports InversifyJS decorators), so no pre-transpilation is needed.
- **Separation of Core and layers**: Composed of a standalone `core/` (VOs, DTOs, constants, error / result types, multilingual `i18n`, and common utilities) and the 6 layers under `src/` (`router` / `handler` / `presenter` / `client` / `repository` / `logic`) plus the Git working-tree layer `workspace/` and the launch shims in `stages/`.
- **Dogfooding setup**: This repository itself also contains the calling workflows (9 files), `.github/toheros.config.json`, and `CLAUDE.md`; inside `.github/workflows/`, the `reusable-*.yml` files (10), the calling `*.yml` files (9), `translate-readme.yml` (1), and the CI and release workflows coexist.

### Directory tree

```text
toheros/
├── .github/                           # Includes internal Composite Actions (prepare-trusted-stage / prepare-isolated-stage / archive-engine / run-stage)
│   ├── toheros.config.json            # Dogfooding configuration for this repository itself
│   ├── dependabot.yml                 # Automatic update configuration for GitHub Actions dependencies
│   ├── scripts/                       # Labels, Kanban, cost dashboard, and smoke test for this repository itself
│   ├── ISSUE_TEMPLATE/                # Issue templates for this repository itself
│   └── workflows/                     # reusable workflows (10) + self-calling (9) + automatic README translation (1) + CI / Release
│       ├── reusable-board-sync.yml            # Label change / Close → reflect on the Kanban board
│       ├── reusable-issue-decompose-group.yml # Parent Repo only: split ProjectGroup + AI into Backlog child Issues by syntax parsing
│       ├── reusable-issue-decompose-project.yml # Project + AI / status:sync: automatic split into multiple child Issues and child Repo sync
│       ├── reusable-issue-write-spec.yml      # Backlog: write the spec
│       ├── reusable-issue-implement.yml       # Ready → InProgress → InReview: implement and create a PR
│       ├── reusable-pr-review.yml             # InReview: check the diff
│       ├── reusable-pr-revise.yml             # Request changes → fix
│       ├── reusable-release-promote.yml       # Approve → merge
│       ├── reusable-pr-auto-merge.yml         # Auto-merge eligible PRs under Gate 3 conditions (opt-in)
│       ├── reusable-release-deploy.yml        # Release: smoke test, close as completed, file the next Issue
│       ├── {board-sync,issue-decompose-project,issue-write-spec,issue-implement,pr-review,pr-revise,release-promote,pr-auto-merge,release-deploy}.yml
│       ├── translate-readme.yml           # Automatic README.md → README.en.md translation (on push to feature/tag-*)
│       ├── check-develop-base.yml         # Head-branch constraint for PRs targeting develop (only feature/tag-x.y.z allowed)
│       └── {lint,typecheck,test}.yml      # CI (3)
│
├── core/                              # Standalone Core foundation (must not depend on src/)
│   └── entities/
│       ├── vo/                        # ValueObject base and domain VOs such as IssueNumber / BranchName / KanbanStatus / CommitSha / SemVerVo / VersionBumpVo / TagBranchPatternVo / ConfigVo / GuardrailsVo / Transition*Vo
│       ├── dto/                       # VO-based DTOs passed between layers (ToherosConfigDto / WorkflowContextDto / PatchArtifactDto / StateTransitionRuleDto / ThinkResultDto, etc.) and ClientDto.ts
│       ├── constants/                 # LabelsConst, WorkflowDefaultsConst, StateTransitionsConst, WaitReasonConst, MessagesConst
│       ├── errors/                    # AppError / ErrorCode / LogicResult<T>
│       ├── i18n/                      # Locale (9-locale resolution), MessageCatalog, SectionHeadings, ciFailureDetail, messages/{ja,en,zh-CN,zh-TW,es,fr,de,ko,pt}.ts
│       └── utility/                   # GitHubHttpClient (only for client/implement and di.config.ts), TemplateRenderer, ShellExecutor, UntrustedExecution, QualityGateFailure, Paths
│
├── src/                               # Layered engine implementation using InversifyJS DI
│   ├── DITypes.ts                     # DI service identifiers (Symbol.for)
│   ├── di.config.ts                   # Composition Root (buildBaseContainer / buildDecideContainer / buildThinkContainer / buildApplyContainer / createContainer / runWorkflowStage)
│   ├── router/                        # Launch-intake layer (supplement the event with related info via IClientRunContext / IClient*Api → build VO-based DTOs → dispatch to a Handler)
│   │   ├── interfaces/                # IWorkflowContextLoader, IWorkflowRouter, IStageContextLoader, IStageBundleLoader, IAcceptanceContextLoader, IPromoteReleaseContextLoader, IRevisePrContextLoader, shared/{IRouterConfigSource,ITrustPolicy,IIssueContextResolver,IPrBundleLoader,IParentProjectContextLoader,IThinkPatchArtifactReader}
│   │   └── implement/                 # WorkflowContextLoader (delegates to each loader), WorkflowRouter, shared/{RouterConfigSource,TrustPolicy,IssueContextResolver,PrBundleLoader,ParentProjectContextLoader,ThinkPatchArtifactReader}, stages/* (per-stage *ContextLoader / *BundleLoader / *BundleSerializer)
│   ├── handler/                       # Workflow progress-control layer (overall orchestration)
│   │   ├── interfaces/                # IAdvanceParentProjectHandler and all 18 Handler interfaces (including IImplementDecideHandler / IReviseDecideHandler / IPromoteRelease{Prepare,Think,Apply}Handler / IRevisePrThinkHandler; I*Support / IPromoteReleaseEffects listed separately)
│   │   └── implement/                 # SyncKanban / DecomposeProject / WriteSpec / Implement / ImplementDecide / ImplementThink / ImplementApply / EvaluateGate / RevisePr / RevisePrThink / ReviseDecide / PromoteRelease / PromoteRelease{Prepare,Think,Apply} / AutoMergeGate3 / DeployAndDiscover / ResolveCache / TranslateReadme / AdvanceParentProject (20 Handlers + helper classes *Support / PromoteReleaseEffects, TagBaseBranchResolver, configuredBoardOption)
│   ├── presenter/                     # External-change and display-formatting layer (template rendering + Issue / PR / Kanban / output updates via IClient*)
│   │   ├── interfaces/                # IIssuePresenter, IPullRequestPresenter, IKanbanPresenter, IActionOutputPresenter
│   │   └── implement/                 # IssuePresenter, PullRequestPresenter, KanbanPresenter, ActionOutputPresenter
│   ├── client/                        # External tracker / execution platform connection layer (isolates API / GraphQL / GITHUB_* env vars in IClient* abstractions and GitHub* implementations)
│   │   ├── interfaces/                # IClientIssueApi, IClientPullRequestApi, IClientLabelApi, IClientBoardApi, IClientCheckRunApi, IClientRunContext
│   │   └── implement/                 # GitHubIssueApi, GitHubPullRequestApi, GitHubLabelApi, GitHubProjectBoardApi, GitHubCheckRunApi, GitHubActionsRunContext
│   ├── repository/                    # AI agent execution and authentication layer (Anthropic OIDC / Claude Code CLI)
│   │   ├── interfaces/                # IOidcAuthProvider, IClaudeRepository
│   │   └── implement/                 # OidcAuthProviderImpl, ClaudeRepositoryImpl
│   ├── logic/                         # Pure domain-decision layer (no external I/O; 28 Logics in total)
│   │   ├── interfaces/                # IBranchLogic, IBranchNamingLogic, ICacheLogic, IConfigLogic, ICostDashboardLogic, ICostDashboardRenderLogic, IDecompositionLogic, IDiffGuardrailLogic, IDiscoveryLogic, IEngineOriginLogic, IEvaluateGateThinkResultLogic, IExecutionProfileLogic, IFileBundleLogic, IHierarchyTermLogic, IKanbanLogic, IParentAggregationLogic, IParentSplitLogic, IPatchVerificationLogic, IProtectedPathLogic, IReadmeTranslationLogic, IReleasePromotionLogic, IRevisionLogic, IRiskLogic, IStateTransitionLogic, ISyncLogic, ITokenScopeLogic, IVersionLogic, IWorkflowPinLogic
│   │   └── implement/                 # Branch naming, work/integration branch resolution, cache planning, config normalization, cost dashboard aggregation/rendering, parent decomposition, diff guardrails, autonomous Issue filing, engine-origin verification, Think result validation, execution profiles, file bundles, hierarchy terminology, Kanban, parent state aggregation, parent splitting, patch verification, protected path change detection, README translation helpers, release promotion / Gate 3 decision, review revision, risk Gate, state transition table & lock resolution, cross-repository sync, token scopes, SemVer calculation, and workflow SHA pin verification
│   ├── workspace/                     # Git workspace and publishing layer (separates read and push privileges across Think / Apply in the 3-job split)
│   │   ├── interfaces/                # IGitWorkspace, IGitPublisher
│   │   └── implement/                 # GitWorkspace (read & patch export), GitPublisher (verified patch application, push, and rebase; unbound in the Think container)
│   └── stages/                        # Thin launch shims called from Reusable Workflows (delegate to runWorkflowStage in di.config.ts; 22 in total)
│       ├── {sync-kanban,resolve-cache,resolve-lock,advance-parent,decompose-project,write-spec,evaluate-gate-think,evaluate-gate-apply,auto-merge-gate3,deploy-and-discover,translate-readme}.ts
│       └── {implement-prepare,implement-decide,implement-think,implement-apply,revise-pr-prepare,revise-pr-decide,revise-pr-think,revise-pr-apply,promote-release-prepare,promote-release-think,promote-release-apply}.ts
│
├── prompts/                           # Prompts for Claude Code (13)
│   ├── project-decomposer.md          # Split a Project into multiple child Issues at a granularity that fits the guardrails
│   ├── spec-decider.md                # Pre-evaluate initial risk and granularity before spec drafting
│   ├── spec-writer.md                 # Write the spec
│   ├── implement-decider.md           # Evaluate proceed / wait, protected-path contact, and estimated risk before implementation
│   ├── implementer.md                 # Implement
│   ├── acceptance-checker.md          # Check the acceptance criteria
│   ├── review-judge.md                # Check the diff's risk and deviation from the spec
│   ├── revise-decider.md              # Evaluate whether automatic revision may proceed for review feedback
│   ├── pr-reviser.md                  # Fix review feedback
│   ├── revision-summarizer.md         # Generate the review-fix summary and inline replies
│   ├── conflict-resolver.md           # Resolve merge conflicts
│   ├── issue-discoverer.md            # Look for the next improvement idea
│   └── translate-readme.md            # Translate README into English
│
├── templates/
│   ├── github/                        # Body and audit-comment templates for Issues / PRs created by the AI (default ja plus en/)
│   │   ├── issue/{spec-body,review-gate-comment}.md
│   │   ├── pull-request/{body,project-body,release-body}.md
│   │   └── en/{issue,pull-request}/*.md
│   ├── locales/                       # Multilingual templates (8 locales: de / en / es / fr / ko / pt / zh-CN / zh-TW)
│   │   └── {de,en,es,fr,ko,pt,zh-CN,zh-TW}/{github,caller-repo}/**
│   └── caller-repo/                   # Source of the adopter starter sets and this repository's shared assets (20 canonical files, no duplicates)
│       ├── shared/                    # Source files common to parent & child (9 files: 3 ISSUE_TEMPLATE / 3 scripts / 2 workflows / CLAUDE.md)
│       ├── child/                     # Source files specific to child / standalone (8 files: toheros.config.json + 7 calling workflows)
│       └── parent/                    # Source files specific to the parent (3 files: toheros.config.json + issue-decompose-group.yml + issue-decompose-project.yml)
├── README.md                          # Japanese version (source of truth)
├── README.en.md                       # English version (auto-translated by translate-readme.yml; do not edit manually)
├── CLAUDE.md                          # Claude Code development rules for this repository itself
└── tests/                             # Unit tests and DI architecture constraint tests (node --import tsx --test)
```

---

## 6. Architecture Diagrams

### Layer structure and dependency direction

The arrows in the diagram indicate the direction of "calls / references". Each layer is split into `interfaces/I*.ts` (abstractions) and `implement/*.ts` (`@injectable()` concrete classes), and they are wired together through dependency inversion (DIP).

- **Basic dependency rule**: Each concrete class (`implement/*.ts`) references only the `interfaces/I*.ts` of other layers, and the wiring between concrete classes is consolidated in the Composition Root (`src/di.config.ts`). `core/` can be referenced from every layer, but `core/` never depends on `src/`.
- **Responsibility boundaries of each layer**: `router` builds VOs / DTOs from the event payload, configuration (`RouterConfigSource`), and trust-boundary verification (`TrustPolicy`) first, and supplements only the missing related information (comments, linked Issues, review history, sibling Sub-issues, etc.) through `IClient*Api` (it does not read the Kanban state). `logic` is a pure decision layer with no external I/O (FS / HTTP / Shell / `process.env`), `presenter` formats external writes, `workspace` handles Git working-tree reads and verified patch publishing (leaving `IGitPublisher` unbound in the Think container to block pushes), and `repository` handles communication with Claude.
- **Naming and isolation rules for the `client` layer**: Client-independent abstractions and DTOs get `IClient*` / `Client*` (`src/client/interfaces/IClient*.ts`, `core/entities/dto/ClientDto.ts`), and GitHub-dependent concrete classes get `GitHub*` (`src/client/implement/GitHub*.ts`). Only `src/client/implement/**` and `src/di.config.ts` may reference `GitHubHttpClient` (and `IGitHubHttpClient` / `GitHubHttpError`), and Git shell operations (`git fetch` / `rebase` / `diff` / `commit` / `push`, etc.) are not part of the client layer.

```mermaid
block-beta
    columns 3

    WF["reusable-*.yml"] space GH[("GitHub API / Actions Env")]
    space:3
    STAGES["src/stages/*.ts<br/>(thin launch shims, 22)"] space CLIENT["client<br/>IClient* / GitHub*"]
    space:3
    DI["src/di.config.ts<br/>(Composition Root)"] space:2
    space:3
    ROUTER["router<br/>WorkflowRouter / WorkflowContextLoader<br/>RouterConfigSource / TrustPolicy"] space PRESENTER["presenter<br/>Issue / PullRequest / Kanban / ActionOutput"]
    space:3
    space HANDLER["handler<br/>*Handler (20)"] space
    space:3
    WORKSPACE["workspace<br/>GitWorkspace / GitPublisher"] REPOSITORY["repository<br/>ClaudeRepository / OidcAuthProvider"] LOGIC["logic<br/>*Logic (17, pure functions, no I/O)"]
    space:3
    space CLAUDE[("Claude Code CLI / Anthropic OIDC")] space

    WF --> STAGES
    STAGES -- "runWorkflowStage(stage)" --> DI
    DI -- "wires interfaces/I*.ts and implement/*.ts" --> ROUTER
    ROUTER --> HANDLER
    HANDLER --> LOGIC
    HANDLER --> PRESENTER
    HANDLER --> WORKSPACE
    HANDLER --> REPOSITORY
    ROUTER -- "read: fetch current state (IClient*)" --> CLIENT
    PRESENTER -- "write: update external state (IClient*)" --> CLIENT
    CLIENT -- "REST / GraphQL / GITHUB_*" --> GH
    REPOSITORY --> CLAUDE
```

### Execution sequence (example: `write-spec`)

All 22 stages launch via `runWorkflowStage` (21 of them, excluding `translate-readme`, run through the same `WorkflowRouter` pipeline). The flow in which `WorkflowRouter.run()` builds the Context DTO with `WorkflowContextLoader` and delegates it to the corresponding Handler is shown using `write-spec` (`WriteSpecHandler`) as an example, for when the `AI` label is added to an empty-body Issue (on error, it posts a comment, adds `human-decision-required`, and removes the `AI` label, then stops in `Backlog`).

```mermaid
sequenceDiagram
    autonumber
    participant Caller as Caller issue-write-spec.yml
    participant Reusable as reusable-issue-write-spec.yml
    participant Stage as src/stages/write-spec.ts
    participant DI as src/di.config.ts
    participant Router as WorkflowRouter
    participant Loader as WorkflowContextLoader
    participant Handler as WriteSpecHandler
    participant Logic as RiskLogic
    participant Repo as ClaudeRepository
    participant Presenter as IssuePresenter / KanbanPresenter
    participant Client as IClient* (GitHub*)
    participant GH as GitHub API / Actions Env
    participant Claude as Claude Code CLI

    Caller->>Reusable: uses (workflow_call)
    Reusable->>Stage: tsx src/stages/write-spec.ts
    Stage->>DI: runWorkflowStage("write-spec")
    DI->>Router: createContainer() & run("write-spec")
    Router->>Loader: loadWriteSpecContext()
    Loader->>Client: Read event / supplement missing info (IClientRunContext / IClient*Api)
    Client->>GH: GITHUB_EVENT_PATH / REST・GraphQL
    Loader-->>Router: WriteSpecContextDto
    Router->>Handler: handle(ctx)
    Handler->>Logic: evaluateSpecWriteEligibility()
    Logic-->>Handler: eligible
    Handler->>Presenter: syncIssueKanban(Backlog)
    Presenter->>Client: resolveBoard() / updateSingleSelectField()
    Client->>GH: Update Projects v2 Status
    Handler->>Repo: runJson("spec-writer.md", CLAUDE_TOOLS_READONLY)
    Repo->>Claude: OIDC authentication + claude -p (JSON inference)
    Claude-->>Repo: Spec JSON
    Repo-->>Handler: impact / severity / spec sections
    Handler->>Logic: normalizeImpact() / normalizeSeverity()
    Handler->>Loader: ctx.reloadLatestState()
    Loader->>Client: getIssue()
    Client->>GH: Re-fetch the latest Issue after inference completes
    Handler->>Logic: evaluateSpecWriteEligibility() (re-evaluate)
    Handler->>Presenter: renderSpecBody() → updateIssueBody()
    Presenter->>Client: updateBody()
    Client->>GH: Update the Issue body
    Handler->>Presenter: syncIssueKanban(targetStatus, impact, severity)
    Presenter->>Client: updateSingleSelectField()
    Client->>GH: Update Status / Impact / Severity
    Handler-->>Router: LogicResult
    Router-->>DI: LogicResult (on failure: log output and exit 1)
```

---

## 7. Installation Guide

These are the steps to adopt this into a product repository (`<product-org>/<product-repo>`). Work through Steps 1 to 7 in order.

> [!TIP]
> We recommend placing the repository and the Kanban board **under a GitHub Organization** (the Free plan is fine). With Org ownership, the GitHub App can be granted Kanban permissions, so no personal PAT is needed (if you use a personal account, see the note at the end of Step 7).

### Step 1. Check Actions permissions and copy the files

1. Open **Settings > Actions > General** of the product-side Org and confirm that **Allow all actions and reusable workflows** is selected (because workflows from another Org are called).
2. Depending on the role of the adopting repository, use [`scripts/build-caller-templates.mjs`](./scripts/build-caller-templates.mjs) to generate the starter set **for child / standalone repositories (`--role child`)** or **for the parent repository in Cross-Repo (`--role parent`)** directly into the adopting directory (execute permission is also granted to the scripts automatically).
   - **For child / standalone repositories (`--role child`, 18 files in total)**: Includes the full set of 9 workflows, including `issue-decompose-project.yml`. Use this for a normal single-repository adoption and for child repositories in Cross-Repo.
   - **For the parent repository (`--role parent`, 13 files in total)**: `.github/workflows/` contains **4** workflows: `issue-write-spec.yml` for Issue spec writing, `issue-decompose-group.yml` for the parent-Repo-only decomposition (`status:projectgroup` + `AI`), `issue-decompose-project.yml` for child Repo synchronization (`status:sync` / `status:taskgroup`), and `board-sync.yml` for kanban synchronization and receiving progress notifications from children (the configuration file includes example `repositories.role: "parent"` / `children` settings).

```bash
# When adopting into a child / standalone repository
node path/to/toheros/scripts/build-caller-templates.mjs --role child --out /path/to/your-product-repo

# When adopting into the parent repository of Cross-Repo (the workflows are the 4 files issue-write-spec.yml / issue-decompose-group.yml / issue-decompose-project.yml / board-sync.yml)
node path/to/toheros/scripts/build-caller-templates.mjs --role parent --out /path/to/your-parent-repo
```

| Copied file | Target set | When it runs |
| :--- | :---: | :--- |
| `.github/workflows/issue-decompose-group.yml` | **Parent only** | When a parent Issue without `status:sync` has both `status:projectgroup` and `AI` (in either order; syntactic split without Claude) |
| `.github/workflows/issue-decompose-project.yml` | **Parent & child** | In child / standalone repositories, when `AI` + `status:taskgroup` / `status:projectgroup` is added; in the parent, when `status:sync` or `AI` + `status:taskgroup` is added (the `status:projectgroup` route is excluded in the parent) |
| `.github/workflows/issue-write-spec.yml` | **Parent & child** | When the `AI` label is added to an Issue with no body written (status unset / `status:backlog`) |
| `.github/workflows/board-sync.yml` | **Parent, child & standalone** | Label change / Issue Close / `workflow_dispatch` from child repositories (starts `advance-parent`) |
| `.github/workflows/issue-implement.yml` | Child / standalone | When `AI` + `status:ready` is added |
| `.github/workflows/pr-review.yml` | Child / standalone | When a PR with the `AI` label or on an `ai/issue-*` branch is created / updated (integration PRs without the `AI` label are excluded) |
| `.github/workflows/pr-revise.yml` | Child / standalone | When a PR gets Request changes or when CI (`workflow_run`) fails on an AI PR |
| `.github/workflows/release-promote.yml` | Child / standalone | When a PR is Approved |
| `.github/workflows/pr-auto-merge.yml` | Child / standalone | Triggered when `AI` + `auto-release:eligible` is added or when CI (`workflow_run`) completes (merges only when `gate3.enabled: true`) |
| `.github/workflows/release-deploy.yml` | Child / standalone | Push to the default branch / manual run (`discover_only` files only the next Issue) |
| `.github/ISSUE_TEMPLATE/{task-spec.md,task-spec.en.md,config.yml}` | **Parent & child** | Issue templates |
| `.github/toheros.config.json` / `.github/scripts/*.sh` / `CLAUDE.md` | **Parent & child** | Configuration (the parent version includes example `repositories` settings), initial-setup / smoke-test scripts (all `.sh` files require `--role parent\|child`), development rules |

> [!NOTE]
> - If your default branch is not `develop` (for example `main`), rewrite `on.push.branches: [develop]` in `release-deploy.yml`.
> - If you fork this repository and use it, rewrite only the repository path in `uses:` of each workflow.

> [!IMPORTANT]
> The starter workflows call the engine **pinned to a commit SHA (40 characters)**. Pinning is done in **exactly one place**, the `uses: mamepon-developers/toheros/.github/workflows/reusable-*.yml@<40-char SHA> # vX.Y.Z` line of each workflow (keep the human-readable tag in the trailing comment). Do not reference a mutable branch (`develop`) or a bare tag, because engine-side changes could then run immediately with the adopting repository's secrets. When updating, change the SHA in `uses:` and the tag in the comment together.
> **Note on updating the SHA when distributing or migrating to v5.0.0**: The `reusable-<target domain>-<action>.yml` files (all 10, including `reusable-issue-decompose-group.yml`) do not exist at the commit SHAs of release tags earlier than v5.0.0. When distributing or applying the starters (`templates/caller-repo/{parent,child}/`) to a repository, be sure to update the commit SHA to v5.0.0 or later, the `# vX.Y.Z` comment, and the Reusable Workflow file name in `uses:` at the same time before distributing them.

### Private operation (replacing the repository path in `uses:`)

Depending on the visibility of the adopting repository and the engine, there are three patterns.

| Pattern | Setup | Required action |
| :--- | :--- | :--- |
| (a) Only the adopting repository is private | Use the public `mamepon-developers/toheros` engine as is | No extra action is needed (leave `uses:` at its default). |
| (b) Engine is a private fork | The adopting repository is public, and the engine is your organization's private fork | Replace the repository path in `uses:` with the fork, and set the Actions access permission on the fork side. |
| (c) Both are private | Both the adopting repository and the engine are private | Do the same replacement and permission setup as (b). |

**Version pinning and automatic updates (Renovate / Dependabot)**: The engine is referenced in exactly one place, `uses: ...@<40-char SHA> # vX.Y.Z`. The SHA in `uses:` and the tag in the comment can be updated automatically with either of the following.

- **Renovate**: The `github-actions` manager recognizes the `@<SHA> # vX.Y.Z` format and opens a PR that updates the SHA and the tag comment together (the `helpers:pinGitHubActionDigests` preset keeps SHA pinning in place).
- **Dependabot**: Set `package-ecosystem: "github-actions"` (`directory: "/"`) in `.github/dependabot.yml`, and it likewise opens PRs that update the SHA and the tag comment.

Have a human review each update PR before merging.

**OIDC for the Prepare-only audience `toheros-engine-ref` (security)**: Only the first Prepare job of a reusable workflow requests a GitHub OIDC token with the audience `toheros-engine-ref`, and derives the repository, ref, and commit SHA of the engine that was actually called from the token's `job_workflow_ref` / `job_workflow_sha`. If the pinned value in `uses:` does not match the OIDC value, the run fails, so the caller side cannot substitute a different engine or revision. This audience is dedicated to Prepare, separated from other OIDC uses such as Claude authentication, and no adopting-repository secret needs to be passed.

**Pre-bundled engine (skipping `pnpm install` / `tsx` in downstream jobs)**: In the four multi-job reusable workflows (`implementer` / `review-gate` / `revise-pr` / `approve-release`), the initial Prepare / `resolve-lock` job bundles the OIDC-verified engine into ESM under `dist/bundled/` using `scripts/bundle-engine.mjs` (`pnpm bundle:engine`, esbuild) and distributes a lightweight `toheros-engine.tar` artifact containing only `dist/bundled`, `.github/actions`, `prompts`, and `templates`. `node_modules` is excluded; downstream jobs unpack the artifact, verify `ENGINE_SHA` parity and the absence of `node_modules`, and run stages directly with `node dist/bundled/stages/<stage>.mjs` without `pnpm install` or `tsx`. The OIDC engine-ref trust boundary is unchanged. When no pre-built bundle is present, execution falls back to the traditional path (`pnpm install` + `tsx`, or `node --experimental-strip-types` if `tsx` is absent).

**Replacing `uses:`**: `uses: owner/repo/.github/workflows/reusable-*.yml@ref` cannot be parameterized with `${{ }}`. When using a private fork, replace **only the repository path** in `uses:` in the workflows under `.github/workflows/` (all 9 files for child / standalone repositories; the 4 files `issue-write-spec.yml` / `issue-decompose-group.yml` / `issue-decompose-project.yml` / `board-sync.yml` for the parent repository) for each adopting repository (keep `@<40-char SHA> # vX.Y.Z` in the same format, matching the corresponding SHA and tag in your fork).

- `issue-write-spec.yml` / `issue-decompose-group.yml` (parent only) / `issue-decompose-project.yml` / `issue-implement.yml` / `pr-review.yml` / `pr-revise.yml` / `release-promote.yml` / `pr-auto-merge.yml` / `release-deploy.yml` / `board-sync.yml` (all under `.github/workflows/`)

```bash
# Example: replace with <your-org>/toheros-private
sed -i 's#mamepon-developers/toheros#<your-org>/toheros-private#g' .github/workflows/*.yml
```

**Actions access permission**: On the private engine fork, open **Settings → Actions → General → Access**, choose "Accessible from repositories in the organization (or user)", and allow reusable workflow calls from the adopting repository.

**Authentication for fetching the engine (when using a private engine fork in (b) or (c))**: The reusable workflow tries the following authentication methods, in this order, to check out the engine fork.

1. **GitHub App token**: Install the App on **both the adopting repository and the engine fork**. The permission required on the engine fork is **Contents: Read** (grant the adopting repository the permissions needed for normal operation).
2. **Anonymous**: If the App cannot fetch it, an anonymous fetch is attempted (this succeeds only for public engines).
3. **`PROJECT_PAT`**: A fallback when the above cannot fetch it.

If the **owners differ** between the adopting repository and the engine fork, the App can be installed on only a single owner and cannot fetch the engine, so you need a **`PROJECT_PAT`** that can read the engine fork (a least-privilege Fine-grained PAT whose scope includes the engine fork).

### Step 2. Product settings (3 files)

- **`.github/toheros.config.json`** (see [8. Configuration Reference](#8-configuration-reference) for details): Because the starter template is language-neutral (`packageManager: ""` and empty `commands`), set `board.owner` (the Org name), `commands` for your target language (including runtime setup via `commands.setup`; skip unneeded steps with `""`), `guardrails.protectedGlobs` (protected paths — add your language's manifest and lockfiles), `reviewers`, `branches` / `pullRequest` (see [Branch naming and PR templates](#branch-naming-and-pr-templates)), and `loop.focusAreas` (directories to explore for improvements). Set `packageManager` only when adopting in a Node.js project.
- **`CLAUDE.md`**: Write the development rules you want Claude Code to follow, such as the architecture, the role of each directory, coding conventions, and the testing policy.
- **`.github/scripts/smoke-test.sh`**: Write the post-release checks (build / test verification, a `/health` connectivity check, and so on). If the exit code is non-zero, the target Issue falls back to `Wait`.

> [!IMPORTANT]
> **Lockfile caveats for products that use `npm`**
> When you set `packageManager: "npm"`, **commit `package-lock.json` to the repository and set `commands.install` to `"npm ci"`**. If you leave it uncommitted with `"npm install"`, the lockfile is newly generated during the job and mixed into the commit, which violates `protectedGlobs` (`package-lock.json`) and stops at `Wait` in Check 2.

### Step 3. Create labels and the Kanban board

Use the `gh` CLI to create the 22 labels and the Kanban board (8 statuses). All `.sh` scripts in the starter (`setup-labels.sh` / `setup-board.sh` / `cost-dashboard.sh` / `smoke-test.sh`) **require the `--role <parent|child>` option** (there is no default value and no automatic detection from environment variables or configuration files; specify `--role child` explicitly for child / standalone repositories and `--role parent` for the parent repository). Right after a normal `gh auth login`, the **`project` scope** needed for Kanban operations is not attached, so run `gh auth refresh` first.

```bash
cd /path/to/your-product-repo

# 0. Add the project scope to the gh CLI (first time only; if <product-org> appears on the approval screen, also press "Grant" next to it)
gh auth refresh -h github.com -s project

# 1. Create the 22 labels (child / standalone repositories use --role child to create status:taskgroup; the parent repository uses --role parent to create status:projectgroup)
bash .github/scripts/setup-labels.sh --role child <product-org>/<product-repo>
# For the parent repository:
# bash .github/scripts/setup-labels.sh --role parent <product-org>/<parent-repo>

# 2. Create the Kanban board, link the repository, set up the 8 statuses + Impact/Severity, and configure the Board view (also audits the built-in Workflows)
bash .github/scripts/setup-board.sh --role child <product-org>/<product-repo>
# For the parent repository (the first status becomes ProjectGroup):
# bash .github/scripts/setup-board.sh --role parent <product-org>/<parent-repo>

# 3. (After configuring the built-in Workflows in the Web UI) run only the audit for missing ON/OFF settings and conflicts
bash .github/scripts/setup-board.sh --role child --check-workflows <product-org>/<product-repo>
# For the parent repository:
# bash .github/scripts/setup-board.sh --role parent --check-workflows <product-org>/<parent-repo>
```

- **Recording `board.projectNumber`**: Put the `projectNumber` (for example `1`) printed at the end by `setup-board.sh` into `board.projectNumber` in `.github/toheros.config.json` (it is auto-detected even with `null`, but pinning it is safer when the Org has multiple Kanban boards. Only an integer of 1 or more, or a positive-integer string such as `"3"`, is valid; anything else is treated as `null`).
- **Automatic creation of the Board view**: A **Board-layout view arranged by the Status column (default name `Kanban`, changeable with the `BOARD_VIEW_NAME` environment variable)** is created automatically via the REST API (it is skipped if one already exists; if it could not be created because of insufficient permissions or the like, a warning is shown and the script still exits normally, so add it manually with **"+ New view" → "Board"**).

#### What the script automates and what is set manually in the Web UI

| Initial Kanban setting | Automatable | Reason / how to handle |
| :--- | :---: | :--- |
| Creating the Kanban board (Projects v2) and linking the repository | **Automatic** | Done with GraphQL (`createProjectV2` / `linkProjectV2ToRepository`) |
| Setting up the 8 statuses (`ProjectGroup` in the parent Repo, `TaskGroup` in child / single Repos), the `Impact` and `Severity` fields, and colors | **Automatic** | Done with GraphQL (`createProjectV2Field` / `updateProjectV2Field`) |
| Creating the `Kanban` (Board layout) view | **Automatic** | Done with the REST API (`POST .../projectsV2/{number}/views`) |
| Auditing and warning about the ON / OFF state of the built-in Workflows | **Automatic (audit only)** | Read with GraphQL (`ProjectV2.workflows`) and checked with `--check-workflows` (exit code `1` when unset or conflicting) |
| **Switching ON / OFF** of the built-in Workflows | **Manual (Web UI)** | The GitHub API has no Mutation / endpoint to enable or disable a `ProjectV2Workflow` |
| **Filter conditions and set values** of the built-in Workflows (`is:issue is:open` / `Status: Backlog`) | **Manual (Web UI)** | The `ProjectV2Workflow` type does not expose condition or set-value fields, so reading and writing them through the API is not possible |
| Changing / deleting the default `View 1` (Table) and turning ON the card display fields (`Labels` / `Impact` / `Severity`) | **Manual (Web UI)** | The Projects v2 Views API only supports creating views (`name` / `layout`) and offers no API for display-field settings |

#### Initial setup steps in the Kanban Web UI

Open the Kanban board on the web (`https://github.com/orgs/<product-org>/projects/<N>`) and configure the following manual items. After setting them, run `bash .github/scripts/setup-board.sh --role <parent|child> --check-workflows <product-org>/<product-repo>` to check for anything missed.

1. Open the **`...` menu > Workflows** at the top right and turn **ON (required)** the two workflows **Auto-add to project** (select the target repository and save with the filter `is:issue is:open`) and **Item added to project** (save with Set value: `Status: Backlog`).
2. On the same screen, turn **OFF (required)** every other built-in Workflow that changes the status or auto-closes Issues (if left ON, `Release` and `Wait` get overwritten, and Issues get closed before the smoke test).
3. Open the `Kanban` (Board) view (if it has not been created, add a Board view with Column: `Status`), turn ON **`Labels`, `Impact`, and `Severity`** under **Fields**, and **Save**.

| Built-in Workflow | Setting | Reason |
| :--- | :---: | :--- |
| `Auto-add to project` | **ON** | Automatically adds new Issues (`is:issue is:open`) to the Kanban board |
| `Item added to project` (Status: Backlog) | **ON** | Places the added Issue in `Backlog` |
| `Auto-add sub-issues to project` | **Optional (ON allowed)** | Automatically adds child Issues (Sub-issues) to the Kanban board (it does not overwrite the status, so there is no conflict) |
| `Item closed` | **OFF** | ON by default. It moves the item to `Done` on Close and overwrites `Release` |
| `Pull request merged` | **OFF** | ON by default. It moves the item to `Done` on merge and overwrites `Release` |
| `Pull request linked to issue` | **OFF** | Rewrites the status when a PR is linked and overwrites `Wait` and the label-sync result |
| `Auto-close issue` | **OFF** | Auto-closes the Issue when the Kanban status changes, breaking the `Release` wait before the smoke test passes |
| `Code review approved` | **OFF** | Changes the status when a review is approved and overwrites `Wait` and the like |
| `Code changes requested` | **OFF** | Changes the status on a change request and overwrites `Wait` and the like |
| `Item reopened` | **OFF** | Rewrites the status when an Issue is reopened and overwrites the label state |

#### The 22 labels that are created

This is the list of labels created by `setup-labels.sh`. The names, colors, and descriptions match `LABEL_COLORS` / `LABEL_DESCRIPTIONS` in `core/entities/constants/LabelsConst.ts`, and if one has not been created at run time it is created automatically with the same definition (applied by: 👤 human / 🤖 AI).

##### AI execution target

| Label | Color | Applied by | Main timing / workflow | Purpose |
| :--- | :---: | :---: | :--- | :--- |
| `AI` | `#7057ff` | 👤🤖 | 👤 Added after confirming the spec. 🤖 When filing child Issues (`issue-decompose-project.yml`), creating a PR (`issue-implement.yml`), and filing improvement Issues (`release-deploy.yml`) | Attach to Issues you want to hand to the AI (changeable with `aiLabel` in `.github/toheros.config.json`) |

##### Status (exactly one)

| Label | Color | Applied by | Main timing / workflow | Purpose |
| :--- | :---: | :---: | :--- | :--- |
| `status:projectgroup` | `#fb8500` | 👤 | Added by a human when creating a parent Issue in the parent repository (combined with `AI`, `issue-decompose-project.yml` starts) | Kanban `ProjectGroup` (Orange). For the parent umbrella Issue in the parent repository |
| `status:taskgroup` | `#fb8500` | 👤 | Added by a human when creating a parent Issue in a child / single repository (combined with `AI`, `issue-decompose-project.yml` starts) | Kanban `TaskGroup` (Orange). For the parent umbrella Issue in a child / single repository |
| `status:backlog` | `#cfd3d7` | 👤🤖 | When an Issue is created. 🤖 When filing child / improvement Issues, when appending a spec (`issue-write-spec.yml`), and in Kanban sync (`board-sync.yml`) | Kanban `Backlog` (Gray) |
| `status:ready` | `#0969da` | 👤 | Added together with `AI` after confirming the spec. Re-added when resuming from `Wait` (`issue-implement.yml` starts) | Kanban `Ready` (Blue). Added together with `AI`, implementation starts |
| `status:inprogress` | `#1a7f37` | 🤖 | When implementation starts (`issue-implement.yml`) and when fixing after Request changes (`pr-revise.yml`) | Kanban `InProgress` (Green). Being implemented / fixed |
| `status:inreview` | `#fbca04` | 🤖 | When a PR is created / updated (`issue-implement.yml` / `pr-revise.yml`) | Kanban `InReview` (Yellow). Waiting for PR review |
| `status:release` | `#8250df` | 🤖👤 | When a PR is Approved → squash merged (`release-promote.yml`) when a child / standalone Issue is closed, and when all child Issues of a `status:sync` parent are closed | Kanban `Release` (Purple). Completed state of child Issues, standalone Issues, and parents whose children are only in other repositories |
| `status:wait` | `#cf222e` | 🤖👤 | When a spec decision is needed, the risk table disallows it, a quality gate fails, the diff check fails, or the smoke test fails (each workflow). A human may also add it manually | Kanban `Wait` (Red). Waiting for a human decision |
| `status:done` | `#f778ba` | 🤖👤 | When all child Issues become `Release` (`release-deploy.yml` / `board-sync.yml`) and when the parent Issue is closed | Kanban `Done` (Pink). Completed state of `TaskGroup` / `ProjectGroup` (parent Issue) with children in the same repository |

##### Impact (exactly one)

| Label | Color | Applied by | Main timing / workflow | Purpose |
| :--- | :---: | :---: | :--- | :--- |
| `impact:low` | `#c2e0c6` | 🤖👤 | The AI makes an initial evaluation when appending the spec (`issue-write-spec.yml` / `issue-decompose-project.yml`). A human may review and change it | Impact on the system: low |
| `impact:medium` | `#fef2c0` | 🤖👤 | Same as above | Impact on the system: medium |
| `impact:high` | `#f9d0c4` | 🤖👤 | Same as above | Impact on the system: high |

##### Severity (exactly one)

| Label | Color | Applied by | Main timing / workflow | Purpose |
| :--- | :---: | :---: | :--- | :--- |
| `severity:low` | `#bfdadc` | 🤖👤 | The AI makes an initial evaluation when appending the spec (`issue-write-spec.yml` / `issue-decompose-project.yml`). A human may review and change it | Functional / business severity: low |
| `severity:medium` | `#f9c513` | 🤖👤 | Same as above | Functional / business severity: medium |
| `severity:high` | `#d93f0b` | 🤖👤 | Same as above | Functional / business severity: high |

##### Version impact / SemVer (exactly one)

| Label | Color | Applied by | Main timing / workflow | Purpose |
| :--- | :---: | :---: | :--- | :--- |
| `version:major` | `#b60205` | 🤖👤 | Applied during spec confirmation (a human may review and change it) | SemVer major (`(x+1).0.0`): service-external breaking change (removing or incompatibly changing public APIs, external contracts, configuration keys, or output formats) |
| `version:minor` | `#1d76db` | 🤖👤 | Same as above | SemVer minor (`x.(y+1).0`, default): backward-compatible feature addition / service-internal incompatible change (internal interfaces / DTOs, etc.) |
| `version:patch` | `#5319e7` | 🤖👤 | Same as above | SemVer patch (`x.y.(z+1)`): backward-compatible non-breaking change (bug fixes, internal refactoring, or docs / tests / wording only) |

##### PR gate and autonomous-loop control

| Label | Color | Applied by | Main timing / workflow | Purpose |
| :--- | :---: | :---: | :--- | :--- |
| `auto-release:eligible` | `#0e8a16` | 🤖 | Added to the PR when the diff check passes (`pr-review.yml`) | The diff check passed. When a human Approves, it is merged automatically |
| `auto-release:blocked` | `#d93f0b` | 🤖 | Added to the PR when the diff check fails (`pr-review.yml`) | The diff check failed / escalated. Not merged automatically |
| `ai-discovered` | `#0052cc` | 🤖 | When the AI files an improvement Issue after release (`release-deploy.yml`) | An improvement Issue filed by the AI in the post-release autonomous loop |
| `human-decision-required` | `#b60205` | 🤖 | When splitting a parent Issue needs a human decision (`issue-decompose-project.yml`) | A state that needs human review / decision (used together with `status:wait`) |

### Step 4. Prepare the GitHub App (Bot)

Prepare a Bot account for the AI's operations in the **product-side Organization**.

> [!WARNING]
> **Be careful not to confuse this with the personal-account creation page (`https://github.com/settings/apps/new`).**
> If you create it on the personal side, you cannot grant the Organization's Kanban permission (`Projects`). Always create it at **`https://github.com/organizations/<product-org>/settings/apps/new`**.

> [!TIP]
> **When adopting it in a second or later repository in the same Org**
> No new creation is needed. Just add the target repository under **Configure > Repository access** of the existing App from `https://github.com/organizations/<product-org>/settings/installations`, and you can reuse the same `GH_APP_ID` and `.pem` private key.

> [!NOTE]
> **Identifying its own App (REVISION_SUMMARY comments)**: The review-revision loop treats as "addressed" only those comments with the `REVISION_SUMMARY` marker that were **written by its own App** (the comment's `performed_via_github_app` `id` / `slug` matches its own App). The same marker written by other bots or humans is ignored. The App's own identifier is obtained from the environment variable `GH_APP_SLUG` (effectively required; set from the `app-slug` input) and the optional `GH_APP_ID` (`GET /app` is not used because it requires an App JWT). If neither can be obtained, a warning is logged and the comment is treated as unaddressed (the safe side).
>
> **Determining "addressed" via Check Run**: When a fix is completed, a Check Run `toheros/revision` (`external_id` = the ID of the review that was addressed) is recorded on the head SHA, and only Check Runs **created by its own App** are prioritized as input for the "addressed" decision (Check Runs from other Apps are ignored). `toheros/gate2` is recorded in the same format. Creating and fetching Check Runs requires **`checks: write`** in the workflow `permissions` (a human must add it in the adopting repository). If it is not granted (403), a warning is logged, the decision falls back to the comment-based one above, and the revision loop continues.

1. Open **`https://github.com/organizations/<product-org>/settings/apps/new`** and fill in the basic information.
   - **GitHub App name**: Any unique name (example: `<product>-toheros`. PRs show it as `<product>-toheros[bot]`)
   - **Homepage URL**: `https://github.com/<product-org>/<product-repo>`
   - **Webhook**: **Uncheck `Active`** (not needed, because events are received through GitHub Actions)
2. Set the permissions to the minimum and create the App. Only the permissions in the following table are needed.

   | Category | Permission | Purpose |
   | :--- | :--- | :--- |
   | Repository permissions (required) | `Contents: Read and write` | Pushing branches, rebasing, and merging |
   | Repository permissions (required) | `Issues: Read and write` | Appending specs, checklists, comments, labels, and Sub-issues |
   | Repository permissions (required) | `Pull requests: Read and write` | Creating PRs, fetching reviews, assigning reviewers, and merging |
   | Repository permissions (required) | `Metadata: Read-only` | Selected automatically (no change needed) |
   | Organization permissions (optional) | `Projects: Read and write` | **Only when using the Organization's Kanban board**. Used to update the Kanban board |

   - **Where can this GitHub App be installed?**: `Only on this account`
   - **Permissions not to grant**: Do **not** grant `Workflows` (so that the AI cannot push to `.github/workflows/**`), any other Repository / Organization permissions such as `Administration` / `Secrets` / `Members`, or any User permissions / Account permissions (`Actions` is not needed for single-repository operation either; grant `Actions: Read and write` **only** to child-repository Apps that dispatch completion events to a parent repository in Cross-Repo setups. Install this App on the parent repository as well, so that a short-lived `actions: write` token can be minted for the parent repository alone — see [Parent/child repository hierarchy (`repositories`)](#parentchild-repository-hierarchy-repositories-optional)).
   - **Subscribe to events**: Select nothing (not needed, because the Webhook is disabled).
   - If you do not use the Kanban board and do not give the App the `Projects` permission, pass `""` to the `gh-app-organization-projects-permission` input of each Reusable Workflow.
   - The token issued by the workflows is limited (`repositories:`) to the calling repository (plus same-owner related repositories configured under `repositories.children` / `repositories.parents` in `toheros.config.json`). This scope is determined from `toheros.config.json` on the **default branch**, so changes to `repositories` made in a PR are not reflected (if the configuration cannot be fetched or the JSON is invalid, the scope is the calling repository alone; when `repositories` is given explicitly as an input, the configuration is not consulted, as before). If a configured related repository is not included in the App's Repository access, the workflow does not fall back to a single repository with only a warning; instead, a pre-check fails with an error and the Job Summary lists the missing repositories. `spec-writer` and `kanban-sync` work with `contents: read`, but other workflows request `contents: write`, so the App itself needs the union of the permissions above.
3. After creating it, do the following three things.
   - Note the **App ID** (a number) at the top of the screen
   - Under **Private keys > Generate a private key**, download **only one** `.pem` file and store it safely
   - From **Install App** in the left menu, install it on the Org and choose only the target repositories with **`Only select repositories`** (do not choose `All repositories`)

### Step 5. Anthropic authentication setup (no API key)

Set things up so that Claude Code can be used with the GitHub Actions OIDC token, without issuing a fixed API key.

1. Use the following commands to get the numeric IDs of the Org and the repository and generate the **string for the Subject Pattern**.

```bash
ORG="<product-org>"
REPO="<product-repo>"
ORG_ID=$(gh api "orgs/${ORG}" --jq '.id')
REPO_ID=$(gh api "repos/${ORG}/${REPO}" --jq '.id')
echo "repo:${ORG}@${ORG_ID}/${REPO}@${REPO_ID}:*"
```

> [!IMPORTANT]
> Transferring the repository to a different Org changes `<product-org>@<org_id>`, so when you transfer it, update both the **Subject Pattern** and the **Claim Conditions** on the Anthropic side.

2. In the Anthropic Console (`https://platform.claude.com/keys/workload-identity`), prepare a Workspace and a Service Account, and create a **Workload Identity Federation Rule**.
   - **Issuer URL**: `https://token.actions.githubusercontent.com`
   - **Audience**: `https://api.anthropic.com`
   - **Subject Pattern**: `repo:<product-org>@<org_id>/<product-repo>@<repo_id>:*` as printed above
   - **Claim Conditions** (optional): `repository = "<product-org>/<product-repo>"` / `repository_owner = "<product-org>"`
3. Note the four issued IDs (`ANTHROPIC_FEDERATION_RULE_ID`: `fdrl_...`, `ANTHROPIC_ORGANIZATION_ID`: UUID, `ANTHROPIC_SERVICE_ACCOUNT_ID`: `svac_...`, `ANTHROPIC_WORKSPACE_ID`: `wrkspc_...`).

> [!TIP]
> **When adopting it in a second or later repository (even in a different Org)**
> Simply reuse the existing Organization / Workspace (`wrkspc_...`) / Service Account (`svac_...`) as is, and you are done by **adding just one Federation Rule (`fdrl_...`) for the new repository** under the same Service Account.

### Step 6. Register Variables and Secrets

Register them under **Settings > Secrets and variables > Actions** of the product repository (`https://github.com/<product-org>/<product-repo>/settings/secrets/actions`).

> [!WARNING]
> Organizations on the GitHub Free plan have limits on sharing Organization secrets, so, whether the repository is Private or Public, registering them as repository-level **Repository secrets / variables** is the reliable approach.

#### Variables (the `Variables` tab)

| Name | Required | Content |
| :--- | :---: | :--- |
| `GH_APP_ID` | ✅ | The App ID (a number) from Step 4 |
| `ANTHROPIC_FEDERATION_RULE_ID` | ✅ | The Federation Rule ID from Step 5 (`fdrl_...`) |
| `ANTHROPIC_ORGANIZATION_ID` | ✅ | The Organization ID from Step 5 (UUID) |
| `ANTHROPIC_SERVICE_ACCOUNT_ID` | ✅ | The Service Account ID from Step 5 (`svac_...`) |
| `ANTHROPIC_WORKSPACE_ID` | ✅ | The Workspace ID from Step 5 (`wrkspc_...`) |
| `DEPLOY_ENVIRONMENT` | Optional | The name of the GitHub Environment in which the deploy job runs. Setting **Required reviewers** or branch restrictions on the Environment makes human approval mandatory before deployment |
| `LOG_LEVEL` | Optional | The minimum level of engine logs to output (`FATAL` / `ERROR` / `WARN` / `INFO` / `DEBUG` / `TRACE`, default `INFO`. See [Log output (`LOG_LEVEL`)](#log-output-log_level) for details) |

#### Secrets (the `Secrets` tab)

| Name | Required | Content |
| :--- | :---: | :--- |
| `GH_APP_PRIVATE_KEY` | ✅ | The entire contents of the `.pem` file downloaded in Step 4 (from `-----BEGIN ...` to the end) |
| `DEPLOY_SSH_HOST` / `USER` / `KEY` / `COMMAND` | Optional | When you also want to deploy over SSH at release time |
| `DEPLOY_SSH_KNOWN_HOSTS` | Optional (recommended for SSH deployment) | The deployment target's host key (for example the verified output of `ssh-keyscan -H <host>`). When set, the host key is verified strictly (when unset, it uses `accept-new`, which trusts the first connection, and a warning appears) |
| `PROJECT_PAT` | Optional | When using a PAT instead of a GitHub App. A **Fine-grained PAT limited to the target repositories with least privilege is required** (if you also use it to fetch a private engine fork, include the engine fork in its scope and grant Contents: Read. The engine fetch tries App → anonymous → `PROJECT_PAT` in that order, so it is needed when the owners of the adopting repository and the engine differ). Do not use cross-repository PATs such as Classic PATs or PATs covering all repositories |
| `ANTHROPIC_API_KEY` | Optional | When using an API key instead of OIDC (no workflow rewrite needed) |

<details>
<summary>💻 Example commands to register and verify everything at once with the <code>gh</code> CLI (click to expand)</summary>

Be sure to replace every `<...>` with the actual value before running. After running, you can use `gh variable list` to check that no placeholder strings remain.

```bash
TARGET_REPO="<product-org>/<product-repo>"

gh variable set GH_APP_ID                    --repo "$TARGET_REPO" --body "<App ID(number)>"
gh variable set ANTHROPIC_FEDERATION_RULE_ID --repo "$TARGET_REPO" --body "<fdrl_...>"
gh variable set ANTHROPIC_ORGANIZATION_ID    --repo "$TARGET_REPO" --body "<Organization UUID>"
gh variable set ANTHROPIC_SERVICE_ACCOUNT_ID --repo "$TARGET_REPO" --body "<svac_...>"
gh variable set ANTHROPIC_WORKSPACE_ID       --repo "$TARGET_REPO" --body "<wrkspc_...>"

gh secret set GH_APP_PRIVATE_KEY --repo "$TARGET_REPO" < /path/to/your-app.private-key.pem

# Verify the registered values
gh variable list --repo "$TARGET_REPO"
gh secret list   --repo "$TARGET_REPO"
```

</details>

### Step 7. Merge and verify operation

The workflows start working **only after they are merged into the default branch**. After merging the files from Steps 1 and 2 into the default branch through a PR, verify operation in the following order.

| # | What to do | What to check |
| :---: | :--- | :--- |
| 1 | Create an Issue for a small task (for example "Add boundary value tests for function XX") **with the body left empty**, and then add the **`AI` label** | It enters the Kanban `Backlog`, the spec is appended to the body, and `status:backlog` and the Impact / Severity labels are added |
| 2 | Review the spec and add `status:ready` (`AI` stays attached) | It proceeds `Ready` → `InProgress` → `InReview`, and the PR is created, reviewers are assigned, the acceptance criteria are checked, the PR link is reflected, and the diff check passes (`auto-release:eligible`) |
| 3 | (Optional) Ask for a small fix with Request changes on the PR | It goes back to `InProgress` once, the fix is pushed, and a re-review request arrives |
| 4 | Approve the PR | The Bot squash merges it and moves to `Release`, and once the smoke test passes, the Issue is closed as completed and the next Issue is filed |
| 5 | (Optional) Try a parent Issue with `status:taskgroup` (`status:projectgroup` in the parent Repo) + `AI` | Multiple child Issues at a granularity that fits the guardrails are created, and after all child Issues reach `Release`, the parent Issue becomes `Done` via the integration PR and is closed as completed |

<details>
<summary>💡 Note: When using a personal account without an Organization</summary>

GitHub App permissions cannot be granted on a personal account's Kanban board (`users/<username>/projects/<N>`), so prepare a **dedicated automation GitHub account** and operate with a PAT.

1. Create a dedicated automation GitHub account and invite it to the target repository's **Collaborators** and to the Kanban board's **Manage access (Write)**.
2. With that account, issue a **Fine-grained PAT (limited to the target repositories with least privilege)**. Under Repository access, choose `Only select repositories` and select only the target repository; narrow permissions to Contents / Issues / Pull requests (Read and write) plus Projects (Read and write) when using the Kanban board (the exact same least-privilege scope as the GitHub App).
   - **Do not use PATs with cross-repository access, such as Classic PATs or PATs covering all repositories** (a leak could otherwise allow unrelated repositories to be manipulated).
3. Register it in the Secret **`PROJECT_PAT`** instead of `GH_APP_ID` / `GH_APP_PRIVATE_KEY` (no workflow rewrite needed).

</details>

---

## 8. Configuration Reference

This is the list of settings in `.github/toheros.config.json`. Every key is optional, and when omitted the default value stated in the comment is used (for the log output level, which is specified via GitHub Actions Variables, see [Log output (`LOG_LEVEL`)](#log-output-log_level)).

> [!NOTE]
> The default path of the configuration file is `.github/toheros.config.json` (a single path). There is no fallback to the old names (`.github/ai-loop.config.json` / `.github/toheros.json`). (If only an old file remains and `.github/toheros.config.json` does not exist: local execution stages run without any warning on the engine default `{}`, and the custom `guardrails` / `commands` and so on in the old file are not applied; PR stages write a warning log about the failure to fetch it from the base branch and run on the default `{}`; and the registration check for parent repository linkage treats it as "cannot read the configuration", outputs a warning log and Job Summary, and skips filing.) It is standard JSON, so comments (`// ...`) cannot be written in it. For a template you can use as is, see [`templates/caller-repo/child/.github/toheros.config.json`](./templates/caller-repo/child/.github/toheros.config.json) for child / standalone repositories or [`templates/caller-repo/parent/.github/toheros.config.json`](./templates/caller-repo/parent/.github/toheros.config.json) for the parent repository.

```jsonc
{
  // string (default: "AI") — the label name attached to Issues you hand to the AI
  "aiLabel": "AI",

  // string (default: "ja") — unified key. With one key it decides both the language of Claude's natural-language output ({{OUTPUT_LANGUAGE}}) and the display locale of the engine's fixed phrases and built-in templates
  // Accepts 9 locales (ja / en / zh-CN / zh-TW / es / fr / de / ko / pt) and aliases; {{OUTPUT_LANGUAGE}} receives the natural language name (for example "ja" → "Japanese")
  // A free-form language name (for example "Italian") is passed through to {{OUTPUT_LANGUAGE}} as is, and the display locale becomes en
  "language": "ja",

  // string (default: "") — key prefix when used together with an external ticket system (such as Jira) (for example "PROJ"). A trailing "-" and surrounding whitespace are removed, and anything other than alphanumerics / _ starting with a letter is treated as ""
  // With an empty string, PR bodies use `- Refs #123 <title>` / `- Closes #123 <title>`. When specified, it outputs / extracts `- Refs PROJ-123 <title>` / `- Closes PROJ-123 <title>`, and the fallback extraction from commit messages also targets only PROJ-123 (a trailing `(#45)` from a Squash Merge is not extracted by mistake)
  // "issueKeyPrefix": "PROJ",

  // string (default: "github") — Backend for ticket (Issue), board and label operations: "github" | "jira". Missing, empty or invalid values fall back to "github"
  // "jira" has no concrete implementation yet, so the Composition Root (src/di.config.ts) fails explicitly with an AppError and never falls back to GitHub
  // Pull Requests, Check Runs, RunContext and PR label operations always stay on the GitHub code repository regardless of the provider
  // "tracker": { "provider": "github" },

  // object (optional) — OIDC settings (normally passed through GitHub Actions Variables) and optional per-role overrides of the Claude model and reasoning effort
  // A role key that is unspecified or an empty string in models falls back to the engine default (specWriter / projectDecomposer / implementer / prReviser / conflictResolver = "sonnet", reviewJudge / specDecider / implementDecider / reviseDecider / acceptanceChecker / revisionSummarizer / issueDiscoverer = "haiku"), and an unspecified key in efforts becomes "" (no --effort is passed) (the starter config specifies "sonnet" only for acceptanceChecker, to improve the accuracy of acceptance-criteria verification)
  "anthropic": {
    // "oidc": {
    //   "federationRuleId": "",
    //   "organizationId": "",
    //   "serviceAccountId": "",
    //   "workspaceId": "",
    //   "audience": "https://api.anthropic.com"
    // },
    "models": {
      // "specWriter": "sonnet",
      // "projectDecomposer": "sonnet",
      // "implementer": "sonnet",
      // "prReviser": "sonnet",
      // "conflictResolver": "sonnet",
      // "reviewJudge": "haiku",
      // "specDecider": "haiku",
      // "implementDecider": "haiku",
      // "reviseDecider": "haiku",
      "acceptanceChecker": "sonnet" // string (engine default: "haiku" / starter config: "sonnet") — the model that verifies acceptance criteria
      // "revisionSummarizer": "haiku",
      // "issueDiscoverer": "haiku"
    }
    // "efforts": {
    //   "implementer": "",
    //   "specDecider": "",
    //   "implementDecider": "",
    //   "reviseDecider": ""
    // },
    // // number | object (default: null = no limit) — the billing cap per Claude CLI run (--max-budget-usd, USD). A number applies to all roles, an object is per role. 0 or less and invalid values mean no limit
    // "maxBudgetUsd": { "implementer": 5, "reviewJudge": 1, "specDecider": 0.5, "implementDecider": 0.5, "reviseDecider": 0.5 }
  },

  "board": {
    // string (default: "") — the name of the Org (or user) that owns the Kanban board. An empty string means the repository owner
    "owner": "<product-org>",
    // number | null (default: null) — the Kanban board number (.../projects/<N> in the URL). With null, the linked Kanban board is auto-detected
    "projectNumber": 1,
    // object — Kanban field names (match the names created by setup-board.sh)
    "fields": {
      "status": "Status",
      "impact": "Impact",
      "severity": "Severity"
    },
    // object — Kanban status option names (match the names created by setup-board.sh)
    "statuses": {
      "projectgroup": "ProjectGroup",
      "taskgroup": "TaskGroup",
      "sync": "Sync",
      "backlog": "Backlog",
      "ready": "Ready",
      "inprogress": "InProgress",
      "inreview": "InReview",
      "release": "Release",
      "wait": "Wait",
      "done": "Done"
    }
  },

  // string (optional setting for Node.js projects; starter default: "" / engine backward-compatibility default when omitted: "pnpm@10.11.0")
  // Examples: "" (disables Corepack for non-Node.js projects), "pnpm@10.11.0", "yarn@4.5.0", "npm" (legacy key nodeVersion is deprecated and unnecessary)
  // Corepack is used only for "pnpm" / "yarn"; skipped for "npm" or an empty string "" (non-Node repositories such as Python / Go / Rust / Java)
  "packageManager": "",

  // object (each key is a string) — run from top to bottom during implementation and checks. An empty string "" skips that step (the starter template sets "" for all except smokeTest)
  "commands": {
    "setup": "",     // default: "" (runtime / toolchain setup run before Corepack / install)
    "install": "",   // starter default: "" (engine backward-compatibility default when omitted: "pnpm install --frozen-lockfile")
    "lint": "",      // starter default: "" (engine backward-compatibility default when omitted: "pnpm lint")
    "typecheck": "", // starter default: "" (engine backward-compatibility default when omitted: "pnpm typecheck")
    "build": "",     // starter default: "" (engine backward-compatibility default when omitted: "pnpm build")
    "test": "",      // starter default: "" (engine backward-compatibility default when omitted: "pnpm test")
    "smokeTest": "bash .github/scripts/smoke-test.sh --role child" // default: "" (run after release; the parent starter defaults to --role parent; skipped when an empty string)
  },

  "guardrails": {
    // Check 1 (the risk table check before implementation starts)
    "gate1": {
      "enabled": true,            // boolean (default: true) — whether to use Check 1
      "riskMatrix": {             // object (default: Low×Low / Low×Medium / Medium×Low) — risk table for Check 1
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": true, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "requireRiskLabels": true,  // boolean (default: true) — whether to move Issues without Impact / Severity labels to Wait
      "maxChangedFiles": 25,      // number | null (default: the gate2 value) — the estimated file count limit for spec writing and Project splitting (null / 0 means unlimited; always clamped to gate2 or below)
      "maxChangedLines": 500      // number | null (default: the gate2 value) — the estimated line count limit for spec writing and Project splitting (null / 0 means unlimited; always clamped to gate2 or below)
    },
    // Check 2 (the actual-diff check after the PR is created)
    "gate2": {
      "enabled": true,            // boolean (default: true) — whether to use Check 2
      "riskMatrix": {             // object (default: Low×Low / Low×Medium / Medium×Low) — risk table for Check 2 (re-evaluated Impact × Severity)
        "Low": { "Low": true, "Medium": true, "High": false },
        "Medium": { "Low": true, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "checkRiskMatrix": true,    // boolean (default: true) — whether to also judge the risk table with the Impact × Severity the AI re-evaluated from the diff
      "checkSpecAlignment": true, // boolean (default: true) — whether to check for deviation from the Issue's spec
      "maxChangedFiles": 40,      // number | null (default: 12) — the limit on changed files in the actual diff (null / 0 means unlimited; numeric strings allowed)
      "maxChangedLines": 800      // number | null (default: 400) — the limit on changed lines (added + deleted) in the actual diff (null / 0 means unlimited)
    },
    // Check 3 (auto-merge; disabled by default)
    "gate3": {
      "enabled": false,           // boolean (default: false / starter config: false) — whether to use auto-merge (opt-in)
      "riskMatrix": {             // Impact × Severity allowed for auto-merge (default: Low × Low only)
        "Low": { "Low": true, "Medium": false, "High": false },
        "Medium": { "Low": false, "Medium": false, "High": false },
        "High": { "Low": false, "Medium": false, "High": false }
      },
      "maxChangedFiles": 25,      // number | null (default: 12) — changed file count limit for auto-merge (null / 0 means unlimited)
      "maxChangedLines": 500,     // number | null (default: 400) — changed line count limit for auto-merge (null / 0 means unlimited)
      "excludeProjectChildPr": true // boolean (engine default: false / starter config: true) — whether to exclude Project child PRs (whose base is the parent integration branch) from auto-merge and route them to human review
    },
    // number (default: 3) — the limit on automatic fixes triggered by Request changes (an integer of 1 or more; going over it moves to Wait)
    "maxReviewIterations": 3,
    // boolean (default: true) — whether to automatically rebase and resolve conflicts on Approve if there are any (false, or unresolvable, goes to Wait)
    "autoRebaseOnConflict": true,
    // string[] (engine default: [".github/**", "CLAUDE.md", ".claude/**", "prompts/**", "**/Dockerfile", "package.json", "pnpm-lock.yaml", "package-lock.json"])
    // Root-relative path patterns the AI must not change (if even one is changed, it goes to Wait; add your language's manifest and lockfiles)
    "protectedGlobs": [
      ".github/**",
      "CLAUDE.md",
      ".claude/**",
      "prompts/**",
      "**/Dockerfile",
      "migrations/**",
      "src/auth/**"
    ],
    // string[] (default: []) — test directories (prefix or glob; e.g. ["tests", "src/**/__tests__"]) excluded from the change-size checks (maxChangedFiles / maxChangedLines) of gate1 to gate3 and the pre-patch-application verification. protectedGlobs (protected-path check) and forbidTestDeletion (test-deletion check) are not excluded
    "testDirs": [],
    // { globs: string[], impact?: "Low"|"Medium"|"High", severity?: "Low"|"Medium"|"High" }[] (engine default: [] / starter config: src/payment/** and infra/** set to High × Medium) — when a changed path matches globs, imposes a minimum (floor) Impact / Severity on the PR. An omitted axis is Low (no floor). Entries with empty globs are ignored. Values are parsed ignoring case and surrounding whitespace, and unrecognized values (typos or non-strings) fail safe to High with a warning log.
    // Whereas protectedGlobs stops changes to matching paths themselves and moves them to Wait, riskFloors is a setting for rating the risk (Impact / Severity) higher without stopping the change, so specify paths that do not overlap with protectedGlobs.
    // If multiple entries match, the maximum of each axis is used. Not applied to Gate 1; Gate 2 evaluates the risk matrix with max(AI judgment, existing floor, path floor) and Gate 3 with max(label, path floor).
    // Matching is not affected by testDirs (files under testDirs are also matched). If Gate 3 cannot obtain the changed paths, it fails safe with risk_not_allowed (no auto-merge). The default empty array leaves behavior unchanged
    "riskFloors": [
      { "globs": ["src/payment/**", "infra/**"], "impact": "High", "severity": "Medium" }
    ],
    // boolean (default: true) — whether to forbid deleting existing tests (deleting test files, a decrease in the number of it() / test())
    "forbidTestDeletion": true,
    // object — controls layer 3 (decision model) of Chapter 4
    "decision": {
      "enabled": true             // boolean (default: true) — whether to use the Decide stage (the decision model for spec / implement / revise). If false, the model is bypassed (bypassed: true) and the flow proceeds using only the deterministic risk-table check
    }
  },

  // string[] (default: []) — GitHub usernames to assign as reviewers when a PR is created
  "reviewers": ["<your-github-username>"],

  "loop": {
    "enabled": true,              // boolean (default: true) — whether to look for the next improvement idea and file an Issue after release
    "maxOpenAiBacklogIssues": 2,  // number (default: 2) — the cap on the number of untouched Issues filed by the AI (prevents creating too many)
    "discoverOnPush": true,       // boolean (default: true) — whether to explore on every normal deploy (push) (when false, explores only on discover_only runs)
    "focusAreas": ["src"],        // string[] (default: []) — directories to explore with priority for improvement ideas (if empty, everything except protected paths)
    "discoveredFromChildren": {   // object (optional, set in the parent repository) — settings for accepting autonomous filing from child repositories
      "aiLabel": true,            // boolean (default: true) — whether to add the child's aiLabel to Issues filed by a child (if false, only ai-discovered is added; a non-boolean value is a configuration error)
      "maxOpenPerChild": 2,       // number (optional, no limit if unset / 0 means no filing) — the cap, per child, on the number of filed Issues open in the parent
      "maxOpenTotal": 6           // number (optional, no limit if unset / 0 means no filing) — the cap on the total number of Issues filed by all children and open in the parent
    }
  },

  "branches": {
    "projectBase": "ai/project-{{ISSUE_NUMBER}}", // string (default: "ai/project-{{ISSUE_NUMBER}}") — the integration branch name of a parent Issue
    "issue": "ai/issue-{{ISSUE_NUMBER}}",         // string (default: "ai/issue-{{ISSUE_NUMBER}}") — the working branch name of a standalone Issue
    "childIssue": "ai/issue-{{ISSUE_NUMBER}}",    // string (default: same as branches.issue) — the working branch name of a child Issue
    "tag": "feature/tag-{{VERSION}}"              // string (default: "feature/tag-{{VERSION}}") — SemVer release-candidate (tag) branch name
  },

  "pullRequest": {
    "issue": {
      // string (default: "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})") — the title of an Issue implementation PR
      "titleTemplate": "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})",
      // string (default: "") — a custom template for the body of an Issue implementation PR (a root-relative path; "" uses the built-in template)
      "bodyTemplatePath": ""
    },
    "projectIntegration": {
      // string (default: "TaskGroup #{{ISSUE_NUMBER}}: 統合ブランチ {{HEAD_BRANCH}} を {{BASE_BRANCH}} へマージ", or "ProjectGroup #..." in the parent repository) — the title of the integration PR (the default is a Japanese string: "TaskGroup #N: merge integration branch X into Y")
      "titleTemplate": "TaskGroup #{{ISSUE_NUMBER}}: 統合ブランチ {{HEAD_BRANCH}} を {{BASE_BRANCH}} へマージ",
      // string (default: "") — a custom template for the body of the integration PR (a root-relative path; "" uses the built-in template)
      "bodyTemplatePath": ""
    }
  }
}
```

### Parent/child repository hierarchy (`repositories`, optional)

An optional setting for handling parent/child Issues that span multiple repositories (Cross-Repo). **When omitted (or when it has no valid entries), behavior stays the same as the existing single-repository operation.**

```jsonc
{
  "repositories": {
    // Optional: "parent" | "child" (when omitted, "parent" if there is at least one child, otherwise "child")
    // Even when only the child repository is operated first with the plan to add a parent later, the default is "child" (TaskGroup / Task)
    "role": "parent",
    // Child repositories (the side that holds Sub-issues of this repository's Issues)
    "children": [
      {
        "slug": "my-org/child-repo",          // required: `owner/repo` format
        "role": "backend",                     // optional: role
        "description": "Backend API"           // optional: description
      }
    ],
    // Parent repositories (the side that holds this repository's Issues as children)
    "parents": [
      { "slug": "my-org/parent-repo" }
    ]
  }
}
```

- `children` / `parents` are arrays, and both accept **multiple entries (many-to-many)**.
- Each entry has `slug` (required, `owner/repo` format) and `role` / `description` (optional).
- Entries with an invalid `slug`, duplicate `slug`s (case-insensitive), or a `slug` pointing at the repository itself are ignored.

#### Where improvement Issues are filed (with parent-repository linkage)

In a repository that has `repositories.parents` set, the autonomous filing by `release-deploy.yml` (including `discover_only`) targets the **parent repository** instead. If multiple parents are specified, only the **first parent** is used. If it is unset or an empty array, Issues are filed in the repository itself as before. There is no additional AI run or workflow to decide where to file.

| Item | Behavior with parent-repository linkage |
| :--- | :--- |
| **Acceptance condition (registration check)** | Before filing, the configuration is read from `.github/toheros.config.json` on the parent's default branch (a single path; there is no fallback to old file names, and a custom `config-path` specified on the child side is not applied to the parent), and it is confirmed that this repository (`owner/repo`, case-insensitive exact match) is registered as a `slug` in the parent's `repositories.children`. If it is not registered, or if the parent's configuration cannot be read (no file, broken JSON, configuration error, or API error), no Issue is filed in either the parent or the child; only the repository name and the type of reason (not registered / configuration cannot be read) are written to a warning log and the Job Summary, and the run is treated as successful. |
| **Body and labels** | The body contains the origin line (`Discovered-From: <child owner>/<child repo>`). If the parent's `loop.discoveredFromChildren.aiLabel` (boolean, default `true`; a non-boolean value is a configuration error) is `true` or unspecified, the child's `aiLabel` and the `ai-discovered` label are added; if it is `false`, only `ai-discovered` is added (a human can review the Issue and then add the `AI` label to send it to spec drafting). |
| **Duplicate check** | No Issue is filed if its title is the same as that of any open Issue in the parent (leading, trailing, and consecutive whitespace and letter case are ignored). The existing titles passed to the exploration prompt are at most the 25 newest open Issues of the parent. |
| **Cap check** | Using the configuration read from the parent's default branch, ① the child's `loop.maxOpenAiBacklogIssues` (the number of open `ai-discovered` Issues in the parent filed by that child), ② the parent's `loop.discoveredFromChildren.maxOpenPerChild` (same count), and ③ the parent's `loop.discoveredFromChildren.maxOpenTotal` (the total across all pages of open `ai-discovered` Issues in the parent that have `Discovered-From`, counted once per Issue) are each compared with the corresponding count, and no Issue is filed if any one of the caps has been reached (Issues that do not get the `AI` label because of `aiLabel: false` are also included in the count, and status does not matter. A cap not set by the parent means no limit, `0` means no filing, and invalid values such as negative numbers or non-integers are treated as unset). When filing is skipped because a cap was reached, the name, cap value, and current count of every cap reached are written to a warning log and the Job Summary (when multiple children file at the same time, `maxOpenTotal` may be temporarily exceeded due to a race). |
| **Permission errors** | If reading from or filing in the parent fails with a permission error (401 / 403 / 404), no Issue is filed in the child repository either; the reason is written to a warning log and the Job Summary, and the run is treated as successful. Other errors, such as rate limits, result in failure. |

**Required permissions**: The child-repository App must have **`Contents: Read`** (to read the configuration file on the parent's default branch) and **`Issues: Read and write`**, and must also be installed on the parent repository.

**Notes**:

- Use an engine version that includes this feature in the parent repository as well (in older versions, a body containing only the origin line is not treated as empty, so spec drafting does not start).
- Whether spec drafting and the like start on the parent side depends on the parent's settings. If `aiLabel` differs between the child and the parent, the parent's workflows are not triggered by the `aiLabel` added by the child.
- The titles of AI-proposed Issues (which may include content from the child repository) are exposed in the parent repository. Take care if the parent is visible to a wider audience than the child.
- If the App is not installed on a parent in the same Organization, the stage fails at the pre-check during token minting (`Verify GitHub App Installation Repositories Scope`). A parent in a different Organization is not included in the token's scope, so it is handled as a permission error as described above.

**Authentication and least-privilege setup procedure (Cross-Repo)**: In Cross-Repo setups, each of the parent and child repositories uses **its own GitHub App, keeping permissions separated** (extending the least-privilege policy in [Step 4](#step-4-prepare-the-github-app-bot)).

| Target | GitHub App permissions | Installation scope (`Only select repositories`) | Behavior and token scope |
| :--- | :--- | :--- | :--- |
| **Parent-repository App** | Standard Step 4 permissions (`Contents` / `Issues` / `Pull requests`: Read & write, plus `Projects`: Read & write when using Kanban; the parent-repository App itself does not need the `Actions` permission — `actions: write` on the parent repository is handled by the child-repository App below) | **Parent repository + all child repositories in `repositories.children`** | `prepare-trusted-stage` automatically expands the token scope to same-Org `repositories.children`, enabling `decompose-project` to create Issues and attach the `AI` label in child repositories (which automatically chain-triggers the child repository's `issue-write-spec.yml`), run `linkSubIssue`, and read cross-repo `getHierarchy` in `advance-parent` |
| **Child-repository App** | Standard Step 4 permissions **+ `Actions: Read and write`** | **That child repository + all parent repositories in `repositories.parents`** | During stages, `prepare-trusted-stage` includes `repositories.parents` so `getHierarchy` can resolve the parent Issue. When a child Issue reaches `Release` / `Done`, `run-stage` mints a separate short-lived token scoped **only to the parent repository with `permission-actions: write` alone** (no `contents: write` on the parent repository) and triggers the parent repository's `board-sync.yml` via `workflow_dispatch` |

1. Create dedicated GitHub Apps for the parent repository and each child repository, and **install them on all parent and child repositories as shown in the installation scope above** (the parent App on the parent + all children, the child App on the child + all parents). Register `GH_APP_ID` and `GH_APP_PRIVATE_KEY` in each repository's Variables / Secrets.
2. Configure `repositories.children` in the parent repository's `.github/toheros.config.json` and `repositories.parents` in each child repository's `.github/toheros.config.json` (if a configured related repository has not been added to the App's installation access (Repository access), the workflow does not fall back to a single repository; instead, the post-token-minting pre-check (`Verify GitHub App Installation Repositories Scope`) fails with an error and writes the missing repositories and remediation steps to the Job Summary. To fix it, either add the missing repositories to the App's **Repository access** (Only select repositories), or remove the out-of-scope repositories from `repositories.children` / `repositories.parents`). The scope is determined from `toheros.config.json` on the default branch, so changes made in a PR are not reflected. If the configuration cannot be fetched or the JSON is invalid, the scope is the calling repository alone. When `repositories` is given explicitly as an input, the configuration is not consulted, as before.
3. Ensure `.github/workflows/board-sync.yml` in the parent and child repositories is updated to the latest starter (with `on.workflow_dispatch`). To manually re-run parent Project progression at any time, open **Actions > `Kanban Label Sync (Label / Close -> Board)` > Run workflow** on the parent repository and pass `parent_issue_number` (idempotent).

**Why the parent repository needs `actions: write`**: When a child Issue reaches `Release` / `Done`, the child-side workflow notifies the parent of completion by running `workflow_dispatch` on the parent repository's `board-sync.yml`. The token used for this dispatch is a short-lived token minted from the child-repository App for **the parent repository alone with `actions: write` only**; `contents: write` is not granted. For this reason, the child-repository App must be granted `Actions: Read and write` and installed on the parent repository.

**PAT (`PROJECT_PAT` / `dispatch-fallback-pat`) is a deprecated fallback**: Only when an App token cannot be minted, the secret `PROJECT_PAT` is used as a fallback via `run-stage`'s `dispatch-fallback-pat`. PATs tend to carry broad permissions, so **using a GitHub App is recommended and PATs are deprecated**. If you must use one, make it a Fine-grained PAT limited to the target repositories with minimal permissions.

**Configuration example (the parent repository's `.github/toheros.config.json`)**:

```jsonc
{
  "loop": {
    "discoveredFromChildren": {
      "aiLabel": true,
      "maxOpenPerChild": 2,
      "maxOpenTotal": 6
    }
  },
  "repositories": {
    "children": [
      { "slug": "my-org/child-repo", "role": "backend", "description": "バックエンド API" }
    ]
  }
}
```

**Configuration example (the child repository's `.github/toheros.config.json`)**:

```jsonc
{
  "repositories": {
    "parents": [
      { "slug": "my-org/parent-repo" }
    ]
  }
}
```

### Log output (`LOG_LEVEL`)

Engine logs are written to standard output in JSON Lines format, one JSON object per line. The environment variable `LOG_LEVEL` (`FATAL` / `ERROR` / `WARN` / `INFO` / `DEBUG` / `TRACE`, case-insensitive) specifies the minimum level to output. When it is unset or invalid, it defaults to `INFO`. Only the Composition Root (`src/di.config.ts`) reads `LOG_LEVEL` and passes the parsed level to the Logger. On GitHub Actions, setting `LOG_LEVEL` as a Repository / Organization Variable in the target repository (or this repository) applies it to all `reusable-*.yml` stages without editing the caller workflows. Note that Claude billing telemetry (`[claude-usage]` lines) is extracted mechanically from the job logs by `cost-dashboard.sh`, so it is output as-is regardless of `LOG_LEVEL`.

### Runtime setup (`commands.setup`)

In the Think job (`ubuntu-latest`), the engine pre-installs only Node.js for running the engine itself and the Claude Code CLI. Prepare your product's runtime (Node.js / Python / Go / Rust / Java / Ruby, etc.) via `packageManager` and `commands.*` regardless of language. When not using Corepack, set `packageManager: ""` and use `commands.setup` to install your target runtime or toolchain (we also recommend adding your language's manifest and lockfiles to `guardrails.protectedGlobs`).

```jsonc
// Example 1: Python (using uv)
{
  "packageManager": "",
  "commands": {
    "setup": "curl -LsSf https://astral.sh/uv/0.6.14/install.sh | sh",
    "install": "uv sync --frozen",
    "lint": "uv run ruff check .",
    "typecheck": "uv run mypy src",
    "build": "",
    "test": "uv run pytest"
  }
}

// Example 2: Go (using pre-installed go on ubuntu-latest + tool installation)
{
  "packageManager": "",
  "commands": {
    "setup": "go install github.com/golangci/golangci-lint/cmd/golangci-lint@v1.64.8",
    "install": "go mod download",
    "lint": "$(go env GOPATH)/bin/golangci-lint run",
    "typecheck": "",
    "build": "go build ./...",
    "test": "go test ./..."
  }
}

// Example 3: Rust (using cargo / rustup)
{
  "packageManager": "",
  "commands": {
    "setup": "rustup component add clippy rustfmt",
    "install": "cargo fetch --locked",
    "lint": "cargo fmt --check && cargo clippy --all-targets -- -D warnings",
    "typecheck": "",
    "build": "cargo build --locked",
    "test": "cargo test --locked"
  }
}

// Example 4: Node.js (using pnpm / Corepack; also add "package.json" and "pnpm-lock.yaml" to protectedGlobs)
{
  "packageManager": "pnpm@10.11.0",
  "commands": {
    "setup": "",
    "install": "pnpm install --frozen-lockfile",
    "lint": "pnpm lint",
    "typecheck": "pnpm typecheck",
    "build": "pnpm build",
    "test": "pnpm test"
  }
}
```

- **Subprocess isolation and `PATH`**: `commands.setup`, `commands.install`, and each quality gate run in separate `bash -c` subprocesses, so `export PATH=...` inside `commands.setup` does not persist to later commands. Install binaries into directories already on `PATH` on `ubuntu-latest` (such as `~/.local/bin`, `~/.cargo/bin`, or `/usr/local/bin`), or invoke the binary by explicit path as in Example 2.
- **Trust boundary and security policy**: `commands.setup` and `commands.install` run under the Think job's isolation model (no write token and no GitHub secrets), with `sanitizeEnvForRepoCode` (stripping tokens and API keys) and automatic restoration of `.git/config` and `.git/hooks`. When downloading runtimes or installers from external sources, pin versions, verify checksums, or use official distribution packages according to your repository's security requirements.

### Branch naming and PR templates

#### Version management and release procedure (SemVer, 4-level branches)

- **Three SemVer levels**: Each label expresses an Issue's version impact (created by `setup-labels.sh`; for example, current `1.0.0` → `patch`: `1.0.1` / `minor`: `1.1.0` / `major`: `2.0.0`). `spec-writer`, `project-decomposer`, and `review-judge` strictly refer to the table below when judging, and treat ambiguous, omitted, or invalid values as the default `minor` (`version:minor`).

| Level | Label | Version update | Definition / criteria |
| --- | --- | --- | --- |
| Patch<br>(`patch`) | `version:patch` | `x.y.(z+1)` | Backward-compatible non-breaking change<br>• Bug fixes<br>• Internal refactoring<br>• Documentation-, test-, or wording-only changes |
| Minor<br>(`minor`)<br>*default* | `version:minor` | `x.(y+1).0` | Backward-compatible feature addition / service-internal incompatible change<br>• Adding new features, or backward-compatible additions to public specifications (configuration keys or outputs)<br>• Internal structural changes or internal interface / DTO signature changes that do not affect external consumers |
| Major<br>(`major`) | `version:major` | `(x+1).0.0` | Service-external breaking change (breaks backward compatibility)<br>• Removing or incompatibly changing public APIs (such as endpoints) or external contracts<br>• Removing or changing the meaning of user-facing configuration keys or output formats |
- **4-level branches**: `develop` ← `feature/tag-<x.y.z>` (`branches.tag`, a pattern containing `{{VERSION}}`, default `feature/tag-{{VERSION}}`) ← integration branch (`branches.projectBase`, default `ai/project-<parent>`) ← child Issue working branch (`branches.childIssue`, default `ai/issue-<child>`). Note that `feature/base-issue-<parent>` / `feature/issue-<child>` are not the defaults, but an example of custom branch names shown below.
- **Calculating, reusing, and bumping the tag branch**: The next version is calculated by applying the largest level among the target Issues to the latest release tag. If a tag branch for the same version exists it is reused, and when an Issue with a larger level is added it is bumped to a new version.
- **No direct merges into `develop`**: Integration branches and standalone Issue branches are brought into `develop` only via the tag branch (in this repository itself, `.github/workflows/check-develop-base.yml` mechanically checks the head branch of PRs targeting `develop` against `^feature/tag-[0-9]+\.[0-9]+\.[0-9]+$` and blocks any merge from a branch other than `feature/tag-x.y.z`. It also runs when the base branch is changed (`edited`): if the base is changed to anything other than `develop`, the PR is excluded from the check and reports `SUCCESS`, overwriting any previously recorded failure status; if the base is changed to `develop`, the head is checked as before).
- **Humans decide on the release PR**: A human reviews and merges the release PR from the tag branch into `develop`.
- **`develop` branch protection in this repository (two-Ruleset setup)**: In this repository (`mamepon-developers/toheros`), two Rulesets with separated roles are layered on `refs/heads/develop` (`enforcement: active`), alongside the existing tag protection `protect-engine-tags`.
  - **`protect-develop-branch` (no Bypass: `bypass_actors: []`)**: Allows no Bypass at all, including bots, and enforces: branch deletion prohibited (`deletion`), force push prohibited (`non_fast_forward`), direct push prohibited (PR required: `pull_request` / `required_approving_review_count: 0`), **Merge commit only** (`allowed_merge_methods: ["merge"]`, so that the release-tag commit `C1` described below is kept as ancestor history of `develop` without rewriting its SHA), and 4 required status checks (all specified with GitHub Actions `integration_id: 15368`: `Require feature/tag-x.y.z head branch` / `lint` / `typecheck` / `test`).
  - **`require-develop-review` (only the Repository Admin role `actor_id: 5` has `bypass_mode: "pull_request"`)**: Enforces 1 required PR approval (`required_approving_review_count: 1`, `require_last_push_approval: false`, `allowed_merge_methods: ["merge"]`). A release PR automatically created by `toheros[bot]` is approved and merged by a maintainer as usual; only when the maintainer is the PR author and cannot self-approve do they PR-Bypass just the approval requirement and merge (since `protect-develop-branch` has no Bypass, even an Admin cannot push directly or merge without passing the required checks).
- **Release procedure for this repository (completed within `feature/tag-X.Y.Z`)**: No separate post-release PR is created; tag creation and engine reference updates are completed within a single release PR (`feature/tag-X.Y.Z` → `develop`).
  1. **Identify `C1`**: On `feature/tag-X.Y.Z`, identify the commit (`C1`) where the included changes and the `README.en.md` translation commit are all in place and the 4 required checks (`Require feature/tag-x.y.z head branch` / `lint` / `typecheck` / `test`) are Green.
  2. **Create the `vX.Y.Z` tag**: Create the release tag `vX.Y.Z` on `C1` and push it.
  3. **Update the engine reference in `C2`**: On the same `feature/tag-X.Y.Z` branch, run `node scripts/build-caller-templates.mjs --pin-engine <40-char SHA of C1> vX.Y.Z`, add and push a commit (`C2`) that bulk-updates `uses:` to `@<40-char SHA of C1> # vX.Y.Z` in the 11 workflow source files under `templates/caller-repo/{shared,child,parent}/` and the 9 self-calling workflows in this repository's `.github/workflows/`, and confirm that the 4 required checks turn Green (because of `require_last_push_approval: false`, a maintainer can still Approve a PR created by `toheros[bot]` after `C2` is pushed).
  4. **Approve → Create a merge commit**: Approve the release PR (use PR Bypass only when the PR was created by the maintainer) and merge it into `develop` with **Create a merge commit**.
- **Release runbook**: For the steps from updating the CHANGELOG to creating a GitHub Release and retroactively creating releases for existing tags, see [`docs/release.md`](./docs/release.md).

#### Available placeholders

| Placeholder | Content | Where it can be used |
| :--- | :--- | :--- |
| `{{ISSUE_NUMBER}}` | The Issue number (for the integration branch and integration PR, the parent Issue's number) | `branches.{projectBase,issue,childIssue}` (**required, exactly once**), all PR titles and bodies |
| `{{VERSION}}` | The next SemVer version string (for example `2.6.0`) | `branches.tag` (**required, exactly once**), the release-candidate PR body |
| `{{ISSUE_TITLE}}` | The Issue title (for the integration PR, the parent Issue's title) | All PR titles and bodies |
| `{{ISSUE_REFERENCE}}` | Combined Issue reference string with keyword, number (`issueKeyPrefix`-aware), and title (implementation PR: `Refs #<number> <title>`, integration PR: `Closes #<parent Issue number> <title>`) | Implementation PR and integration PR bodies |
| `{{HEAD_BRANCH}}` | The PR's working branch name (for the integration PR, the integration branch name; for the release-candidate PR, the tag branch name) | PR titles, the integration PR and release-candidate PR bodies |
| `{{BASE_BRANCH}}` | The name of the branch the PR merges into | PR titles, the integration PR and release-candidate PR bodies |
| `{{PROJECT_OVERVIEW}}` | The parent Issue's overview (the `## 1. 概要・目的` / `## 概要` section, truncated to 1500 characters) | The integration PR body |
| `{{SUB_ISSUE_LIST}}` | The list of child Issues pulled into the integration branch (`- Refs #<number> <title>`, in number order) | The integration PR body |
| `{{BASE_BRANCH_NOTE}}` | A note (with the parent Issue number) for when a child Issue's PR targets the integration branch. Empty otherwise | The body of an Issue implementation PR |
| `{{VERSION_LABEL}}` | The version-impact label of a release-candidate PR (`version:major` / `version:minor` / `version:patch`) | The release-candidate PR body |
| `{{INCLUDED_PR_LIST}}` | The list of PRs included in the release-candidate branch | The release-candidate PR body |

- **Branch name validation rules**: `branches.projectBase` / `branches.issue` / `branches.childIssue` must contain `{{ISSUE_NUMBER}}` exactly once and must be a valid Git branch name after expansion (on a violation it falls back to the default, and `childIssue` reverts to the value of `branches.issue`). `branches.tag` must contain `{{VERSION}}` exactly once and must be a valid Git branch name after expansion (a violation results in a configuration error).
- **What can be customized in PR titles and bodies**: They can be set individually with `pullRequest.issue.titleTemplate` / `pullRequest.issue.bodyTemplatePath` and `pullRequest.projectIntegration.titleTemplate` / `pullRequest.projectIntegration.bodyTemplatePath`.

#### Example: use `feature/`-style branch names

The defaults are `ai/project-*` / `ai/issue-*`. Below is an **example** of changing them to `feature/`-style names (not the defaults).

```json
{
  "branches": {
    "projectBase": "feature/base-issue-{{ISSUE_NUMBER}}",
    "issue": "feature/issue-{{ISSUE_NUMBER}}"
  },
  "pullRequest": {
    "issue": {
      "titleTemplate": "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})",
      "bodyTemplatePath": ".github/toheros/pr-body.md"
    },
    "projectIntegration": {
      "titleTemplate": "TaskGroup #{{ISSUE_NUMBER}}: {{ISSUE_TITLE}}",
      "bodyTemplatePath": ".github/toheros/project-pr-body.md"
    }
  }
}
```

With this configuration, the integration branch of parent Issue #10 becomes `feature/base-issue-10`, and the working branch of child Issue #11 becomes `feature/issue-11` (when `childIssue` is omitted, it uses the same pattern as `issue`).

#### Branch operation and completion rollup in Cross-Repo setups (parent Issue in another repository)

In a Cross-Repo setup where the parent `ProjectGroup` Issue and child Issues live in different repositories, the behavior is as follows.

- **Re-decomposition condition on the child Repo**: Only when a child Repo Issue has `status:taskgroup` + `AI` and its parent is in another repository, it can be re-decomposed one level on the child Repo side (grandchild Issues are not decomposed any further).
- **Branch operation on the child Repo**: A `TaskGroup` on the child Repo uses `feature/base-issue-<child Repo's TaskGroup number>` as its integration branch and stacks its child Issue PRs onto it. A standalone Issue whose parent is in another repository becomes a normal PR against the child Repo's default branch, without an integration branch.
- **Status aggregation and completion rollup condition on the parent Repo**: The parent Issue's status is aggregated from the states of all its Sub-issues (including those in other repositories). If any is `Wait`, it becomes **`Wait`** (highest priority); if all Sub-issues have advanced to review or later (`InReview` / `Release` / `Done`) and some are incomplete, **`InReview`**; if any has started (`InProgress` or later), **`InProgress`**; if all are not started (`Backlog`, etc.) or there are 0, it is left unchanged. When all Sub-issues are `Release` or `Done`, the parent is considered complete: if the parent Repo has an integration branch, an integration PR is created (the parent does not become `Done` until the integration PR is merged, and an appropriate status is kept); if there is no integration branch, the parent is updated to **`Done`** when it is a `TaskGroup` / `ProjectGroup` with children in the same repository, or to **`Release`** when its children are only in other repositories or it is a `Task` (incomplete Sub-issues are listed as `owner/repo#N` progress links).
- **Out of scope**: The Cross-Repo rollup is not covered by the `CostDashboardLogic` aggregation.
- **Workflow trigger integration**: When a Sub-issue on a child Repo transitions to `Release` or `Done` (also `InProgress` / `InReview` / `Wait` for label sync via `kanban-sync`) (`approve-release` / `auto-merge-gate3` / `kanban-sync` / `deploy-and-loop`), a short-lived token scoped solely to the parent Repo with `permission-actions: write` dispatches `workflow_dispatch` (`parent_issue_number` / `parent_repository`) on the parent Repo's `board-sync.yml` (generated as `templates/caller-repo/shared/.github/workflows/board-sync.yml`), running the `advance-parent` stage (`STAGE_PARENT_ISSUE_NUMBER` / `STAGE_PARENT_REPOSITORY`) under the parent Issue lock (`toheros-<parentRepo>-issue-<parentNumber>`).

#### Placement of custom body templates and fallbacks

- **Relative path specification**: For `bodyTemplatePath`, specify a path relative to the root of the adopting repository (for example `.github/toheros/pr-body.md`) and place a Markdown file containing the placeholders there.
- **Safe fallback**: For absolute paths, paths containing `..`, symbolic links pointing outside the repository, and files that do not exist or fail to load, it does not stop with an error; it prints a warning and uses the built-in template (`templates/github/pull-request/body.md` / `project-body.md`).
- **Automatic completion of Issue references**: If the body does not contain a related Issue reference, it is added to the top automatically (`- Refs #<number> <title>` for implementation PRs, `- Closes #<parent Issue number> <title>` for integration PRs, or omitting `<title>` when unavailable), so Check 2 and closing the parent Issue work correctly even with a custom template.

#### Body structure and reviewers of the integration PR

- **Issue & Overview sections**: Outputs `- Closes #<parent Issue number> <title>` under `## Issue`, followed by an explanation of integration branch → base branch and the parent Issue's overview (`{{PROJECT_OVERVIEW}}`) under the overview section.
- **Changes section**: Lists, in number order, the child Issues pulled into the integration branch (`{{SUB_ISSUE_LIST}}`).
- **Review section and automatic assignment**: States clearly that it is excluded from the AI Review Gate and auto-merge and that a human Approves and merges it manually, and automatically assigns the users in `reviewers` as reviewers (PR creation continues even if the assignment fails).

#### Start conditions of `pr-review.yml`

- **Hybrid decision by label + branch name**: The starter `pr-review.yml` uses the condition `contains(github.event.pull_request.labels.*.name, 'AI') || startsWith(github.head_ref, 'ai/issue-')`, so even if you change `branches.*` it starts from the `AI` label attached to implementation PRs, while integration PRs that do not carry the `AI` label are excluded.
- **Notes when changing the label or using an old starter**: If you change `aiLabel`, also change the `'AI'` in the condition to the same name, and if you are using the old condition (only `startsWith(github.head_ref, 'ai/issue-')`), update it to the `if` condition above.

### Multilingual support (i18n: `language`)

Issue / PR body templates, the progress, hold, and audit comments posted by the engine, and the language of Claude's natural-language responses can all be controlled with the single unified key `language` in `.github/toheros.config.json` (the starter configuration has `"language": "ja"`).

| Canonical value | `{{OUTPUT_LANGUAGE}}` | Main aliases |
| :--- | :--- | :--- |
| `ja` | `Japanese` | `ja-JP`, `Japanese`, `日本語` |
| `en` | `English` | `en-US`, `en-GB`, `English` |
| `zh-CN` | `Simplified Chinese` | `zh`, `zh-Hans`, `Chinese`, `Simplified Chinese`, `简体中文`, `中文` |
| `zh-TW` | `Traditional Chinese` | `zh-Hant`, `zh-HK`, `zh-MO`, `Traditional Chinese`, `繁體中文` |
| `es` | `Spanish` | `es-ES`, `es-MX`, `Spanish`, `Español` |
| `fr` | `French` | `fr-FR`, `fr-CA`, `French`, `Français` |
| `de` | `German` | `de-DE`, `German`, `Deutsch` |
| `ko` | `Korean` | `ko-KR`, `Korean`, `한국어` |
| `pt` | `Portuguese` | `pt-BR`, `pt-PT`, `Portuguese`, `Português` |

- **Unified key `language` (default `"ja"`)**: Resolves the 9 locales above while ignoring differences in case, surrounding whitespace, and `_` / `-`, and decides both Claude's output language (`{{OUTPUT_LANGUAGE}}`) and the display locale (when omitted, `Japanese` / `ja`; the legacy compatibility key `locale` was removed in v5.0.0 and is ignored).
- **Free-form language names**: A language name not in the table above (for example `"language": "Italian"`) is passed through to `{{OUTPUT_LANGUAGE}}` as is, and the display locale (fixed phrases and built-in templates) falls back to `en`.
- **Claude's response language and the integration PR title**: `{{OUTPUT_LANGUAGE}}` is passed to all 9 prompts and natural-language responses come out in that language (JSON key names and code identifiers are unchanged). Also, when the display locale is anything other than `ja` and the integration PR title is not specified, the English default title is used.
- **Placement of locale-specific templates**: Built-in templates are placed in `templates/locales/<locale>/**` (the English versions are in `templates/locales/en/github/**` and `templates/github/en/**`). A manual spec template for adopters running in English is also provided at `templates/caller-repo/{parent,child}/.github/ISSUE_TEMPLATE/task-spec.en.md` (and `templates/locales/en/caller-repo/.github/ISSUE_TEMPLATE/task-spec.md`).
- **Resolution priority of body templates (fallback order: specified locale → en → ja)**: Templates are resolved in this order: ① the custom template at `pullRequest.*.bodyTemplatePath` (highest priority) → ② the built-in template of the specified locale (`templates/locales/<locale>/**` / `templates/github/<locale>/**`) → ③ the English (`en`) built-in template → ④ the default Japanese (`ja`) built-in template (`templates/github/**`).

---

## 9. Developing This Repository

This repository (`mamepon-developers/toheros`) itself also runs autonomously (dogfooding) with its own workflows and Kanban board. As an example of real-world operation settings, you can refer directly to [`.github/toheros.config.json`](./.github/toheros.config.json) and [`CLAUDE.md`](./CLAUDE.md).

```bash
pnpm install --frozen-lockfile                        # Install dependency packages
pnpm lint:check                                       # Lint and format check (biome check .)
pnpm typecheck                                        # Type check (tsc --noEmit)
pnpm test                                             # Unit tests (node --import tsx --test)
bash .github/scripts/smoke-test.sh                                  # Run all smoke tests
bash .github/scripts/setup-board.sh --role child --check-workflows  # Audit the Kanban built-in Workflows settings
bash .github/scripts/cost-dashboard.sh --role child --days 14       # Generate Claude cost dashboard for the past 14 days
pnpm build:cost-dashboard                                           # Regenerate .github/scripts/cost-dashboard.sh from TypeScript (Logic + CLI)
pnpm build:templates                                                # Update this repository's 12 shared .github/** files and generate the starter sets in dist/caller-repo/{parent,child}
node scripts/build-caller-templates.mjs --check                     # Non-destructively check byte equality between sources and the 12 committed outputs, and no unregistered duplicate files
```

### Generating and editing the starter and self-calling templates

[`templates/caller-repo/{shared,child,parent}/`](./templates/caller-repo) in this repository holds **no duplicate copies at all, only 20 static source files**. A total of **43 outputs** (the adopter starter sets, 13 for parent and 18 for child, plus the 12 files this repository itself uses in common: 9 calling workflows, `setup-board.sh`, `cost-dashboard.sh`, and `.github/ISSUE_TEMPLATE/config.yml`) are generated without headers from the single manifest definition in [`scripts/build-caller-templates.mjs`](./scripts/build-caller-templates.mjs) (`CALLER_TEMPLATE_MANIFEST`, 21 entries in total: the 20 files in `templates/caller-repo/` plus 1 entry bundled directly with esbuild from `scripts/cost-dashboard/main.ts`). Only the 12 files in this repository's `.github/**` that GitHub Actions needs in order to run are committed; the parent and child starter sets are output on demand to `dist/caller-repo/{parent,child}` or to `--role <parent|child> --out <dir>`.

- **Editing procedure (do not edit generated files directly)**:
  1. Do not directly edit this repository's generated outputs (12 files such as `.github/workflows/{issue-write-spec,...}.yml`); edit the corresponding source files in `templates/caller-repo/{shared,child,parent}/` instead (for `cost-dashboard.sh`, edit `scripts/cost-dashboard/` and `src/logic/implement/CostDashboard*.ts`).
  2. Running `pnpm build:templates` (`node scripts/build-caller-templates.mjs`) updates the 12 files in this repository's `.github/**` and also outputs the parent and child starter sets to `dist/caller-repo/{parent,child}` (covered by `.gitignore`).
  3. When updating the pinned engine SHA in release procedure `C2`, running `node scripts/build-caller-templates.mjs --pin-engine <40-char SHA> vX.Y.Z` bulk-updates the 11 source files and the 9 files in this repository's `.github/workflows/` (as well as `dist/caller-repo`) (`.github/dependabot.yml` also excludes `mamepon-developers/toheros*`, preventing standalone rewrites of only the generated files).
  4. `pnpm test` (`tests/caller-template-generator.test.ts`) checks, without rewriting the working tree, for byte equality with all outputs and that no duplicate files have crept into `templates/caller-repo/`, and fails with the relevant paths if there is any inconsistency.

| Category | Source files | Destinations | Count / Notes |
| :--- | :--- | :--- | :--- |
| **Identical across all 3**<br>(parent, child, toheros) | `shared/.github/ISSUE_TEMPLATE/config.yml`<br>`shared/.github/scripts/setup-board.sh`<br>`shared/.github/workflows/{board-sync,issue-write-spec}.yml`<br>`scripts/cost-dashboard/main.ts` (generated directly with `esbuild`) | `parent` / `child` / `toheros` | 5 source entries → 15 outputs (of these, the 2 workflows are the overlap between the "10 parent = child files" and the "9 child = toheros workflows") |
| **Identical between parent and child** | `shared/.github/ISSUE_TEMPLATE/{task-spec.md,task-spec.en.md}`<br>`shared/.github/scripts/{setup-labels,smoke-test}.sh`<br>`shared/CLAUDE.md` | `parent` / `child` | 5 source files → 10 outputs (together with the 5 above, a total of **10** files are identical between parent and child) |
| **Identical between child and toheros** | `child/.github/workflows/{issue-implement,pr-auto-merge,pr-review,pr-revise,release-deploy,release-promote}.yml` | `child` / `toheros` | 6 source files → 12 outputs (together with the 2 files identical across all 3 and the `child` version of `issue-decompose-project.yml` below, a total of **9** workflows are identical between child and toheros) |
| **Only one exists** | `parent/.github/workflows/issue-decompose-group.yml` | `parent` | 1 source file → 1 output (parent starter only; there are 0 files exclusive to the child starter alone) |
| **Same name, different content** | `parent/.github/workflows/issue-decompose-project.yml` (→ `parent`)<br>`child/.github/workflows/issue-decompose-project.yml` (→ `child` / `toheros`)<br>`parent/.github/toheros.config.json` (→ `parent`)<br>`child/.github/toheros.config.json` (→ `child`) | Role-specific destinations | 2 pairs (4 source files → 5 outputs). Kept per destination as valid YAML / JSON, without introducing any custom substitution syntax |
| **Not generated** | `.github/workflows/reusable-*.yml` (10 files)<br>`.github/actions/*/action.yml` (4 files)<br>`.github/workflows/{check-develop-base,check-release-version,lint,release,test,translate-readme,typecheck}.yml` (7 files) and `.github/dependabot.yml`<br>Root `CLAUDE.md`, `.github/toheros.config.json`, `.github/scripts/{smoke-test,setup-labels}.sh`, `.github/ISSUE_TEMPLATE/task-spec.md` (5 files)<br>`templates/{github,locales}/**` | None (managed directly) | `reusable-*` and `actions/*` are the engine itself; the 7 CI / Release / translation files and `dependabot.yml` are toheros-specific CI (targets of Dependabot updates); the 5 files such as the root `CLAUDE.md` are toheros's own product-specific settings; `templates/{github,locales}/**` are excluded because they are templates for runtime rendering |

- **Parallel CI workflows and `develop` Rulesets**: On Push / Pull Request, the 3 workflows [`.github/workflows/lint.yml`](./.github/workflows/lint.yml) (check name: `lint`), [`.github/workflows/typecheck.yml`](./.github/workflows/typecheck.yml) (`typecheck`), and [`.github/workflows/test.yml`](./.github/workflows/test.yml) (`test`) run automatically in parallel. In addition, for Pull Requests targeting `develop`, [`.github/workflows/check-develop-base.yml`](./.github/workflows/check-develop-base.yml) (check name: `Require feature/tag-x.y.z head branch`) inspects the head branch name and rejects direct merges from anything other than `feature/tag-<x.y.z>` (SemVer without `v`). These 4 checks are enforced as Required status checks (`integration_id: 15368`) by the Ruleset `protect-develop-branch` targeting `refs/heads/develop` (no Bypass; direct push / force push / deletion prohibited; Merge commit only), and `require-develop-review` (1 approval required; PR Bypass allowed only for Repository Admin) additionally leaves a review record (see ["Version management and release procedure"](#version-management-and-release-procedure-semver-4-level-branches) for details).

### Automatic README translation

`README.en.md` is automatically translated and updated by [`.github/workflows/translate-readme.yml`](./.github/workflows/translate-readme.yml) (`TranslateReadmeHandler` / `prompts/translate-readme.md`) when `README.md` changes on a push to a release-candidate branch (`feature/tag-*`), and the update is committed to that same branch (normal diff translations run with the lightweight profile `sonnet` + `--effort low` + `maxTurns: 15`, and only the initial full-text translation runs with the `middle` profile; it never pushes directly to `develop`, so the latest `README.en.md` is already included at the time of the release tag `vX.Y.Z`). **Do not edit `README.en.md` by hand; update only `README.md` (the Japanese version).**

---

## 10. License

[Apache License 2.0](./LICENSE)
