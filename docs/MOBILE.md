# tasks mobile: the Android app

The app is a small Tauri shell (`mobile/`) around the [phone page](https://github.com/WKDSteve/tasks-mobile) (its build
`--mode shell`, the commit in `mobile/mobile.lock`). Paired, the page reaches the network nowhere itself: the shell holds the
way to the hub, the device keys (Android Keystore) and the session, and the page asks it. It pairs with `tasks-hub` over
Tailscale, shows *Today* and the other lists the page has, and keeps no answer on the phone. It has no photos, voice
notes or push messages yet. The app id is `io.github.wkdsteve.tasks`, so it installs beside testing mobil.
The page in the browser (`/m/`, see the README) is unchanged and keeps working.

## Without a PC: a vault from GitHub

Not paired, the app can load a vault out of a repository on GitHub and show it, to read only. For that the build puts
a second part beside the page (`vault/`: `ui/src/web/phone.ts`, the engine of the web variant and its worker; `pnpm
phone:build` in `ui/`). The engine comes from the checkouts of tasks.nvim and lib.nvim in `REPOS_DIR`, at the
commits of `engine.lock`. It is the one part that reaches the network from the page, and only `api.github.com`
(`connect-src` in `mobile/tauri.conf.json`). The token rests with the shell, sealed by the Keystore (`mobile/src/token.rs`).
Only released areas are downloaded. How to use it: [docs/USAGE.md of tasks-mobile](https://github.com/WKDSteve/tasks-mobile/blob/main/docs/USAGE.md#a-vault-from-github).

## Build, sign and publish

On the private machine only, with the Android SDK, NDK, JDK and `cargo tauri` that are there already. In PowerShell,
from the checkout of the hub:

```powershell
pwsh scripts\android-sign-and-upload.ps1 -Upload
```

It builds the tip of `origin/main` in a temporary worktree, aligns and signs the APK with the development key and puts
it on the pre-release `android-dev` (never the latest release). The commit must be on `origin/main` with a green CI, and
the commit of `mobile/mobile.lock` must be on the `main` of tasks-mobile. Without `-Upload` the signed APK stays in
`%TEMP%\tasks-android-dev` and the commands that would publish it are printed.

The build runs below `%TEMP%` and needs about 6 GB of free space there for a while. The hosted CI does not build the app yet (it has no job with
the Android SDK and NDK); its host tests are `cargo test` in `mobile/`, the signing script's refusals
`pwsh scripts\test-android-sign.ps1`.

### Signing

The keystore is a file outside every repository. Its path is `-Keystore`, else `TASKS_ANDROID_DEV_KEYSTORE`, else
`TESTING_ANDROID_DEV_KEYSTORE` (the two apps share one development key, alias `testing-dev`). Its password is asked for
when the APK is signed and written nowhere. `TASKS_ANDROID_DEV_CERT_SHA256` (else `TESTING_ANDROID_DEV_CERT_SHA256`)
makes another certificate an error.

## Install on the phone

1. Tailscale is on on the phone and on the PC, and the hub runs with its tailnet name (see the README, "The phone
   page").
2. On the phone open `https://github.com/WKDSteve/tasks-desktop/releases/tag/android-dev`, load the `.apk` and open it.
   Android asks once to let the browser install apps. With a cable: `adb install -r <file>.apk`.
3. On the PC run `tasks-desktop open --phone`. A QR code appears, valid for 60 seconds.
   The command ends as soon as the phone is paired.
4. In the app tap *Scan the QR code* and scan it. Away from the PC, copy the pairing link to the phone's clipboard
   and tap *Paste the link* instead. With a screen lock the phone can also confirm a start; without one it only reads
   and writes what its level allows (`tasks-desktop devices`).

What the app keeps belongs to one PC. Paired with another one, it shows none of it and sends nothing of it there;
changes that were still waiting are listed and stay until that PC is paired again, or until you discard them.

## A new version

The app is in no store, so it updates itself from the development build on GitHub (the pre-release `android-dev`). *Update
the app*, under *Options and device* and on the screen of a phone that is not paired, shows the installed version:

1. *Look for a new version* reads the record of the published build. Newer is a higher version code, nothing else.
2. *Load it* fetches the package, with its progress and a way to stop. The first time Android has to allow the app to
   install apps: the app opens that setting, before it loads anything.
3. The app checks that the file is this app, signed with the same key, and the version the record named. Anything else is
   removed and said. It is checked again before it is installed.
4. *Install it* hands it to Android, which asks once more. The pairing and what waits to be sent stay.

Nothing is loaded or installed without a tap. *Look for a new version by itself* is off at first; the app says once that
it exists. Switched on, it looks when you open the app, at most once a day, and only says that there is a new version. A
look is a plain download from github.com by the shell, without any id; GitHub sees the address of the phone, as with every
download. For this the app has the permission `REQUEST_INSTALL_PACKAGES`.

An app from before this function has no such button: install the first build that has it as described above.

## Unpair

To unpair, use *Disconnect and delete the data* in the app, or `tasks-desktop devices revoke <id>` on the PC.
