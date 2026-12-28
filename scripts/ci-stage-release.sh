#!/usr/bin/env bash
set -euo pipefail

die() { echo "Release: $*" >&2; exit 1; }
: "${GH_TOKEN:?}" "${GH_REPO:?}" "${TAG:?}" "${COMMIT:?}" "${TAG_OBJECT:?}" "${GITHUB_OUTPUT:?}"
mode=${1:?Expected stage or publish}
case "$mode:$GITHUB_EVENT_NAME" in
  stage:push) ;;
  publish:workflow_dispatch) [[ "$GITHUB_REF" == refs/heads/main ]] || die "Publish only from main" ;;
  *) die "Unexpected release event" ;;
esac
[[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-dev\.[1-9][0-9]*)?$ ]] || die "Invalid version tag"
[[ "$COMMIT" =~ ^[0-9a-f]{40}$ && "$TAG_OBJECT" =~ ^[0-9a-f]{40}$ ]] || die "Invalid Git object"

repo="repos/$GH_REPO"
zip="StockLLM-${TAG#v}-win-x64-portable.zip"
checksum="$zip.sha256"
setup="StockLLM-${TAG#v}-win-x64-setup.exe"
setup_checksum="$setup.sha256"
preview=false
if [[ "$TAG" == *-dev.* ]]; then preview=true; fi
state=$(mktemp -d)
trap 'rm -rf "$state"' EXIT
node scripts/version.mjs notes "$TAG" > "$state/notes"
test -s "$state/notes" || die "Empty release notes"
notes=$(<"$state/notes")

verify_tag() {
  gh api "$repo/git/ref/tags/$TAG" | jq -e --arg id "$TAG_OBJECT" \
    '.object.type == "tag" and .object.sha == $id' >/dev/null || die "Tag changed or is lightweight"
  gh api "$repo/git/tags/$TAG_OBJECT" | jq -e --arg tag "$TAG" --arg sha "$COMMIT" --arg notes "$notes" \
    '.tag == $tag and .object.type == "commit" and .object.sha == $sha and
      (.message | gsub("\r\n";"\n") | sub("\n+$";"")) == $notes' >/dev/null || die "Tag commit or annotation differs"
}

read_release() {
  gh api "$repo/releases/$id" > "$state/release"
  jq -e --arg tag "$TAG" --arg sha "$COMMIT" --arg notes "$notes" --argjson pre "$preview" \
    --arg z "$zip" --arg c "$checksum" --arg i "$setup" --arg h "$setup_checksum" '
    .tag_name == $tag and .target_commitish == $sha and .prerelease == $pre and
    (.body | gsub("\r\n";"\n") | sub("\n+$";"")) == $notes and
    (.assets | all(.name == $z or .name == $c or .name == $i or .name == $h)) and
    (.assets | length == (unique_by(.name) | length))' "$state/release" >/dev/null || die "Unexpected release metadata or files"
}

