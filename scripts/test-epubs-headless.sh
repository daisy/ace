#!/bin/bash

SCRIPTS_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DBUS_DAEMON="$SCRIPTS_DIR/dbus-daemon-quiet.sh"
FONTCONFIG_FILE="$SCRIPTS_DIR/fontconfig-headless.conf"
XDG_CACHE_HOME=$(mktemp -d "${TMPDIR:-/tmp}/ace-headless-cache.XXXXXX")

cleanup() {
    echo "cleaning up..."
    
    rm -rf "$XDG_CACHE_HOME"
    
rm -rf ./CompareAxeRunners/*/*/report-html-files
rm -rf ./CompareAxeRunners/*/*/report.html
rm -rf ./CompareAxeRunners/*/*/data
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

mkdir -p ./CompareAxeRunners/ElectronAxeRunner
mkdir -p ./CompareAxeRunners/PuppeteerAxeRunner

env -u DISPLAY -u HTTP_PROXY -u HTTPS_PROXY -u NODE_OPTIONS -u NODE_USE_ENV_PROXY -u CA_CRT -u SSL_CERT_FILE -u NODE_EXTRA_CA_CERTS XDG_CACHE_HOME="$XDG_CACHE_HOME" FONTCONFIG_FILE="$FONTCONFIG_FILE" ACE_PERF=1 DAISY_ACE_TELEMETRY=0 AXE_SKIP_COLOR_CONTRAST=1 xvfb-run --auto-servernum dbus-run-session --dbus-daemon="$DBUS_DAEMON" -- sh ./scripts/test-epubs.sh

#sudo_k rsync -av --no-p --no-o --no-g --chown=root:root --exclude '.git' --exclude '.vera' --exclude '.vera.lock' --exclude '.bare' --exclude '.DS_Store' --exclude '.flox/' --exclude 'node_modules/' --exclude 'out/' --exclude 'dist/' --exclude 'release/' --exclude 'data/' --exclude 'report-html-files/' --exclude 'report.html' /mnt/cow/workspace/typescript/CompareAxeRunners/ /mnt/root/workspace/typescript/CompareAxeRunners/
