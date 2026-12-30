#!/usr/bin/env bash
# Package already qualified local images. No build, registry or running stack needed.
set -euo pipefail
umask 077
[[ $# == 7 ]] || { echo "Usage: bash deploy/community-vm/pack.sh NEW_DIR FULL_COMMIT WEB SERVER INTELLIGENCE DB REDIS" >&2; exit 2; }
out=$1
rev=$2
shift 2
[[ $rev =~ ^[0-9a-f]{40}$ && $(git rev-parse --verify "$rev^{commit}") == "$rev" ]]
mkdir -- "$out"
out=$(cd "$out" && pwd)
git archive --format=tar "$rev" > "$out/source.tar"
printf '%s\n' "$rev" > "$out/REVISION"
cp deploy/community-vm/compose.yml "$out/vm.yml"
tags=()
for component in web server intelligence db redis; do
  id=$(docker image inspect --format '{{.Id}}' "$1")
  [[ $id =~ ^sha256:[0-9a-f]{64}$ && $(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$id") == linux/amd64 ]]
  tag="set-community-local/$component:${id#sha256:}"
  if existing=$(docker image inspect --format '{{.Id}}' "$tag" 2>/dev/null); then
    [[ $existing == "$id" ]] || { echo "Tag collision for $component" >&2; exit 1; }
  else
    docker image tag "$id" "$tag"
  fi
  printf 'VM_%s_IMAGE=%s\n' "${component^^}" "$tag" >> "$out/images.env"
  tags+=("$tag")
  shift
done
docker image save -o "$out/images.tar" "${tags[@]}"
cd "$out"
sha256sum REVISION source.tar vm.yml images.env images.tar > SHA256SUMS
sha256sum SHA256SUMS
