#!/bin/bash
# Download IP2Location LITE databases, the IANA IPv4 address space and the
# NRO delegated stats. Each file is (re)downloaded when missing or older than
# 2 days. A failed download keeps the current file and is reported; the script
# then exits with an error, after trying every source.
# IP2Location allows 5 downloads per file and per 24 hours: after a failure, the
# file is not tried again for 12 hours (deploys run this script too).
# Downloaded files keep their download date (not the server's), so that "older
# than 2 days" means "downloaded more than 2 days ago".
set -u

cd "$(dirname "$0")"
echo "Refreshing data in: $PWD"

if [ -z "${IP2LOCATION_TOKEN:-}" ]; then
   echo "IP2LOCATION_TOKEN is not set (create a .env file or set it in the environment)" && exit 1
fi

FAILED=0

needs_refresh() {
  [ ! -f "$1" ] || [ -n "$(find "$1" -mtime +2 -print)" ]
}

# report a failed download, show what the server answered, keep the current file
fail() {
  local name=$1 tmp=$2
  echo "ERROR: could not refresh $name, keeping the current data"
  if [ -s "$tmp" ]; then
    echo "Server answer: $(head -c 300 "$tmp" | tr -c '[:print:]' ' ')"
  fi
  rm -f "$tmp"
  FAILED=1
}

# a failed IP2Location download, less than 12 hours ago
failed_recently() {
  [ -f "$1.failed" ] && [ -n "$(find "$1.failed" -mmin -720 -print)" ]
}

refresh_ip2location() {
  local file=$1 code=$2
  if needs_refresh "$file" && failed_recently "$file"; then
    echo "$file: last download failed less than 12 hours ago, not retrying yet"
    FAILED=1
  elif needs_refresh "$file"; then
    echo "Downloading $file"
    if wget -q --no-use-server-timestamps -O "$file.tmp" "https://www.ip2location.com/download/?token=${IP2LOCATION_TOKEN}&file=${code}" \
        && unzip -tq "$file.tmp" > /dev/null 2>&1 && unzip -oq "$file.tmp"; then
      mv "$file.tmp" "$file"
      rm -f "$file.failed"
    else
      fail "$file" "$file.tmp"
      touch "$file.failed"
    fi
  else
    echo "$file is less than 2 days old, skipping"
  fi
}

refresh_ip2location db1lite.zip DB1LITE
refresh_ip2location DBASNLITE.zip DBASNLITE

FILE=ipv4-address-space.csv
if needs_refresh "$FILE"; then
  echo "Downloading $FILE"
  if wget -q --no-use-server-timestamps -O "$FILE.tmp" https://www.iana.org/assignments/ipv4-address-space/ipv4-address-space.csv \
      && head -1 "$FILE.tmp" | grep -q '^Prefix,'; then
    mv "$FILE.tmp" "$FILE"
    cp -f "$FILE" build-tiles/ipv4-address-space.csv
  else
    fail "$FILE" "$FILE.tmp"
  fi
else
  echo "$FILE is less than 2 days old, skipping"
fi

# Registry of each IPv4 range (follows transfers between RIRs), ipv4 lines only
FILE=nro-ipv4.txt
if needs_refresh "$FILE"; then
  echo "Downloading NRO delegated stats"
  if wget -q --no-use-server-timestamps -O nro-delegated-stats.tmp https://ftp.ripe.net/pub/stats/ripencc/nro-stats/latest/nro-delegated-stats \
      && awk -F'|' '$3 == "ipv4"' nro-delegated-stats.tmp > "$FILE.tmp" && [ -s "$FILE.tmp" ]; then
    mv "$FILE.tmp" "$FILE"
  else
    fail "$FILE" "$FILE.tmp"
  fi
  rm -f nro-delegated-stats.tmp
else
  echo "$FILE is less than 2 days old, skipping"
fi

exit $FAILED
