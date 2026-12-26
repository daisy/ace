#!/bin/sh

#env
#NODE_OPTIONS_BACKUP=$NODE_OPTIONS
#unset NODE_OPTIONS

# su -c 'export PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true ; export PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium ; apt-get update -y ; apt-get upgrade -y ; apt-get install xauth xvfb libnotify4 libdrm2 libgbm1 libx11-xcb1 libxcb-dri3-0 libxtst6 libnss3 libatk-bridge2.0-0 libgtk-3-0 libxss1 libasound2 chromium -yq --no-install-suggests --no-install-recommends ; apt-get clean ; rm -rf /var/lib/apt/lists/* /var/cache/apt/* ; ls -als /usr/bin/chrom*'

# export DBUS_SYSTEM_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS ;

# unset DBUS_SESSION_BUS_ADDRESS
# unset DBUS_SYSTEM_BUS_ADDRESS
# dbus-run-session -- bash -c 'export DBUS_SYSTEM_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS ; NODE_OPTIONS_BACKUP=$NODE_OPTIONS ; unset NODE_OPTIONS ; env ; xvfb-run --auto-servernum ./node_modules/electron/dist/electron --no-sandbox --disable-gpu --version ; xvfb-run --auto-servernum ./node_modules/electron/dist/electron --no-sandbox --disable-gpu --abi ; xvfb-run --auto-servernum ./node_modules/.bin/ace-electron --no-sandbox --disable-gpu --headless --help ; NODE_OPTIONS=$NODE_OPTIONS_BACKUP ; env | grep -i OPTIONS'

# ./node_modules/electron/dist/electron --no-sandbox --version
# ./node_modules/electron/dist/electron --no-sandbox --abi
# ./node_modules/.bin/ace-electron --no-sandbox --headless --help

rm -rf ./CompareAxeRunners

echo "ElectronAxeRunner ..."
#node node_modules/electron/cli.js ./packages/ace-axe-runner-electron/out/src/cli.js
#node ./packages/ace-axe-runner-electron/bin/ace.js
#node ./packages/ace/bin/ace-electron.js

# defaults: ACE_TIMEOUT_INITIAL=5000 ACE_TIMEOUT_EXTENSION=240000
# ACE_TIMEOUT_INITIAL ==> load and Axe
# ACE_TIMEOUT_EXTENSION ==> Axe...
# -T/--timeout 100 means 100 milliseconds over the initial 5 seconds for Axe to do its job
# --no-sandbox --disable-gpu --headless --js-flags="--max-old-space-size=4096"
#DEBUG=*
#ACE_PERF=1 node ./packages/ace/bin/ace-electron.js -T 100 -l en -f -s -o -V ./CompareAxeRunners/ElectronAxeRunner "$1"
#--no-sandbox --disable-gpu --headless --js-flags="--max-old-space-size=4096"
#xvfb-run --auto-servernum
#dbus-run-session -- zsh -c '
export DBUS_SYSTEM_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS
ACE_PERF=1 node ./packages/ace/bin/ace-electron.js -T 100 -l en -f -s -o ./CompareAxeRunners/ElectronAxeRunner "$1"

echo "PuppeteerAxeRunner ..."

# export CHROME_BIN=$(which chrome)
# echo $CHROME_BIN
#export PUPPETEER_EXECUTABLE_PATH=$(which chrome)
#echo $PUPPETEER_EXECUTABLE_PATH

# defaults: ACE_TIMEOUT_INITIAL=5000 ACE_TIMEOUT_EXTENSION=240000
# ACE_TIMEOUT_INITIAL ==> load
# ACE_TIMEOUT_EXTENSION ==> Axe...
# -T/--timeout 5100 means 5 seconds and 100 milliseconds for Axe to do its job
#DEBUG=*
ACE_PERF=1 node ./packages/ace-cli/bin/ace.js -T 5100 -l en -f -s -o ./CompareAxeRunners/PuppeteerAxeRunner "$1"

node ./scripts/normalise_report_json.js ./CompareAxeRunners/PuppeteerAxeRunner/report.json
node ./scripts/normalise_report_json.js ./CompareAxeRunners/ElectronAxeRunner/report.json

echo "Report difference:"

diff -u <(jq -S . ./CompareAxeRunners/PuppeteerAxeRunner/report_normalised.json) <(jq -S . ./CompareAxeRunners/ElectronAxeRunner/report_normalised.json)

#node node_modules/json-diff/bin/json-diff.js ./CompareAxeRunners/PuppeteerAxeRunner/report_normalised.json ./CompareAxeRunners/ElectronAxeRunner/report_normalised.json

#NODE_OPTIONS=$NODE_OPTIONS_BACKUP
#env | grep -i OPTIONS
