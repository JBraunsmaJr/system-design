#!/usr/bin/env bash
# Gives the three images built by build-images.yml the tags people pull.
#
#   promote-images.sh --check <candidate>
#       Succeeds only if all three images exist under the candidate tag.
#   promote-images.sh <candidate> <tag> [<tag> ...]
#       Points every <tag> of every image at its candidate.
#
# All three are checked before any is tagged, and tagging only writes a
# manifest (the layers are already in the registry), so this takes seconds
# and either all the images get the new tags or, short of the registry
# failing between two of them, none do. Running it again is harmless.
#
# Needs GITHUB_REPOSITORY, docker buildx, and a login to ghcr.io.
set -euo pipefail

check_only=false
if [ "${1:-}" = "--check" ]; then
  check_only=true
  shift
fi
candidate="${1:?usage: promote-images.sh [--check] <candidate> [<tag> ...]}"
shift

base="ghcr.io/$(echo "${GITHUB_REPOSITORY:?}" | tr '[:upper:]' '[:lower:]')"
# The same suffixes as the matrix in build-images.yml.
suffixes=('' '-relay' '-store')

for suffix in "${suffixes[@]}"; do
  if ! docker buildx imagetools inspect "$base$suffix:$candidate" >/dev/null; then
    echo "::error::$base$suffix:$candidate is not in the registry. Nothing was tagged."
    exit 1
  fi
done
echo "All three images are present as :$candidate."
if [ "$check_only" = true ]; then exit 0; fi

if [ "$#" -eq 0 ]; then
  echo "::error::No tags given."
  exit 1
fi

for suffix in "${suffixes[@]}"; do
  tags=()
  for tag in "$@"; do tags+=(--tag "$base$suffix:$tag"); done
  docker buildx imagetools create "${tags[@]}" "$base$suffix:$candidate"
done
echo "Tagged all three images: $*"
