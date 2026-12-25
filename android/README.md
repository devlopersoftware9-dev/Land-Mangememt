# Royal City – Android app

A small Android shell (Android 6 and newer) around the live Land Management web app. Users log in
with the e-mail and password an admin made for them in Settings → Users. Changes to the web app show
up in the phone app by themselves; a new APK is needed only when something in this folder changes, or
when the web app's `/exec` address changes (`app_url` in `res/values/strings.xml`).

- `src/…/MainActivity.java` – the screen, pop-up windows, printing, saving to Downloads, file picking
- `assets/bridge.js` – sends `window.print()` and file downloads from the web page to the app
- `build.sh` – builds and signs `build/royal-city.apk`: `KEY_FILE=key.p12 KEY_PASS=… VERSION=2 ./build.sh`

`VERSION` goes up by one for each APK given out. The signing key is **not** in this repository. Every
update must be signed with the same key, or phones refuse to install it over the old one.

`release/royal-city.apk` is the last APK given to users.

Tests: `node test/bridge.test.js` (needs Playwright), and `test/MainActivityTest.java` with Robolectric 4.16.
