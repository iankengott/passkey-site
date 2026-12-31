#!/bin/sh
# Starts Passkey setup on Linux: downloads the newest installer, checks it, lets it run and opens it.
# Usage: curl -fsSL https://iankengott.github.io/passkey-site/start.sh | sh
# It asks for no administrator rights. Everything is inside main, so a cut off download does nothing.
set -eu
main() {
	name=passkey-linux-amd64
	from=${PASSKEY_RELEASE_URL:-https://github.com/iankengott/passkey-releases/releases/latest/download}
	fail() { echo "Passkey: $1" >&2; exit 1; }
	[ "$(uname -s)" = Linux ] || fail "this command is for Linux. For Windows, open \"Use this second.html\" on your key."
	case "$(uname -m)" in x86_64 | amd64) ;; *) fail "this computer's processor is not supported yet. Passkey needs 64 bit Intel or AMD." ;; esac
	[ "$(id -u)" != 0 ] || fail "run this as your own user, without sudo."
	if command -v curl >/dev/null 2>&1; then get() { curl -fsSL --retry 2 -o "$2" "$1"; }
	elif command -v wget >/dev/null 2>&1; then get() { wget -qO "$2" "$1"; }
	else fail "curl or wget is needed."; fi
	dir=$(xdg-user-dir DOWNLOAD 2>/dev/null || true)
	[ -n "$dir" ] && [ -d "$dir" ] && [ "$dir" != "$HOME" ] || dir="$HOME/Downloads"
	mkdir -p "$dir"
	tmp=$(mktemp -d "$dir/.passkey-XXXXXX")
	trap 'rm -rf "$tmp"' EXIT
	trap 'exit 1' HUP INT TERM
	echo "Getting Passkey..."
	get "$from/$name" "$tmp/$name" && get "$from/SHA256SUMS" "$tmp/sums" || fail "the download did not finish. Check your internet connection and try again."
	want=$(awk -v n="$name" '$2 == n { print $1 }' "$tmp/sums")
	have=$(sha256sum "$tmp/$name" | cut -d' ' -f1)
	[ -n "$want" ] && [ "$want" = "$have" ] || fail "the download is damaged, so it was not opened. Try again."
	chmod +x "$tmp/$name"
	mv -f "$tmp/$name" "$dir/$name"
	rm -rf "$tmp"
	trap - EXIT
	echo "Opening setup in your browser. Keep this window open until setup is done."
	exec "$dir/$name" </dev/null
}
main
