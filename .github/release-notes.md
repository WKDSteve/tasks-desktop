The hub as a program for Windows, with the interface inside it.

## Install (Windows)

Without administrator rights, for one user, in your own PowerShell (not elevated). Download, check, install; nothing
runs a script from the internet. No GitHub login is needed:

1. Download `tasks-hub-<version>-x86_64-pc-windows-msvc.zip` (the version is the tag without its `v`) and
   `SHA256SUMS` from this page in the browser. The browser marks both as coming from the internet, so Windows
   checks them as any download.
2. Check the zip in a PowerShell session in the download folder (`$f` is the file you downloaded, with the version in
   place of `<version>`; a wrong or missing checksum says WRONG):

   ```powershell
   $f = 'tasks-hub-<version>-x86_64-pc-windows-msvc.zip'; if ((Get-Content .\SHA256SUMS) -match "^$((Get-FileHash .\$f).Hash)\s+\*?$f$") { 'checksum ok' } else { 'checksum WRONG: delete the file' }
   ```

3. Unpack the zip in the Explorer (that keeps the mark on the files), then install from the unpacked folder:
   `& .\tasks-hub.exe install` (`install --shortcut` adds a link on the desktop).

With the GitHub CLI, check the attestation of the file too: `gh attestation verify <file> -R WKDSteve/tasks-desktop`.
The Options menu of the page registers the hub with your login, if you want that. To update, install a newer release
the same way; remove the program with `tasks-hub uninstall` or `uninstall.ps1` (your settings stay unless you add
`-PurgeSettings` to the script; your vault is never touched). The uninstall script comes from `scripts/` at this tag
and is listed in `SHA256SUMS`.

## Files

| System | Archive |
| ------ | ------- |
| Windows (x86-64) | `tasks-hub-<version>-x86_64-pc-windows-msvc.zip` |
| Linux (x86-64) | `tasks-hub-<version>-x86_64-unknown-linux-gnu.tar.gz` |
| macOS (Apple silicon) | `tasks-hub-<version>-aarch64-apple-darwin.tar.gz` |

On Linux and macOS, install for the current user without root (the script picks the archive of your system, checks
it against `SHA256SUMS` and runs `tasks-hub install`); `uninstall.sh` removes it again:

```
curl -fsSL https://github.com/WKDSteve/tasks-desktop/releases/download/{tag}/install.sh | sh
```

`SHA256SUMS` lists the checksum of every file (archive and scripts):

```
sha256sum -c SHA256SUMS --ignore-missing
```

The program is not signed yet: Windows may show SmartScreen for the download ("More info", then "Run anyway").

Every program carries the tasks engine (Neovim, cut down, with `tasks.nvim` and `lib.nvim`), also the Linux and macOS
archives: no Neovim and no checkouts are needed. What you set by hand (`TASKS_ENGINE_DIR`, `LIB_NVIM_DIR`, the settings
file) goes first.
