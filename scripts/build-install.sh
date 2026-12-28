#!/bin/sh
# Build tasks-hub (and the shell tasks-app beside it) from this checkout and install them for the
# current user (Linux, macOS), without administrator rights.
#
#   scripts/build-install.sh [--build-only] [--no-shell] [-- INSTALL_ARGS...]
#
# The same steps as scripts/build-install.ps1: the interface, the shell, the program with the
# checksum of that shell, then `tasks-hub install` of the program built here. Nothing is downloaded
# but the packages of the lock files (and the pinned pnpm through npx when there is no pnpm).
#
#   --build-only   build target/release/tasks-hub and stop (no install)
#   --no-shell     do not build the shell (the window and the tray); on Linux it needs the
#                  development files of WebKitGTK 4.1. macOS has no shell yet: it is never built there
#   -- ARGS        more arguments for `tasks-hub install` (--shortcut; --autostart only if you want it)
#
# scripts/uninstall.sh takes the installation away again.

set -eu

# The pnpm of ci.yml and rolling.yml, as in build-install.ps1.
PNPM_VERSION="11.28.2"
BUILD_ONLY=0
SHELL_TOO=1

say() { printf '%s\n' "$*"; }
fail() {
    printf 'build-install.sh: %s\n' "$*" >&2
    exit 1
}

usage() {
    sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
}

# step LABEL COMMAND...: say what runs, stop with its name when it fails
step() {
    label="$1"
    shift
    say "==> $label"
    "$@" || fail "$label failed (exit code $?)"
}

while [ $# -gt 0 ]; do
    case "$1" in
        --build-only)
            BUILD_ONLY=1
            shift
            ;;
        --no-shell)
            SHELL_TOO=0
            shift
            ;;
        --help | -h)
            usage
            exit 0
            ;;
        --)
            shift
            break
            ;;
        *)
            fail "unknown option: $1 (try --help)"
            ;;
    esac
done
# What is left in "$@" goes to `tasks-hub install`.

if [ "$BUILD_ONLY" -eq 0 ] && [ "$(id -u)" = "0" ]; then
    fail "do not run this as root: it installs for one user (--build-only builds)"
fi

command -v cargo >/dev/null 2>&1 || fail "cargo is not on PATH"
if command -v pnpm >/dev/null 2>&1; then
    pnpm_run() { pnpm "$@"; }
elif command -v npx >/dev/null 2>&1; then
    # The pinned one through npx: nothing is installed globally.
    pnpm_run() { npx --yes "pnpm@$PNPM_VERSION" "$@"; }
else
    fail "neither pnpm nor npm (npx) is on PATH"
fi

if [ "$(uname -s)" = "Darwin" ]; then
    SHELL_TOO=0
elif [ "$SHELL_TOO" -eq 1 ]; then
    # Said now, not after minutes of compiling.
    pkg-config --exists webkit2gtk-4.1 2>/dev/null ||
        fail "the shell needs pkg-config and the development files of WebKitGTK 4.1 (Debian/Ubuntu: libwebkit2gtk-4.1-dev); --no-shell builds without it"
fi

sha256_of() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum <"$1" | cut -d' ' -f1
    else
        shasum -a 256 <"$1" | cut -d' ' -f1
    fi
}

cd "$(dirname "$0")/.."
root="$(pwd)"
target="${CARGO_TARGET_DIR:-target}"
case "$target" in /*) ;; *) target="$root/$target" ;; esac

# The interface is part of the binary: it is built first, then the program.
step "ui: pnpm install" pnpm_run --dir ui install --frozen-lockfile
step "ui: pnpm build" pnpm_run --dir ui build
# Without this cargo keeps the interface it embedded last time.
touch crates/tasks-hub/src/ui.rs

# The shell first: the hub is built with its checksum, and `tasks-hub install` puts only that very
# file beside the installed hub. A sum left in the environment never names a shell of this build.
unset TASKS_DESKTOP_SHELL_SHA256
if [ "$SHELL_TOO" -eq 1 ]; then
    step "cargo build --release --locked -p tasks-app" cargo build --release --locked -p tasks-app
    [ -f "$target/release/tasks-app" ] || fail "the shell was not built"
    sum="$(sha256_of "$target/release/tasks-app")"
    [ -n "$sum" ] || fail "no checksum of the shell (sha256sum or shasum)"
    export TASKS_DESKTOP_SHELL_SHA256="$sum"
fi
step "cargo build --release --locked -p tasks-hub" cargo build --release --locked -p tasks-hub

exe="$target/release/tasks-hub"
version="$("$exe" --version)" || fail "the program built does not run"
say "built $version ($exe)"
[ "$BUILD_ONLY" -eq 0 ] || exit 0

# `install` copies the program to its fixed place (tasks-desktop/bin in the data folder of the user).
step "tasks-hub install${*:+ $*}" "$exe" install "$@"
say "installed $version"
