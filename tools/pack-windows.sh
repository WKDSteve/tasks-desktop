#!/bin/sh
# Pack the Windows program the way a release offers it:
#
#   sh tools/pack-windows.sh PATH/TO/tasks-hub.exe VERSION
#
# makes dist/tasks-hub-VERSION-x86_64-pc-windows-msvc.zip with the program, the licence and the notices of the code it
# embeds, and prints that path. release.yml and ci.yml both take it, so the CI installs the same archive a release has.
set -eu
if [ $# -ne 2 ]; then
    echo "usage: pack-windows.sh PATH/TO/tasks-hub.exe VERSION" >&2
    exit 2
fi
cd "$(dirname "$0")/.."
archive="dist/tasks-hub-$2-x86_64-pc-windows-msvc.zip"
rm -rf stage "$archive"
mkdir -p stage dist
cp "$1" stage/tasks-hub.exe
cp LICENSE stage/
cp ui/node_modules/appkit-ui/THIRD_PARTY_NOTICES.md stage/
(cd stage && 7z a -tzip "../$archive" . >/dev/null)
rm -rf stage
echo "$archive"
