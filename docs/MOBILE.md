# tasks mobile: the Android app

The app is a small Tauri shell (`mobile/`) around the [phone page](https://github.com/WKDSteve/tasks-mobile) (its build
`--mode shell`, the commit in `mobile/mobile.lock`). The page reaches the network nowhere itself: the shell holds the
way to the hub, the device keys (Android Keystore) and the session, and the page asks it. It pairs with `tasks-hub` over
Tailscale, shows *Today* and the other lists the page has, and keeps no answer on the phone. It has no photos, voice
notes, push messages or self-update yet. The app id is `io.github.wkdsteve.tasks`, so it installs beside testing mobil.
The page in the browser (`/m/`, see the README) is unchanged and keeps working.

## Build, sign and publish

GitHub does it: the workflow `android-dev` runs after every green CI run on `main` that changed something that lands in
the app (`mobile/` with `mobile.lock`, `tools/build-mobile.py`) and puts the APK, `android.json` and
`SHA256SUMS-android` on the pre-release `android-dev` (never the latest release), never on an older commit than the
published one. By hand: `gh workflow run android-dev -f force=true`. The page is the commit of `mobile/mobile.lock`: a
change in tasks-mobile reaches the phone when that pin is moved here.

The development key lies in the environment `android-dev` of the repository (branch `main` only) and is not the key of
a later release; it was made once with `ci-kit/new-android-dev-key.ps1` of appkit, whose README lists the four jobs and
their rights. An app installed with another key has to be uninstalled once and paired again; changes that were still
waiting on the phone are lost with it.

### On the private machine

With the Android SDK, NDK, JDK and `cargo tauri` that are there already, a package that stays on the machine:

```powershell
pwsh scripts\android-sign-and-upload.ps1
```

It builds the tip of `origin/main` in a temporary worktree and leaves the signed APK in `%TEMP%\tasks-android-dev`
(`-Upload` is switched off). The build needs about 6 GB of free space below `%TEMP%` for a while. The hosted `ci` does
not build the app (its host tests are `cargo test` in `mobile/`, the signing script's refusals
`pwsh scripts\test-android-sign.ps1`).

The keystore of this script is a file outside every repository. Its path is `-Keystore`, else
`TASKS_ANDROID_DEV_KEYSTORE`, else `TESTING_ANDROID_DEV_KEYSTORE` (alias `testing-dev`). Its password is asked for
when the APK is signed and written nowhere. `TASKS_ANDROID_DEV_CERT_SHA256` (else `TESTING_ANDROID_DEV_CERT_SHA256`)
makes another certificate an error.

## Install on the phone

1. Tailscale is on on the phone and on the PC, and the hub runs with its tailnet name (see the README, "The phone
   page").
2. On the phone open `https://github.com/WKDSteve/tasks-desktop/releases/tag/android-dev`, load the `.apk` and open it.
   Android asks once to let the browser install apps. With a cable: `adb install -r <file>.apk`.
3. On the PC run `tasks-desktop open --phone`. A QR code appears, valid for 60 seconds.
4. In the app tap *Scan the QR code* and scan it. Away from the PC, copy the pairing link to the phone's clipboard
   and tap *Paste the link* instead. With a screen lock the phone can also confirm a start; without one it only reads
   and writes what its level allows (`tasks-desktop devices`).

What the app keeps belongs to one PC. Paired with another one, it shows none of it and sends nothing of it there;
changes that were still waiting are listed and stay until that PC is paired again, or until you discard them.

To unpair, use *Disconnect and delete the data* in the app, or `tasks-desktop devices revoke <id>` on the PC.
