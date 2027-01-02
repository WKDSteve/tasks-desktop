<#
.SYNOPSIS
Test of the refusals of android-sign-and-upload.ps1: what it does before it touches a key or builds anything.

.DESCRIPTION
No key is made and none is opened: every case ends before the Android tools are looked for. The variables that name
the development key are cleared in the child processes. Needs pwsh 7.
#>
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-Line([string]$Message) { [Console]::Out.WriteLine($Message) }
$script = Join-Path $PSScriptRoot 'android-sign-and-upload.ps1'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$failed = 0

# The script in a child process whose environment is what the case sets; the key variables are always cleared first.
function Invoke-Case([string]$Name, [hashtable]$Env, [string[]]$Arguments, [string]$Expected) {
  $all = @{
    TASKS_ANDROID_DEV_KEYSTORE = $null; TESTING_ANDROID_DEV_KEYSTORE = $null
    NVIM_MACHINE_ROLE = $null
  }
  foreach ($k in $Env.Keys) { $all[$k] = $Env[$k] }
  $old = @{}
  foreach ($k in $all.Keys) { $old[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $all[$k]) }
  try {
    $out = & pwsh -NoProfile -File $script @Arguments 2>&1 | Out-String
    $code = $LASTEXITCODE
  } finally {
    foreach ($k in $old.Keys) { [Environment]::SetEnvironmentVariable($k, $old[$k]) }
  }
  if ($code -eq 2 -and $out -match [regex]::Escape($Expected)) { Write-Line "ok   $Name" }
  else { Write-Line "FAIL $Name (exit $code): $($out.Trim())"; $script:failed++ }
}

Invoke-Case 'the workstation never signs' @{ NVIM_MACHINE_ROLE = 'workstation' } @() 'this is the workstation'
Invoke-Case 'an unknown machine asks first' @{ NVIM_MACHINE_ROLE = 'laptop' } @() 'not a known machine'
Invoke-Case 'without a keystore nothing starts' @{} @() 'no keystore'
Invoke-Case 'a keystore that is not there is named' @{} @('-Keystore', (Join-Path $repo 'no-such.jks')) 'does not exist'
Invoke-Case 'a keystore inside the repository is refused' @{} @('-Keystore', (Join-Path $repo 'Cargo.toml')) 'lies inside this repository'
Invoke-Case 'the variable of the app names the keystore' @{ TASKS_ANDROID_DEV_KEYSTORE = (Join-Path $repo 'Cargo.toml') } @() 'lies inside this repository'
Invoke-Case 'else the shared one does' @{ TESTING_ANDROID_DEV_KEYSTORE = (Join-Path $repo 'Cargo.toml') } @() 'lies inside this repository'

# -Upload with the short id of a commit: GitHub finds its runs by the full id only, as the fake `gh` here does. The run
# ends at the APK that is not there, so nothing is signed or published.
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not (Get-ChildItem -Path (Join-Path $sdk 'build-tools\*\apksigner.bat') -ErrorAction SilentlyContinue)) {
  Write-Line 'n/a  -Upload with a short commit id: no Android build-tools on this machine'
} else {
  $work = Join-Path ([IO.Path]::GetTempPath()) ('tasks-sign-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
  $tiny = Join-Path $work 'repo'
  $fake = Join-Path $work 'bin'
  $null = New-Item -ItemType Directory -Force (Join-Path $tiny 'scripts'), $fake
  try {
    Copy-Item -LiteralPath $script -Destination (Join-Path $tiny 'scripts')
    Set-Content -LiteralPath (Join-Path $work 'no.jks') -Value 'not a keystore'
    Set-Content -LiteralPath (Join-Path $fake 'gh.ps1') -Value @'
switch ("$($args[0]) $($args[1])") {
  'run list' { if ("$args " -match '--commit [0-9a-f]{40} ') { '[{"status":"completed","conclusion":"success"}]' } else { '[]' } }
  'release view' { 'release not found'; exit 1 }
}
exit 0
'@
    & git -C $tiny init -q -b main
    $tree = (& git -C $tiny write-tree).Trim()
    $commit = (& git -C $tiny -c user.name=t -c user.email=t@example.invalid commit-tree $tree -m 'fake').Trim()
    & git -C $tiny update-ref refs/heads/main $commit
    & git -C $tiny remote add origin $tiny
    $script = Join-Path $tiny 'scripts\android-sign-and-upload.ps1'
    Invoke-Case '-Upload with the short id of a commit finds its green CI' @{ PATH = "$fake;$env:PATH" } `
      @('-Keystore', (Join-Path $work 'no.jks'), '-Apk', (Join-Path $work 'none.apk'), '-Sha', $commit.Substring(0, 7), '-OutDir', (Join-Path $work 'out'), '-Upload') `
      "none.apk' does not exist"
  } finally { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}

if ($failed) { Write-Line "$failed failed"; exit 1 }
