#!/bin/sh

# Used via `dbus-run-session --dbus-daemon=...`. The session bus daemon and the
# services it activates (e.g. org.a11y.Bus / at-spi) inherit these descriptors,
# so discarding them keeps headless test output free of dbus-daemon noise.

exec dbus-daemon "$@" </dev/null >/dev/null 2>&1
