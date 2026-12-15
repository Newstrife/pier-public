#!/usr/bin/env bash
# The image compose.yaml builds for a self-hosted server: it offers a runner package built from the commit
# checked out, and refuses to build when the server's files differ from that commit. Run from a clean checkout.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d .git ] || { echo "Run this in a clone, where .git is a directory, not in a git worktree." >&2; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "The checkout has changes: commit them first." >&2; exit 1; }
image="pier-self-hosted-check-$$"
scratch=$(mktemp -d)
probe=packages/server/src/main.ts
cleanup() {
  [ ! -e "$scratch/probe" ] || cp "$scratch/probe" "$probe"
  docker image rm "$image" >/dev/null 2>&1 || true
  rm -rf "$scratch"
}
trap cleanup EXIT
build() { docker buildx build --load --build-context git=.git --target self-hosted -t "$image" . "$@"; }

build --quiet >/dev/null
manifest=$(docker run --rm --entrypoint cat "$image" /pier/runner-package/manifest.json)
echo "$manifest"
node -e '
  const manifest = JSON.parse(process.argv[1]);
  if (manifest.gitSha !== process.argv[2] || manifest.installScript !== true) {
    console.error(`The package is of ${manifest.gitSha}, not ${process.argv[2]}, or the install script cannot install it.`);
    process.exit(1);
  }
' "$manifest" "$(git rev-parse HEAD)"

cp "$probe" "$scratch/probe"
echo "// changed after the commit" >>"$probe"
if build --progress plain >"$scratch/log" 2>&1; then
  echo "The image was built from files that differ from the commit." >&2
  exit 1
fi
grep -q "These differ from that commit" "$scratch/log" && grep -q "  $probe" "$scratch/log" || { cat "$scratch/log" >&2; exit 1; }
echo "ok: the package is of $(git rev-parse --short HEAD), and a changed $probe is refused."
