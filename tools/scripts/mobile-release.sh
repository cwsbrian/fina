#!/usr/bin/env bash
set -euo pipefail

app_config=apps/mobile/app.json
release_inputs=(
  apps/mobile libs/shared package.json pnpm-lock.yaml pnpm-workspace.yaml
  babel.config.js tsconfig.base.json tools/scripts/eas-build-post-install.mjs
)
version="$(jq -er '.expo.version | select(test("^[0-9]+\\.[0-9]+(\\.[0-9]+)?$"))' "$app_config")"

fail() {
  echo "::error::$*" >&2
  exit 1
}

plan() {
  local before="${1:-}" requested="${2:-}" previous
  if [[ -n "$before" ]]; then
    previous="$(git show "$before:$app_config" | jq -er .expo.version)"
    if [[ "$previous" == "$version" ]]; then
      echo "The mobile app version did not change."
      echo "release=false" >> "$GITHUB_OUTPUT"
      return
    fi
    if git diff --quiet "$before" HEAD -- "patch-notes/$version.md"; then
      fail "Update patch-notes/$version.md in the same release as the app version."
    fi
  elif [[ "$requested" != "$version" ]]; then
    fail "Choose the version currently on main ($version)."
  fi

  local commit parent intent=""
  while read -r commit; do
    parent="$(git show "$commit^1:$app_config" 2>/dev/null | jq -r .expo.version || true)"
    if [[ "$parent" != "$version" ]]; then
      intent="$commit"
      break
    fi
  done < <(git log --first-parent --diff-merges=first-parent --full-history --no-patch --format=%H -- "$app_config")

  [[ -n "$intent" ]] || fail "Could not find the commit introducing Fina $version on main."
  git diff --quiet "$intent" HEAD -- "${release_inputs[@]}" "patch-notes/$version.md" ||
    fail "The mobile release inputs changed after $version was prepared. Release those changes with a new version."
  [[ -s "patch-notes/$version.md" ]] || fail "Missing patch-notes/$version.md."
  printf 'release=true\nversion=%s\n' "$version" >> "$GITHUB_OUTPUT"
}

check_api() {
  local api_url web_url response status body
  api_url="$(jq -er .build.production.env.EXPO_PUBLIC_API_URL apps/mobile/eas.json)"
  web_url="$(jq -er .build.production.env.EXPO_PUBLIC_WEB_URL apps/mobile/eas.json)"
  curl --silent --show-error --fail --max-time 10 "$api_url/health" |
    jq -e '.status == "ok" and .checks.db == "ok"' >/dev/null || return 1

  # Request bodies are invalid and no session is sent. A ready API reaches
  # session validation for both native platforms and keeps the browser origin gate.
  local platform
  for platform in ios android; do
    response="$(curl --silent --show-error --max-time 10 --write-out '\n%{http_code}' \
      -X PUT -H 'Content-Type: application/json' -H "X-Fina-Platform: $platform" \
      --data '{}' "$api_url/mcp/connections")" || return 1
    status="${response##*$'\n'}"
    body="${response%$'\n'*}"
    [[ "$status" == "401" ]] && jq -e '.error == "unauthenticated"' <<< "$body" >/dev/null || return 1
  done
  response="$(curl --silent --show-error --max-time 10 --write-out '\n%{http_code}' \
    -X PUT -H 'Content-Type: application/json' -H 'X-Fina-Platform: ios' -H 'Origin: https://example.com' \
    --data '{}' "$api_url/mcp/connections")" || return 1
  [[ "${response##*$'\n'}" == "403" ]] &&
    jq -e '.error == "invalid_origin"' <<< "${response%$'\n'*}" >/dev/null || return 1
  response="$(curl --silent --show-error --max-time 10 --write-out '\n%{http_code}' \
    -X PUT -H 'Content-Type: application/json' -H "Origin: $web_url" \
    --data '{}' "$api_url/mcp/connections")" || return 1
  [[ "${response##*$'\n'}" == "401" ]] &&
    jq -e '.error == "unauthenticated"' <<< "${response%$'\n'*}" >/dev/null
}

