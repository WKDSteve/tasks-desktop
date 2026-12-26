**This is not a release.** It is the newest state of `main`, rebuilt after every green CI run and replaced each time. Nothing here is signed or tested by hand; use a release for anything that matters.

**Windows** (x86-64), **Linux** (x86-64) and **macOS** (Apple silicon: built and installed by the CI, never started on a real Mac). The files of this page are public: no GitHub login is needed.

**Linux and macOS:** install for the current user (no root; the script picks the archive of your system, checks it against `SHA256SUMS` and runs `tasks-hub install`):

```
curl -fsSL https://github.com/WKDSteve/tasks-desktop/releases/download/latest/install.sh | sh
```

Run it again to update. `uninstall.sh` removes it again. The archives are `tasks-hub-x86_64-unknown-linux-gnu.tar.gz` and `tasks-hub-aarch64-apple-darwin.tar.gz` (the program, its LICENSE and the third-party notices of the page); on macOS an archive downloaded by a browser is quarantined, the script's own download is not. These programs carry their engine: see the last paragraph.

**Windows:** download, check, install; nothing runs a script from the internet. For the current user, no administrator rights, in your own PowerShell (not elevated):

1. Download `tasks-hub-windows-x86_64.exe` and `SHA256SUMS` from this page in the browser. The browser marks both as coming from the internet, so Windows checks them as any download.
2. Check the file in a PowerShell session in the download folder (a wrong or missing checksum says WRONG):

   ```powershell
   $f = 'tasks-hub-windows-x86_64.exe'; if ((Get-Content .\SHA256SUMS) -match "^$((Get-FileHash .\$f).Hash)\s+\*?$f$") { 'checksum ok' } else { 'checksum WRONG: delete the file' }
   ```

3. Install it from there: `& .\tasks-hub-windows-x86_64.exe install` (`install --shortcut` adds a link on the desktop).

With the GitHub CLI, check the attestation too: `gh attestation verify .\tasks-hub-windows-x86_64.exe -R WKDSteve/tasks-desktop`. The Options menu of the page registers the hub with your login, if you want that. To update, install the newer build the same way.

A double click on the file starts the hub in the background and opens the browser (a second click finds the running hub). Windows SmartScreen warns about an unsigned program: "More info", then "Run anyway". `tasks-hub uninstall` or `uninstall.ps1` removes it again; `SHA256SUMS` holds the checksums of all files.

Every program carries its engine (Neovim, cut down, with `tasks.nvim` and `lib.nvim`), so Neovim and checkouts are not needed; what you set by hand (`TASKS_ENGINE_DIR`, `LIB_NVIM_DIR`, the settings file) goes first. Your vault is set with `TASKS_VAULT`. `tasks-hub --version` names the commit this file was built from; `tasks-hub stop` ends the hub.
