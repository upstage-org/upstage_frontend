#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

usage() {
  cat <<EOF
Usage: $(basename "$0") [--build | --serve]

  --build  (default) Build the SPA in a one-shot docker container and write
           the resulting dist/ to /frontend_app_prod/dist on the host. Host
           nginx (or any other static-file server) serves from that path.

  --serve  Skip docker entirely. Run \`pnpm run dev\` directly on the host
           (Vite dev server with HMR) bound to 0.0.0.0:\${FRONTEND_PORT}.
           Foreground; Ctrl-C to stop.

The dev/prod distinction only affects \${SITE} (the per-site output dir under
/frontend_app_<site>/ and the per-site .env). Whether to serve via Vite or
build to disk is independent of SITE and chosen by this flag.
EOF
}

MODE=build
while [[ $# -gt 0 ]]; do
  case "$1" in
    --serve) MODE=serve; shift ;;
    --build) MODE=build; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

set -a
SITE=prod
FRONTEND_PORT=3002
HOST_UID=1000
HOST_GID=1000
ENV_BACKUP=./env_backup_${SITE}
# NOTE: VITE_E2E is deliberately NOT set here. It exposes the Pinia stores
# (including the auth store and its tokens) on `window.__UPSTAGE_PINIA__`
# for Playwright; a production bundle must never ship that hook. The dev
# script (run_front_end_dev.sh) keeps it for the e2e suites.

sudo mkdir -p /frontend_app_${SITE}
env_src="/frontend_app_${SITE}/.env"

if [[ -f "${ENV_BACKUP}" ]]; then
  sudo cp ${ENV_BACKUP} "$env_src"
  echo "Copying existing file: ${ENV_BACKUP} to ${env_src}" >&2
  # Also seed the workspace `.env` so the docker build context (and Vite dev
  # in --serve mode) sees the populated env file. Vite's loadEnv reads from
  # the cwd. `.env` is gitignored.
  cp "${ENV_BACKUP}" ./.env
  echo "Copying existing file: ${ENV_BACKUP} to ./.env (for vite)" >&2
else
  echo "${ENV_BACKUP} is missing. Create this file from env.template" >&2
  exit 1
fi

if [[ "$MODE" == "serve" ]]; then
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "pnpm not found on PATH. Install it (e.g. \`npm install -g corepack && corepack enable && corepack prepare pnpm@12.31.0 --activate\`) and try again." >&2
    exit 1
  fi
  echo "--serve: running Vite dev server on 0.0.0.0:${FRONTEND_PORT} (no docker)." >&2
  pnpm install --frozen-lockfile
  # NOTE: bypass the `dev` npm script (which hardcodes `--port=3000`). With
  # `pnpm run dev -- --port=...` pnpm passes the extras after a literal `--`,
  # which Vite then treats as positional args and ignores. `pnpm exec` runs
  # the binary directly so our flags are the only ones present.
  # --force purges node_modules/.vite/ and re-pre-bundles deps so the dev
  # server always starts from a freshly-built module graph.
  exec pnpm exec vite --port="${FRONTEND_PORT}" --host --force
fi

# --- --build (default) ---
# Pre-create the output directory and chown it so the container (running as
# HOST_UID:HOST_GID) can write into the bind mount.
sudo mkdir -p /frontend_app_${SITE}/dist
sudo chown -R "${HOST_UID}:${HOST_GID}" /frontend_app_${SITE}/dist

# Per-run timestamp invalidates the docker layer cache from the vite-build
# step onward, so `pnpm run build` actually re-executes every invocation
# even when no source files changed. Earlier layers (base image, pnpm install)
# are still cache-hit, keeping the rebuild fast.
CACHE_BUST=$(date +%s%N)

# Build stamp for public/version.json — App.vue compares it against the value
# stored in the browser and shows the "new version available, reload" prompt
# when it changes. A plain UTC deploy timestamp (no git access), passed into
# the docker build as UPSTAGE_BUILD_VERSION.
UPSTAGE_BUILD_VERSION="$(date -u +%Y.%m.%d-%H%M%S)"
echo "Build version stamp: ${UPSTAGE_BUILD_VERSION}" >&2

compose=(docker compose -f docker-compose.yaml -p "upstage-frontend-${SITE}")

"${compose[@]}" down --remove-orphans
"${compose[@]}" rm -f
# Force a fully fresh image every run. --no-cache ignores ALL layer cache
# (base image, pnpm install, COPY . ., vite build), so the built dist always
# reflects the current working tree AND its files carry fresh mtimes. Without
# this, an unchanged source tree leaves COPY . . / COPY --from=builder cache-hit;
# the runtime stage then `cp -a`s the OLD cached layer into /output, which
# preserves the original (days-old) timestamps even though the deploy "ran" ---
# the source on display is correct, but the dist looks stale. --no-cache removes
# that ambiguity at the cost of re-running pnpm install each build.
"${compose[@]}" build --no-cache upstage_frontend
"${compose[@]}" run --rm upstage_frontend

echo "Built dist/ written to /frontend_app_${SITE}/dist — point your host nginx (alias /frontend_app_${SITE}/dist/) there." >&2

echo "Done"
