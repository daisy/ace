#!/bin/bash

SCRIPTS_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DBUS_DAEMON="$SCRIPTS_DIR/dbus-daemon-quiet.sh"
FONTCONFIG_FILE="$SCRIPTS_DIR/fontconfig-headless.conf"
XDG_CACHE_HOME=$(mktemp -d "${TMPDIR:-/tmp}/ace-headless-cache.XXXXXX")

cleanup() {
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

run_headless() {
    echo "------------"
    echo "-- [$2] ..."
    destDirElectron=$(realpath "./CompareAxeRunners/ElectronAxeRunner/$1/")
    destDirPuppeteer=$(realpath "./CompareAxeRunners/PuppeteerAxeRunner/$1/")
    if [[ -f "$destDirElectron/report_normalised.json" ]]; then
        if [[ -f "$destDirPuppeteer/report_normalised.json" ]]; then
            if [[ -f "${destDirElectron}_/report_normalised.json" ]]; then
            
diff -u <(jq -S . "$destDirElectron/report_normalised.json") <(jq -S . "$destDirPuppeteer/report_normalised.json") && { diff -u <(jq -S . "$destDirElectron/report_normalised.json") <(jq -S . "${destDirElectron}_/report_normalised.json") && return 0 || echo "DIFF?! [$2] ([$destDirElectron/] vs. [${destDirElectron}_/])" ; return 1; } || echo "DIFF?! [$2] ([$destDirElectron/] vs. [$destDirPuppeteer/])" ; return 1;

               echo "EXISTS, SKIP: [$destDirElectron/] + [${destDirElectron}_/] + [$destDirPuppeteer/]";
               return 0;
            fi
        fi
    fi
  
#env -u DISPLAY -u HTTP_PROXY -u HTTPS_PROXY -u NODE_OPTIONS -u NODE_USE_ENV_PROXY -u CA_CRT -u SSL_CERT_FILE -u NODE_EXTRA_CA_CERTS XDG_CACHE_HOME="$XDG_CACHE_HOME" FONTCONFIG_FILE="$FONTCONFIG_FILE" dbus-run-session --dbus-daemon="$DBUS_DAEMON" -- sh -c 'export DBUS_SYSTEM_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS; export ACE_PERF=1; export DAISY_ACE_TELEMETRY=0; export AXE_SKIP_COLOR_CONTRAST=1; echo "Electron:"; xvfb-run --auto-servernum node ./packages/ace/bin/ace-electron.js -T 5000 -l en -f -V -o "$3" "$2"; echo "Electron JS:"; xvfb-run --auto-servernum node ../master/packages/ace/bin/ace-electron.js -T 5000 -l en -f -V -o "${3}_" "$2"; echo "Puppeteer:"; xvfb-run --auto-servernum node ./packages/ace/bin/ace-puppeteer.js -T 5000 -l en -f -V -o "$4" "$2"' _ "$1" "$2" "$destDirElectron" "$destDirPuppeteer"
  
env -u DISPLAY -u HTTP_PROXY -u HTTPS_PROXY -u NODE_OPTIONS -u NODE_USE_ENV_PROXY -u CA_CRT -u SSL_CERT_FILE -u NODE_EXTRA_CA_CERTS XDG_CACHE_HOME="$XDG_CACHE_HOME" FONTCONFIG_FILE="$FONTCONFIG_FILE" xvfb-run --auto-servernum dbus-run-session --dbus-daemon="$DBUS_DAEMON" -- sh -c 'export DBUS_SYSTEM_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS; export ACE_PERF=1; export DAISY_ACE_TELEMETRY=0; export AXE_SKIP_COLOR_CONTRAST=1; echo "Electron:"; node ./packages/ace/bin/ace-electron.js -T 5000 -l en -f -V -o "$3" "$2"; echo "Electron JS:"; node ../master/packages/ace/bin/ace-electron.js -T 5000 -l en -f -V -o "${3}_" "$2"; echo "Puppeteer:"; node ./packages/ace/bin/ace-puppeteer.js -T 5000 -l en -f -V -o "$4" "$2"' _ "$1" "$2" "$destDirElectron" "$destDirPuppeteer"

#    echo "Electron JSON normalize..."
#time
node ./scripts/normalise_report_json.js "$destDirElectron/report.json"
node ./scripts/normalise_report_json.js "${destDirElectron}_/report.json"

#    echo "Puppeteer JSON normalize..."
#time
node ./scripts/normalise_report_json.js "$destDirPuppeteer/report.json"

#    echo "Electron and Puppeteer JSON diff..."
#time
#node node_modules/json-diff/bin/json-diff.js "$destDirElectron/report_normalised.json" "$destDirPuppeteer/report_normalised.json" && return 0 || echo "DIFF?! [$2] ([$destDirElectron/] vs. [$destDirPuppeteer/])" ; return 1

diff -u <(jq -S . "$destDirElectron/report_normalised.json") <(jq -S . "$destDirPuppeteer/report_normalised.json") && { diff -u <(jq -S . "$destDirElectron/report_normalised.json") <(jq -S . "${destDirElectron}_/report_normalised.json") && return 0 || echo "DIFF?! [$2] ([$destDirElectron/] vs. [${destDirElectron}_/])" ; return 1; } || echo "DIFF?! [$2] ([$destDirElectron/] vs. [$destDirPuppeteer/])" ; return 1

    echo "------------"
    return 0
}

EPUB_DIR="/home/user/.pi/agent/EPUB"
while IFS= read -r -d '' fullpath; do
    filename=$(basename "$fullpath")
    if [[ "$filename" == "9780134766096_std_dcusb_l1.epub" || "$filename" == "9780136840497_std_dcusb_l1.epub" || "$filename" == "9782491806170.epub" || "$filename" == "Code du travail.epub" || "$filename" == "Enseigner les maths au cycle 4_EPUB.v1.0.epub" || "$filename" == "Language-Switching-Test-Book.epub" || "$filename" == "Liza+Palmer+-+The+Nobodies_preview.epub" ]]; then
        echo "====== SKIP: [$filename]"
    else
      run_headless "$filename" "$fullpath" || { echo "fail?"; exit 1; }
    fi
done < <(find "$EPUB_DIR" -type f -name '*.epub' -print0 | sort -z)


#sudo_k rsync -av --no-p --no-o --no-g --chown=root:root --exclude '.git' --exclude '.vera' --exclude '.vera.lock' --exclude '.bare' --exclude '.DS_Store' --exclude '.flox/' --exclude 'node_modules/' --exclude 'out/' --exclude 'dist/' --exclude 'release/' --exclude 'data/' --exclude 'report-html-files/' --exclude 'report.html' /mnt/cow/workspace/typescript/CompareAxeRunners/ /mnt/root/workspace/CompareAxeRunners/
