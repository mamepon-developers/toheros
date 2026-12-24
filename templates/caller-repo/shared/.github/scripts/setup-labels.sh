#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   ./.github/scripts/setup-labels.sh --role <parent|child> [owner/repo]
#   (If [owner/repo] is omitted, resolves the current repository via `gh repo view`)

usage() {
  echo "Usage: $0 --role <parent|child> [owner/repo]" >&2
}

ROLE=""
REPO_ARG=""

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
    -*)
      echo "Error: Unknown option: $1" >&2
      usage
      exit 1
      ;;
    *)
      if [ -n "$REPO_ARG" ]; then
        echo "Error: Unexpected argument: $1" >&2
        usage
        exit 1
      fi
      REPO_ARG="$1"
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

REPO="${REPO_ARG:-$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)}"

if [ -z "$REPO" ]; then
  usage
  exit 1
fi

echo "Creating AI Loop Engineering labels on ${REPO} (role: ${ROLE})..."

create_label() {
  local name="$1"
  local color="$2"
  local desc="$3"
  if [ "$name" = "status:projectgroup" ] && [ "$ROLE" != "parent" ]; then return 0; fi
  if [ "$name" = "status:sync" ] && [ "$ROLE" != "parent" ]; then return 0; fi
  if [ "$name" = "status:taskgroup" ] && [ "$ROLE" = "parent" ]; then return 0; fi
  gh label create "$name" --repo "$REPO" --color "$color" --description "$desc" --force
}

# AI Execution Scope Label
create_label "AI"                "7057ff" "Eligible for autonomous AI implementation"

# Kanban 8-Status Labels (exclusive; colors aligned with setup-board.sh; parent repo uses status:projectgroup, child/standalone repo uses status:taskgroup)
# ProjectGroup/TaskGroup: Orange, Backlog: Gray, Ready: Blue, InProgress: Green, InReview: Yellow, Release: Purple, Wait: Red, Done: Pink
create_label "status:projectgroup" "fb8500" "Kanban Status: ProjectGroup (Orange - parent repository umbrella)"
create_label "status:taskgroup"    "fb8500" "Kanban Status: TaskGroup (Orange - child repository task umbrella)"
create_label "status:sync"         "1d76db" "Kanban Status: Sync (Blue - parent cross-repository issue sync)"
create_label "status:backlog"    "cfd3d7" "Kanban Status: Backlog (Gray)"
create_label "status:ready"      "0969da" "Kanban Status: Ready (Blue - triggers AI Implementer)"
create_label "status:inprogress" "1a7f37" "Kanban Status: InProgress (Green)"
create_label "status:inreview"   "fbca04" "Kanban Status: InReview (Yellow)"
create_label "status:release"    "8250df" "Kanban Status: Release (Purple - task completion status)"
create_label "status:wait"       "cf222e" "Kanban Status: Wait (Red - requires human decision)"
create_label "status:done"       "f778ba" "Kanban Status: Done (Pink - Project completion status)"

# Risk Evaluation Labels (exclusive per dimension)
create_label "impact:low"        "c2e0c6" "System Impact: Low"
create_label "impact:medium"     "fef2c0" "System Impact: Medium"
create_label "impact:high"       "f9d0c4" "System Impact: High"

create_label "severity:low"      "bfdadc" "Business/Functional Severity: Low"
create_label "severity:medium"   "f9c513" "Business/Functional Severity: Medium"
create_label "severity:high"     "d93f0b" "Business/Functional Severity: High"

# SemVer Version Impact Labels (exclusive; decides the release tag branch feature/tag-<x.y.z>)
create_label "version:major"     "b60205" "SemVer: Major (breaking change)"
create_label "version:minor"     "1d76db" "SemVer: Minor (backward-compatible feature)"
create_label "version:patch"     "5319e7" "SemVer: Patch (backward-compatible fix)"

# PR Gate & Loop Labels
create_label "auto-release:eligible"   "0e8a16" "Eligible for auto-merge & Release upon human approval"
create_label "auto-release:blocked"    "d93f0b" "Escalated to Wait; requires human release decision"
create_label "ai-discovered"           "0052cc" "Autonomously discovered improvement issue by AI loop"
create_label "human-decision-required" "b60205" "Requires human review or decision (paired with status:wait)"

echo "All labels successfully configured!"
