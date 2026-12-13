#!/usr/bin/env bash
# Run the full local release gate, then bump the version and create the tag.
set -euo pipefail

usage() {
  echo "Usage: $0 vX.Y.Z [--push]" >&2
  exit 2
}

tag="${1:-}"
push="${2:-}"
[[ $# -le 2 ]] || usage
[[ -n "$tag" ]] || usage
[[ -z "$push" || "$push" == "--push" ]] || usage
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]] || {
  echo "Invalid release tag: $tag (expected vX.Y.Z)" >&2
  exit 2
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$root"

branch="$(git rev-parse --abbrev-ref HEAD)"
[[ "$branch" == "main" ]] || {
  echo "Release from main, not $branch" >&2
  exit 1
}
[[ -z "$(git status --porcelain)" ]] || {
  echo "The working tree is not clean. Commit or stash your changes first." >&2
  exit 1
}
git rev-parse -q --verify "refs/tags/$tag" >/dev/null && {
  echo "Tag $tag already exists" >&2
  exit 1
}
if git ls-remote --exit-code --tags origin "refs/tags/$tag" >/dev/null 2>&1; then
  echo "Tag $tag already exists on origin" >&2
  exit 1
fi

echo "Running release checks for $tag"
npm run lint
npm run format:check
npm run assets:verify
npm test
npm run test:e2e
npm run build

[[ -z "$(git status --porcelain)" ]] || {
  echo "Release checks modified tracked files:" >&2
  git status --short >&2
  exit 1
}

echo "Bumping version to $tag"
npm version "${tag#v}" --no-git-tag-version --ignore-scripts
git add package.json package-lock.json
git commit -m "Release $tag"
git tag -a "$tag" -m "Release $tag"

if [[ "$push" == "--push" ]]; then
  git push origin HEAD:main
  git push origin "refs/tags/$tag"
  echo "Pushed $tag. GitHub Pages will deploy from the tag."
else
  echo "Created the release commit and tag locally."
  echo "Push them with:"
  echo "  git push origin HEAD:main"
  echo "  git push origin refs/tags/$tag"
fi
