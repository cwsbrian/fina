# Store release automation

Fina uses one release-note source for both stores:

`patch-notes/<app-version>.md` → `## App Store — What’s New`

Keep that section at 500 characters or fewer. The release commands use the section exactly as written for both Apple App Store and Google Play.

## Production workflow

Merge the intended `apps/mobile/app.json` version and its matching `patch-notes/<version>.md` into `main`. In GitHub, open **Actions → Mobile production release → Run workflow**, select `main`, enter the version, and choose **both**, **ios**, or **android**. The workflow validates the notes, typechecks mobile and API, and waits for the production API to pass its health and native connection checks.

The workflow uses the EAS production profiles and remote build numbers. It submits the exact iOS build to TestFlight, waits for processing, and uses Fastlane to submit that build to App Review with automatic release after approval. It submits Android to Google Play production and applies the notes to the exact version code. Build and submission completion are separate from store approval and availability.

Select **Dry run** to validate without store credentials or EAS builds. To resume a release, run the same version and select the platform that needs retrying. The workflow reuses matching finished builds and submissions. If one is still active, retry after it finishes. Changes to the mobile release inputs after the version was prepared require a new version. This workflow and a local store release should never run for the same version at the same time.

### GitHub and EAS setup

Restrict the `mobile-production` GitHub environment to `main`. Configure the Expo token and the secrets for the stores you select.

| Secret | Access required |
| --- | --- |
| `EXPO_TOKEN` | Expo token with permission to build and submit for `cwsbrian/fina` |
| `FINA_ASC_KEY_P8`, `FINA_ASC_KEY_ID`, `FINA_ASC_ISSUER_ID` | App Store Connect team API key with App Manager or Admin access for Fina |
| `FINA_GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Google Play service account with the Android Publisher API enabled and production release access for `com.withfina.app` |

In Expo, configure the existing iOS distribution certificate and provisioning profile, Android upload keystore, App Store Connect submission key, and Google Play service account for the production profiles. GitHub uses the Apple and Google secrets for App Review and release notes. EAS uses its configured credentials for signing and uploads.

## Credentials

For local releases, credentials stay outside the repository:

- Apple App Store Connect API key: `~/.config/fina/apple/AuthKey_ZH5Y96UGRV.p8`
- Google Play service account: `~/.config/fina/google-play-service-account.json`
- Apple Issuer ID: `FINA_ASC_ISSUER_ID` or the existing `APPLE_ASC_ISSUER_ID` in the root `.env`

Local credential directories should use mode `700`; private key files should use mode `600`.

## Validate release notes

```bash
pnpm release:notes:validate
```

## Release both stores

Validate the shared notes, then build and submit iOS and Android in sequence:

```bash
pnpm release
```

If either platform fails, the command stops without starting the next platform.

## Google Play

Build locally, submit to production, and update the production release notes:

```bash
pnpm release:android
```

Update only the notes for the latest production release:

```bash
pnpm notes:android
```

## Apple App Store

Submit the latest processed TestFlight build for App Review. Apple will release it automatically after approval:

```bash
pnpm review:ios
```

Build the IPA locally, upload it, submit it for review, and release automatically after approval:

```bash
pnpm release:ios
```

Upload an existing IPA to TestFlight without submitting it for App Review:

```bash
pnpm submit:ios
```

## Normal release checklist

1. Update `apps/mobile/app.json` with the new version.
2. Create `patch-notes/<version>.md` and update `## App Store — What’s New`.
3. Run `pnpm release:notes:validate`.
4. Run the platform release command.
5. Monitor Google Play review and App Store review status.

Store listing metadata, screenshots, privacy answers, review contact information, and demo credentials remain in the store dashboards and are reused. Update them whenever the app behavior or store requirements change.
