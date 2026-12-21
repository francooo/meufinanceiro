# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/ before writing any code.

## Building the APK

The APK is built by GitHub Actions (`.github/workflows/android-apk.yml`, run by hand) with `eas build --local`, which runs on the GitHub runner and uses no Expo build credits. EAS supplies the app's signing key during the build; the only repository secret is `EXPO_TOKEN`.

- Adding a native dependency requires a new APK. Raise `expo.version` in `app.json`; the runtime version follows it (`policy: appVersion`).
- An OTA update (`eas update --branch preview`) only reaches phones whose APK has the same runtime. Never publish JS that needs a new native module to a runtime whose APK lacks it.
- The `preview` profile has `autoIncrement`: each build raises the versionCode stored in Expo, so Android accepts the install over the old APK.
