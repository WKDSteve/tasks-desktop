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

Invoke-Case '-Upload is switched off and names the workflow' @{} @('-Upload') 'gh workflow run android-dev'

if ($failed) { Write-Line "$failed failed"; exit 1 }
