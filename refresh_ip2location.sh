#!/bin/bash
# Download IP2Location LITE databases and the IANA IPv4 address space.
# Each file is (re)downloaded when missing or older than 2 days.
set -e

cd "$(dirname "$0")"
echo "Refreshing data in: $PWD"

if [ -z "$IP2LOCATION_TOKEN" ]; then
   echo "IP2LOCATION_TOKEN is not set (create a .env file or set it in the environment)" && exit 1
fi

needs_refresh() {
  [ ! -f "$1" ] || [ -n "$(find "$1" -mtime +2 -print)" ]
}

refresh_ip2location() {
  local file=$1 code=$2
  if needs_refresh "$file"; then
    echo "Downloading $file"
    wget -q -O "$file.tmp" "https://www.ip2location.com/download/?token=${IP2LOCATION_TOKEN}&file=${code}"
    unzip -o "$file.tmp"
    mv "$file.tmp" "$file"
  else
    echo "$file is less than 2 days old, skipping"
  fi
}

refresh_ip2location db1lite.zip DB1LITE
refresh_ip2location DBASNLITE.zip DBASNLITE

FILE=ipv4-address-space.csv
if needs_refresh "$FILE"; then
  echo "Downloading $FILE"
  wget -q -O "$FILE.tmp" https://www.iana.org/assignments/ipv4-address-space/ipv4-address-space.csv
  mv "$FILE.tmp" "$FILE"
  cp -f "$FILE" build-tiles/ipv4-address-space.csv
else
  echo "$FILE is less than 2 days old, skipping"
fi
