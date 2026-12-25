<#
.SYNOPSIS
Show that test-install.ps1 goes red on an installer that does not work.

.DESCRIPTION
A check that is always green would let a broken release out. Three archives have to be refused: one whose program is
another program, one that was cut off, and a good one of another version than the release says. Each has to fail for its
own reason, so a check that fails for something else does not count.

.PARAMETER Archive
The .zip of a build that installs (tools/pack-windows.sh).
#>
[CmdletBinding()]
param([Parameter(Mandatory = $true)] [string] $Archive)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Archive = (Resolve-Path -LiteralPath $Archive).Path
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('tasks-desktop-test-install-red-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
$script:failures = 0

function Test-Red([string] $Name, [string] $File, [string[]] $More, [string] $Reason) {
    $shell = (Get-Process -Id $PID).Path
    $said = & $shell -NoProfile -NonInteractive -File (Join-Path $PSScriptRoot 'test-install.ps1') $File @More 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0 -and $said -match [regex]::Escape($Reason)) { Write-Output "ok   red: $Name" }
    else {
        Write-Output "FAIL not red, or for another reason: $Name (exit $LASTEXITCODE, wanted: $Reason)"
        Write-Output $said
        $script:failures++
    }
}

try {
    # A program that starts and is not the hub: its `--version` is an error, as is its `install`.
    $stage = Join-Path $tmp 'stage'
    New-Item -ItemType Directory -Path $stage | Out-Null
    Copy-Item -LiteralPath (Join-Path $env:SystemRoot 'System32\where.exe') -Destination (Join-Path $stage 'tasks-hub.exe')
    $other = Join-Path $tmp 'other.zip'
    Compress-Archive -Path (Join-Path $stage 'tasks-hub.exe') -DestinationPath $other
    Test-Red 'another program under the name of the hub' $other @() 'FAIL install from an archive'

    $cut = Join-Path $tmp 'cut.zip'
    Copy-Item -LiteralPath $Archive -Destination $cut
    $stream = [IO.File]::Open($cut, [IO.FileMode]::Open, [IO.FileAccess]::Write)
    try { $stream.SetLength([long] ($stream.Length / 2)) } finally { $stream.Dispose() }
    Test-Red 'an archive that was cut off' $cut @() 'FAIL install from an archive'

    Test-Red 'another version than the release says' $Archive @('-Version', '99.9.9') 'FAIL it is version 99.9.9'
}
finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force
}
if ($script:failures -ne 0) { exit 1 }
Write-Output 'a broken installer is seen'