verify_tag
if [[ "$mode" == stage ]]; then
  [[ "$COMMIT" == "$GITHUB_SHA" && "$GITHUB_REF" == "refs/tags/$TAG" ]] || die "Unexpected build ref"
  cd payload
  test -s "$zip" && test -s "$checksum" || die "Missing build artifact"
  sed 's/\r$//' RELEASE.md | cmp - "$state/notes" || die "Build notes differ"
  sha256sum "$setup" | cmp - "$setup_checksum" || die "Installer checksum differs"
  [[ "$(<"$setup_checksum")" == "$SETUP_SHA  $setup" ]] || die "Installer differs from Windows build"
  sha256sum "$zip" | cmp - "$checksum" || die "Build checksum differs"
  [[ "$(<"$checksum")" == "$ZIP_SHA  $zip" ]] || die "Archive differs from Windows build"
  gh api --paginate --slurp "$repo/releases?per_page=100" > "$state/releases"
  id=$(jq -r --arg tag "$TAG" '[.[][] | select(.tag_name == $tag)] |
    if length > 1 then error("Duplicate releases") else .[0].id // empty end' "$state/releases")
  if [[ -z "$id" ]]; then
    verify_tag
    id=$(gh api --method POST "$repo/releases" -f tag_name="$TAG" -f target_commitish="$COMMIT" \
      -f name="StockLLM $TAG" -f body="$notes" -F draft=true -F prerelease="$preview" --jq .id)
  fi
else
  id=${RELEASE_ID:?}
fi
[[ "$id" =~ ^[0-9]+$ ]] || die "Invalid release ID"
read_release
if [[ "$mode" == stage ]]; then
  jq -e '.draft' "$state/release" >/dev/null || die "Tag already published"
  for file in "$zip" "$checksum" "$setup" "$setup_checksum"; do
    if ! jq -e --arg name "$file" 'any(.assets[]; .name == $name)' "$state/release" >/dev/null; then
      gh api --method POST "https://uploads.github.com/repos/$GH_REPO/releases/$id/assets?name=$file" \
        -H 'Content-Type: application/octet-stream' --input "$file" --silent
      read_release
    fi
    jq -e --arg n "$file" --arg d "sha256:$(sha256sum "$file" | cut -d ' ' -f1)" \
      '.draft and any(.assets[]; .name == $n and .state == "uploaded" and .digest == $d)' \
      "$state/release" >/dev/null || die "Draft asset mismatch: $file"
  done
fi
digest=${ZIP_SHA:?}
[[ "$digest" =~ ^[0-9a-f]{64}$ ]] || die "Invalid archive digest"
printf '%s  %s\n' "$digest" "$zip" > "$state/expected"
check_digest=$(sha256sum "$state/expected" | cut -d ' ' -f1)

[[ "$SETUP_SHA" =~ ^[0-9a-f]{64}$ ]] || die "Invalid installer digest"
setup_check_digest=$(printf '%s  %s\n' "$SETUP_SHA" "$setup" | sha256sum | cut -d ' ' -f1)
asset_id() {
  jq -er --arg n "$1" --arg d "sha256:$2" '.assets[] |
    select(.name == $n and .state == "uploaded" and .digest == $d and .size > 0) | .id' "$state/release"
}

verify_tag
read_release
zip_id=$(asset_id "$zip" "$digest") || die "Archive digest mismatch"
check_id=$(asset_id "$checksum" "$check_digest") || die "Checksum digest mismatch"
setup_id=$(asset_id "$setup" "$SETUP_SHA") || die "Installer digest mismatch"
setup_check_id=$(asset_id "$setup_checksum" "$setup_check_digest") || die "Installer checksum mismatch"
if [[ "$mode" != stage ]]; then
  [[ "$setup_id" == "$SETUP_ID" && "$setup_check_id" == "$SETUP_CHECK_ID" ]] || die "Staged installer changed"
  [[ "$zip_id" == "$ZIP_ID" && "$check_id" == "$CHECK_ID" ]] || die "Staged assets changed"
fi
if [[ "$mode" == publish ]] && jq -e '.draft' "$state/release" >/dev/null; then
  gh api --method PATCH "$repo/releases/$id" -F draft=false --silent
  read_release
  jq -e '.draft == false' "$state/release" >/dev/null || die "Release still a draft"
  [[ "$(asset_id "$zip" "$digest")" == "$zip_id" && "$(asset_id "$checksum" "$check_digest")" == "$check_id" ]] || die "Published assets differ"
  [[ "$(asset_id "$setup" "$SETUP_SHA")" == "$setup_id" && "$(asset_id "$setup_checksum" "$setup_check_digest")" == "$setup_check_id" ]] || die "Published installer differs"
  verify_tag
fi
printf 'setup_id=%s\nsetup_check_id=%s\n' "$setup_id" "$setup_check_id" >> "$GITHUB_OUTPUT"
printf 'release_id=%s\nzip_sha=%s\nzip_id=%s\ncheck_id=%s\n' "$id" "$digest" "$zip_id" "$check_id" >> "$GITHUB_OUTPUT"
echo "Verified $TAG ($mode) at $COMMIT, SHA-256 $digest"
