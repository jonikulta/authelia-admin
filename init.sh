#!/bin/sh
# Usage: ./init.sh [private-directory] with the same host UID as the panel.
set -eu
umask 077
dir=${1:-"$PWD/.runtime"}
mkdir -p "$dir" "$dir/secrets" "$dir/state"
for path in "$dir" "$dir/secrets" "$dir/state"; do
  [ -d "$path" ] && [ ! -L "$path" ] && [ -O "$path" ] || {
    echo "Expected a private directory owned by this user: $path" >&2
    exit 1
  }
  chmod 700 "$path"
done
for name in panel_password storage_key control; do
  file=$dir/secrets/$name
  if [ -e "$file" ]; then
    [ -s "$file" ] && [ ! -L "$file" ] || {
      echo "Check the existing secret file: $file" >&2
      exit 1
    }
    continue
  fi
  tmp=$(mktemp "$dir/secrets/.init-XXXXXXXX")
  trap 'rm -f "$tmp"' EXIT
  openssl rand -hex 32 > "$tmp"
  ln "$tmp" "$file"
  rm -f "$tmp"
  trap - EXIT
done
echo "Panel credentials and state ready in $dir"
