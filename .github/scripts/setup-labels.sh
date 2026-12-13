#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   ./.github/scripts/setup-labels.sh <owner/repo>
#   (If omitted, resolves the current repository via `gh repo view`)
REPO="${1:-$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)}"

if [ -z "$REPO" ]; then
  echo "Usage: $0 <owner/repo>" >&2
  exit 1
fi

echo "Creating AI Loop Engineering labels on ${REPO}..."

create_label() {
  local name="$1"
  local color="$2"
  local desc="$3"
  gh label create "$name" --repo "$REPO" --color "$color" --description "$desc" --force
}

# AI Execution Scope Label
create_label "AI"                "7057ff" "Eligible for autonomous AI implementation"

# Kanban 8-Status Labels (exclusive; colors aligned with setup-board.sh)
# Project: Orange, Backlog: Gray, Ready: Blue, InProgress: Green, InReview: Yellow, Release: Purple, Wait: Red, Done: Pink
create_label "status:project"    "fb8500" "Kanban Status: Project (Orange - parent project umbrella)"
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
