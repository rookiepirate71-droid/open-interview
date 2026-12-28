#!/usr/bin/env bash
set -euo pipefail
# Copies the CI/CD workflow templates into .github/workflows/ for repo owners
# pushing with GitHub's `workflow` OAuth/PAT scope.
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
mkdir -p "$REPO_ROOT/.github/workflows"
cp "$REPO_ROOT/rune-desktop/ci-templates/"*.yml "$REPO_ROOT/.github/workflows/"
echo "Installed GitHub Actions workflows into $REPO_ROOT/.github/workflows/:"
ls -la "$REPO_ROOT/.github/workflows/"
