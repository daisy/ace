#!/bin/sh

SCRIPTS_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DBUS_DAEMON="$SCRIPTS_DIR/dbus-daemon-quiet.sh"
FONTCONFIG_FILE="$SCRIPTS_DIR/fontconfig-headless.conf"
XDG_CACHE_HOME=$(mktemp -d "${TMPDIR:-/tmp}/ace-headless-cache.XXXXXX")
trap 'rm -rf "$XDG_CACHE_HOME"' EXIT HUP INT TERM

run_headless() {
  env -u DISPLAY -u HTTP_PROXY -u HTTPS_PROXY -u NODE_OPTIONS -u NODE_USE_ENV_PROXY -u CA_CRT -u SSL_CERT_FILE -u NODE_EXTRA_CA_CERTS \
    XDG_CACHE_HOME="$XDG_CACHE_HOME" FONTCONFIG_FILE="$FONTCONFIG_FILE" \
    dbus-run-session --dbus-daemon="$DBUS_DAEMON" -- \
    sh -c 'export DBUS_SYSTEM_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS; xvfb-run --auto-servernum npm run "$1"' _ "$1"
}

run_headless test:vitest
run_headless test:jest
