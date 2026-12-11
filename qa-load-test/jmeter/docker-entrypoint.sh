#!/bin/sh
# Közös indulási időpontig vár (START_AT, UTC ISO-8601, pl. 2026-12-11T12:30:00Z),
# majd nem-GUI módban lefuttatja a teszttervet. Eredmény: /results/<LOCATION>.jtl
set -e

LOCATION="${LOCATION:-$(hostname)}"
PLAN="${PLAN:-carpool-load-v2.jmx}"
THREADS="${THREADS:-10}"
LOGGED_THREADS="${LOGGED_THREADS:-2}"
RAMP="${RAMP:-30}"
DURATION="${DURATION:-180}"

if [ ! -f "/test/$PLAN" ]; then
  echo "HIBA: /test/$PLAN nem található (a jmeter mappát kell /test-re csatolni)." >&2
  exit 1
fi
if [ "$LOGGED_THREADS" != "0" ] && [ ! -s /test/users.csv ]; then
  echo "Figyelem: nincs users.csv, a belépett felhasználós szálcsoport kikapcsolva."
  LOGGED_THREADS=0
fi

if [ -n "$START_AT" ]; then
  target=$(date -u -d "$START_AT" +%s)
  now=$(date -u +%s)
  wait=$((target - now))
  if [ "$wait" -gt 0 ]; then
    echo "[$LOCATION] Várakozás a közös indulásig: $START_AT ($wait s)"
    sleep "$wait"
  else
    echo "[$LOCATION] A közös indulási idő már elmúlt ($((-wait)) s), azonnal indulok."
  fi
fi

mkdir -p /results
echo "[$LOCATION] Indulás $(date -u +%Y-%m-%dT%H:%M:%SZ): THREADS=$THREADS LOGGED_THREADS=$LOGGED_THREADS RAMP=$RAMP DURATION=$DURATION"
exec jmeter -n -t "/test/$PLAN" \
  -JTHREADS="$THREADS" -JLOGGED_THREADS="$LOGGED_THREADS" -JBOOKING_THREADS=0 \
  -JRAMP="$RAMP" -JDURATION="$DURATION" \
  -l "/results/$LOCATION.jtl" -j "/results/$LOCATION.log" "$@"
