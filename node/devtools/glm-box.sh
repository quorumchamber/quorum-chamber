#!/usr/bin/env bash
# One rented Linux machine for GLM-5.2. Nothing secret is needed or read here: no wallet key, no RPC.
#   glm-box.sh setup <code.tgz>             Node 22 and the node's code in ~/quorum
#   glm-box.sh fill <dir> [threads]         packs all 19,200 seats into <dir>, checked against the published root; safe to repeat
#   glm-box.sh seats <dir> <of> <from> <to> programs <from> to <to> (of <of>) hold their seats; TAB and SESSION_KEY set, RELAY if they can't be reached
#   glm-box.sh floor <dir>                  the floor itself on 127.0.0.1:8080; MACHINES, TAB and SESSION set when the seats are elsewhere
set -euo pipefail
home="$HOME/quorum"; what="${1:?setup, fill, seats or floor}"; shift
export PATH="$HOME/node22/bin:$PATH"
case "$what" in
  setup)
    code="$(realpath "${1:?the code, packed by: tar czf code.tgz -C node src devtools package.json pnpm-lock.yaml tsconfig.json}")"
    if [ ! -x "$HOME/node22/bin/node" ]; then
      name="$(curl -fsS https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep -o 'node-v22[0-9.]*-linux-x64.tar.gz' | head -1)"
      cd "$(mktemp -d)" && curl -fsSO "https://nodejs.org/dist/latest-v22.x/$name" && curl -fsS https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep " $name\$" | sha256sum -c -
      mkdir -p "$HOME/node22" && tar xzf "$name" --strip-components 1 -C "$HOME/node22"
    fi
    mkdir -p "$home" && tar xzf "$code" -C "$home" && cd "$home"
    npx --yes pnpm@10.29.2 install --frozen-lockfile --prod=false
    node --version; nproc; free -g | sed -n 2p; df -h "$HOME" | tail -1 ;;
  fill) cd "$home"; DIR="${1:?dir}" THREADS="${2:-$(( $(nproc) + $(nproc) / 4 ))}" PREPARE=1 exec npx tsx src/glm/serve.ts ;;
  seats)
    cd "$home"; dir="${1:?dir}" of="${2:?of}" from="${3:?from}" to="${4:?to}"; mkdir -p "$home/log"
    for k in $(seq "$from" "$to"); do K="$k" OF="$of" DIR="$dir" nohup npx tsx src/glm/share.ts > "$home/log/seats-$k.log" 2>&1 & done
    echo "programs $from to $to are loading; log/seats-*.log says when each sits" ;;
  floor) cd "$home"; DIR="${1:?dir}" exec npx tsx src/glm/serve.ts ;;
  *) echo "no such step: $what" >&2; exit 2 ;;
esac
