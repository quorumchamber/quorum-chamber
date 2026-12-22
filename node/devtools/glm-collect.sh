#!/bin/zsh
# Brings the packed layers of a glm-layer run into docs/glm, checks them all and updates the site's numbers.
#   node/devtools/glm-collect.sh <run id> [<run id> ...]        (a run may still be going; what it has finished is taken)
set -e
cd "${0:A:h}/../.."
for run in "$@"; do
  gh api "repos/quorumchamber/quorum-chamber/actions/runs/$run/artifacts?per_page=100" -q '.artifacts[].name' | while read -r name; do
    n="${name##*-}"; [[ -f "docs/glm/layer-$n.json" ]] && continue
    dir="$(mktemp -d)"; gh run download "$run" --repo quorumchamber/quorum-chamber -n "$name" -D "$dir"; cp "$dir/layer-$n.json" "docs/glm/layer-$n.json"; print -n "$n "
  done
done
print
(cd node && npx tsx devtools/glm-root.ts)
node web/scripts/glm-layers.mjs
