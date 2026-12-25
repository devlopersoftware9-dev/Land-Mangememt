#!/usr/bin/env bash
# Builds the signed APK from open-source parts only (no Android SDK needed): JDK 17+, curl, unzip, zip.
#   KEY_FILE=/path/key.p12 KEY_PASS=... VERSION=2 ./build.sh   ->  build/royal-city.apk
# VERSION must go up by one for every APK given to users. Always sign with the same
# key, or phones refuse the update.
set -euo pipefail
cd "$(dirname "$0")"
: "${KEY_FILE:?set KEY_FILE}" "${KEY_PASS:?set KEY_PASS}" "${VERSION:?set VERSION (1, 2, 3 ...)}"
export KEY_PASS
JDK=$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")
G=https://dl.google.com/dl/android/maven2 C=https://repo1.maven.org/maven2 L=build/lib
rm -rf build/out; mkdir -p "$L" build/out/{classes,dex,webkit}
get() { [ -s "$L/$1" ] || { curl -fsSL --retry 3 -o "$L/$1.part" "$2"; mv "$L/$1.part" "$L/$1"; }; }
get android.jar "$C/org/robolectric/android-all/15-robolectric-14663667/android-all-15-robolectric-14663667.jar"
get aapt2.jar   "$G/com/android/tools/build/aapt2/9.5.3-16666295/aapt2-9.5.3-16666295-linux.jar"
get r8.jar      "$G/com/android/tools/r8/9.6.3/r8-9.6.3.jar"
get apksig.jar  "$G/com/android/tools/build/apksig/9.5.3/apksig-9.5.3.jar"
get webkit.aar  "$G/androidx/webkit/webkit/1.12.1/webkit-1.12.1.aar"
get annotation.jar "$G/androidx/annotation/annotation-jvm/1.8.1/annotation-jvm-1.8.1.jar"
sha256sum -c --quiet tools/libs.sha256
unzip -qo "$L/aapt2.jar" aapt2 -d "$L"; chmod +x "$L/aapt2"
unzip -qo "$L/webkit.aar" -d build/out/webkit

"$L/aapt2" compile --dir res -o build/out/res.zip
"$L/aapt2" link -I "$L/android.jar" --manifest AndroidManifest.xml -A assets --java build/out/gen \
  --min-sdk-version 23 --target-sdk-version 34 --version-code "$VERSION" --version-name "1.$VERSION" \
  -o build/out/app.apk build/out/res.zip
javac -nowarn -Xlint:-options --release 8 -encoding UTF-8 \
  -cp "$L/android.jar:build/out/webkit/classes.jar:$L/annotation.jar" -d build/out/classes \
  $(find src build/out/gen -name '*.java')
java -cp "$L/r8.jar" com.android.tools.r8.R8 --release --min-api 23 --lib "$L/android.jar" --lib "$JDK" --pg-conf tools/keep.pro \
  --pg-conf build/out/webkit/proguard.txt --output build/out/dex \
  $(find build/out/classes -name '*.class') build/out/webkit/classes.jar "$L/annotation.jar"
(cd build/out/dex && zip -q ../app.apk classes.dex)
java -cp "$L/apksig.jar" tools/Sign.java build/out/app.apk build/royal-city.apk "$KEY_FILE"
ls -l build/royal-city.apk
