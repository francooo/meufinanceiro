# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/ before writing any code.

## Building the APK

The APK is built by GitHub Actions (`.github/workflows/android-apk.yml`, run by hand), not by `eas build`. It is re-signed with the app's own keystore (from `eas credentials`, kept in repository secrets), so it installs over the current app.

- Adding a native dependency requires a new APK. Raise `expo.version` in `app.json`; the runtime version follows it (`policy: appVersion`).
- An OTA update (`eas update --branch preview`) only reaches phones whose APK has the same runtime. Never publish JS that needs a new native module to a runtime whose APK lacks it.
- Each run needs a `version_code` larger than the one on the installed APK, or Android refuses the install.
