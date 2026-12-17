#!/bin/sh
# Installs volo: curl -fsSL https://volo.science/install.sh | sh
# VOLO_VERSION picks a version (default: the latest); VOLO_INSTALL_DIR and VOLO_BIN_DIR move the install.
set -eu

base=${VOLO_DOWNLOAD_URL:-https://volo.science}
dir=${VOLO_INSTALL_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/volo}
bin=${VOLO_BIN_DIR:-$HOME/.local/bin}

fail() { echo "volo: $*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || fail "volo needs Node 22 or later: https://nodejs.org"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' ||
  fail "volo needs Node 22 or later; this is Node $(node --version)."
# Node's platform, not the machine's: under Rosetta an x64 Node needs the x64 build.
platform=$(node -p 'process.platform + "-" + process.arch')
case $platform in
  darwin-arm64 | darwin-x64 | linux-arm64 | linux-x64) ;;
  *) fail "there is no volo for $platform; it runs on macOS and Linux, x64 or arm64." ;;
esac
if [ "${platform%-*}" = linux ] && ldd --version 2>&1 | grep -qi musl; then
  fail "volo needs glibc; musl Linux (such as Alpine) is not supported."
fi

version=${VOLO_VERSION:-$(curl -fsSL "$base/releases/latest")} || fail "could not reach $base"
version=${version#v}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "Downloading volo $version for $platform"
curl -fSL --progress-bar -o "$tmp/volo.tar.gz" "$base/releases/v$version/volo-$platform.tar.gz" ||
  fail "could not download volo $version for $platform"
curl -fsSL -o "$tmp/SHA256SUMS" "$base/releases/v$version/SHA256SUMS" || fail "could not download the checksums"
expected=$(awk -v f="volo-$platform.tar.gz" '$2 == f { print $1 }' "$tmp/SHA256SUMS")
if command -v sha256sum >/dev/null 2>&1; then actual=$(sha256sum "$tmp/volo.tar.gz"); else actual=$(shasum -a 256 "$tmp/volo.tar.gz"); fi
[ -n "$expected" ] && [ "$expected" = "${actual%% *}" ] || fail "the download does not match its checksum; nothing was installed."

mkdir -p "$dir/versions" "$bin"
staging=$(mktemp -d "$dir/versions/.staging.XXXXXX")
tar -xzf "$tmp/volo.tar.gz" -C "$staging"
rm -rf "$dir/versions/$version"
mv "$staging/volo" "$dir/versions/$version"
rmdir "$staging"

# The version replaced stays, to go back to by hand; older ones go.
previous=$(readlink "$dir/current" 2>/dev/null || true)
ln -sfn "versions/$version" "$dir/current"
ln -sfn "$dir/current/bin/volo" "$bin/volo"
for old in "$dir"/versions/*; do
  case "versions/${old##*/}" in
    # A version from before bin/volo has none: its CLI, which a node shebang runs, stands in.
    "versions/$version" | "$previous") [ -e "$old/bin/volo" ] || { mkdir -p "$old/bin" && ln -s ../dist/cli.js "$old/bin/volo"; } ;;
    *) rm -rf "$old" ;;
  esac
done

echo "Installed volo $version: $bin/volo"

# Workers started before this install still run the version replaced, and keep its local server running: doctor starts
# them again with this one, and leaves an agent in a turn to finish.
if ls "${VOLO_HOME:-$HOME/.volo}/relay/workers"/* >/dev/null 2>&1; then
  "$bin/volo" doctor --fix || true
fi
case ":$PATH:" in
  *":$bin:"*) ;;
  *) echo "Add $bin to your PATH, for example: echo 'export PATH=\"$bin:\$PATH\"' >> ~/.profile" ;;
esac
