#!/usr/bin/env bash
#
# Build the stateless API-only Discovery Big-AGI Cloudflare Worker via OpenNext.
# Output: .open-next/worker.js + .open-next/assets (deployed by T3 with `wrangler deploy`).
#
set -euo pipefail

cd "$(dirname "$0")"

# The Cloud tRPC route is Node-only (posthog-node, puppeteer-core, @mixmark-io/domino,
# @prisma/client + Postgres). It is not part of the stateless $0 API-client target, so it is
# disabled for the Worker build (gitignored *.backup convention) and restored on exit.
CLOUD_ROUTE="app/api/cloud/[trpc]/route.ts"
CLOUD_ROUTE_BACKUP="${CLOUD_ROUTE}.backup"

restore_cloud_route() {
  if [ -f "$CLOUD_ROUTE_BACKUP" ]; then
    mv "$CLOUD_ROUTE_BACKUP" "$CLOUD_ROUTE"
  fi
}
trap restore_cloud_route EXIT

if [ -f "$CLOUD_ROUTE" ]; then
  mv "$CLOUD_ROUTE" "$CLOUD_ROUTE_BACKUP"
elif [ ! -f "$CLOUD_ROUTE_BACKUP" ]; then
  echo "build-cf.sh: expected $CLOUD_ROUTE to disable before build" >&2
  exit 1
fi

# Public, stateless defaults (can be overridden from the environment).
export NEXT_PUBLIC_BIG_AGI_REMOTE_FEEDS="${NEXT_PUBLIC_BIG_AGI_REMOTE_FEEDS:-off}"

# next.config.ts requires a build identity; use git when no CI/hash env is provided.
if [ -z "${NEXT_PUBLIC_BUILD_HASH:-}" ] && [ -z "${GITHUB_SHA:-}" ] && [ -z "${VERCEL_GIT_COMMIT_SHA:-}" ]; then
  NEXT_PUBLIC_BUILD_HASH="$(git rev-parse --short HEAD)"
  export NEXT_PUBLIC_BUILD_HASH
fi

# Generate the Prisma client types used by the type-check pass. `npm install`'s postinstall does
# this too, but npm's install-scripts policy can skip it, which fails `next build` type-checking.
# Run the locally installed, lockfile-pinned CLIs (a bare npx could fetch an unpinned version).
./node_modules/.bin/prisma generate --no-hints

./node_modules/.bin/opennextjs-cloudflare build
