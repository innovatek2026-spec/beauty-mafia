#!/usr/bin/env bash
# Run once after `npx cap add android` (CI does it on every build): app icon, permissions and the
# background-runner library path. Safe to run more than once.
set -euo pipefail
cd "$(dirname "$0")/.."
ICON="../src/app/icon.png"
RES="android/app/src/main/res"

# 1. Icons from the site's icon (src/app/icon.png, 512x512).
if command -v convert >/dev/null 2>&1; then
  for pair in mdpi:48:108 hdpi:72:162 xhdpi:96:216 xxhdpi:144:324 xxxhdpi:192:432; do
    IFS=: read -r density size fg <<<"$pair"
    dir="$RES/mipmap-$density"; mkdir -p "$dir"
    convert "$ICON" -resize "${size}x${size}" "$dir/ic_launcher.png"
    convert "$ICON" -resize "${size}x${size}" \( +clone -alpha extract -fill black -colorize 100 -fill white -draw "circle $((size/2)),$((size/2)) $((size/2)),0" \) -alpha off -compose CopyOpacity -composite "$dir/ic_launcher_round.png"
    convert "$ICON" -resize "${fg}x${fg}" "$dir/ic_launcher_foreground.png"
  done
  cat > "$RES/values/ic_launcher_background.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#f8dfe4</color>
</resources>
XML
else
  echo "ImageMagick not found: keeping Capacitor's default icon" >&2
fi

# 2. Permission to show notifications (Android 13+).
MANIFEST="android/app/src/main/AndroidManifest.xml"
grep -q "POST_NOTIFICATIONS" "$MANIFEST" || sed -i 's#<uses-permission android:name="android.permission.INTERNET" />#<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />#' "$MANIFEST"

# 3. @capacitor/background-runner 2.x ships its JS engine as a local .aar the app module must find.
GRADLE="android/app/build.gradle"
grep -q "background-runner/android/src/main/libs" "$GRADLE" || sed -i "s#dirs '../capacitor-cordova-android-plugins/src/main/libs', 'libs'#dirs '../capacitor-cordova-android-plugins/src/main/libs', 'libs'\n        dirs '../../node_modules/@capacitor/background-runner/android/src/main/libs', 'libs'#" "$GRADLE"
grep -n "background-runner" "$GRADLE" || { echo "Could not add the background-runner library path to $GRADLE" >&2; exit 1; }
# 4. Firebase (native push): the app module applies the google-services plugin only when this file exists.
if [ -f google-services.json ]; then
  cp google-services.json android/app/google-services.json
  echo "google-services.json added: native push ON."
else
  rm -f android/app/google-services.json
  echo "No google-services.json: native push OFF (the app keeps its own checks)."
fi
# 5. "venta" cash-register sound (original, synthesized by scripts/make-venta-sound.py) for the
#    "reservas_venta" notification channel, kept even if resource shrinking is ever turned on.
mkdir -p "$RES/raw"
cp res/raw/venta.ogg "$RES/raw/venta.ogg"
cat > "$RES/raw/keep.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools" tools:keep="@raw/venta" />
XML
# Firebase pushes that name no channel (or arrive before the app made it) use this one.
grep -q "default_notification_channel_id" "$MANIFEST" || sed -i 's#</application>#    <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="reservas_venta" />\n    </application>#' "$MANIFEST"
grep -q "reservas_venta" "$MANIFEST" || { echo "Could not add the default notification channel to $MANIFEST" >&2; exit 1; }

# 6. App version (plugins.BeautyMafia.version / versionCode in capacitor.config.json).
VERSION_NAME=$(node -p "require('./capacitor.config.json').plugins.BeautyMafia.version || '1.0'")
VERSION_CODE=$(node -p "require('./capacitor.config.json').plugins.BeautyMafia.versionCode || 1")
sed -i -E "s/versionCode [0-9]+/versionCode $VERSION_CODE/; s/versionName \"[^\"]*\"/versionName \"$VERSION_NAME\"/" "$GRADLE"
grep -n "versionCode\|versionName" "$GRADLE"
# 7. Stable signing key (CI writes signing/beauty-staff.p12 + BM_KEYSTORE_PASSWORD from the secret
#    STAFF_SIGNING_JSON or the workflow input signing_url). Without it: the runner's throwaway debug key.
if [ -f signing/beauty-staff.p12 ] && [ -n "${BM_KEYSTORE_PASSWORD:-}" ]; then
  cat >> "$GRADLE" <<'GRADLE'

// Beauty Mafia Profesionales: stable key for the debug APK (see scripts/prepare-android.sh, step 7).
android {
    signingConfigs {
        bmStable {
            storeFile file("../../signing/beauty-staff.p12")
            storeType "pkcs12"
            storePassword System.getenv("BM_KEYSTORE_PASSWORD")
            keyAlias "beautystaff"
            keyPassword System.getenv("BM_KEYSTORE_PASSWORD")
        }
    }
    buildTypes {
        debug { signingConfig signingConfigs.bmStable }
    }
}
GRADLE
  echo "Signing: stable key (signing/beauty-staff.p12)."
else
  echo "Signing: runner's throwaway debug key."
fi
echo "Android project prepared."