eas_mobile() {
  (cd apps/mobile && eas "$@")
}

publish() {
  local platform="$1" builds build id sha build_number submissions submission
  [[ "$platform" == "ios" || "$platform" == "android" ]] || fail "Unknown platform $platform."
  git fetch origin main
  [[ "$(git show "FETCH_HEAD:$app_config" | jq -er .expo.version)" == "$version" ]] ||
    fail "Fina $version is no longer the version on main."

  builds="$(eas_mobile build:list --platform "$platform" --build-profile production \
    --distribution store --app-version "$version" --limit 50 --json)"
  if jq -e 'any(.[]; .status | IN("NEW", "IN_QUEUE", "IN_PROGRESS", "PENDING_CANCEL"))' <<< "$builds" >/dev/null; then
    fail "An EAS $platform build for $version is active. Retry when it finishes."
  fi
  build="$(jq -c '[.[] | select(.status == "FINISHED")][0] // empty' <<< "$builds")"
  if [[ -z "$build" ]]; then
    builds="$(eas_mobile build --platform "$platform" --profile production \
      --non-interactive --freeze-credentials --wait --json)"
    build="$(jq -ce '.[0] | select(.status == "FINISHED")' <<< "$builds")"
  fi

  id="$(jq -er .id <<< "$build")"
  sha="$(jq -er .gitCommitHash <<< "$build")"
  build_number="$(jq -er .appBuildVersion <<< "$build")"
  [[ "$(jq -er .appVersion <<< "$build")" == "$version" ]] || fail "EAS returned the wrong app version."
  git cat-file -e "$sha^{commit}" && git diff --quiet "$sha" HEAD -- "${release_inputs[@]}" ||
    fail "EAS build $id for $version was made from different release inputs. Check the existing build before continuing."

  echo "Fina $version $platform build $build_number ($id)."
  [[ -z "${GITHUB_STEP_SUMMARY:-}" ]] ||
    printf -- '- %s %s build %s ([EAS build](https://expo.dev/accounts/cwsbrian/projects/fina/builds/%s))\n' \
      "$platform" "$version" "$build_number" "$id" >> "$GITHUB_STEP_SUMMARY"

  local offset=0 page_size
  while :; do
    submissions="$(eas_mobile submit:list --platform "$platform" --limit 50 --offset "$offset" --json)"
    page_size="$(jq -er length <<< "$submissions")"
    if [[ "$platform" == "android" ]]; then
      submissions="$(jq -c '[.[] | select(.androidConfig.track == "production")]' <<< "$submissions")"
    fi
    submission="$(jq -c --arg id "$id" --arg version "$version" \
      '[.[] | select(.submittedBuild.id == $id or .submittedBuild.appVersion == $version)
       | select(.status | IN("FINISHED", "AWAITING_BUILD", "IN_QUEUE", "IN_PROGRESS"))][0] // empty' <<< "$submissions")"
    if [[ -n "$submission" || "$page_size" -lt 50 ]]; then break; fi
    offset=$((offset + 50))
  done

  if [[ -n "$submission" ]]; then
    [[ "$(jq -er .submittedBuild.id <<< "$submission")" == "$id" ]] ||
      fail "Another build of Fina $version already has a $platform submission."
    [[ "$(jq -er .status <<< "$submission")" == "FINISHED" ]] ||
      fail "The EAS submission for $id is still active. Retry once it finishes."
    echo "Reusing the completed EAS submission for $id."
  else
    check_api || fail "The production API is not ready. Retry the store submission after it recovers."
    eas_mobile submit --platform "$platform" --profile production --id "$id" --non-interactive --wait
  fi

  if [[ "$platform" == "ios" ]]; then
    fastlane ios review "version:$version" "build_number:$build_number" wait_for_processing:true
  else
    fastlane android notes "version:$version" "version_code:$build_number"
  fi
}

case "${1:-}" in
  plan) plan "${2:-}" "${3:-}" ;;
  check-api) check_api ;;
  publish) publish "${2:-}" ;;
  *) fail "Use plan, check-api, or publish." ;;
esac
