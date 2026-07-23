[CmdletBinding()]
param(
    [string]$ZoteroExe = "",
    [string]$DevRoot = "",
    [string]$SandboxRoot = "",
    [string]$ProfileDir = "",
    [string]$DataDir = "",
    [string]$NormalDb = "",
    [string]$AuditDir = "",
    [switch]$AuditOnly,
    [switch]$ConfirmNormalDb,
    [switch]$SelfTest
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Resolve-ExistingPath {
    param([Parameter(Mandatory = $true)][string]$LiteralPath)

    if (-not (Test-Path -LiteralPath $LiteralPath)) {
        throw "Required path does not exist: $LiteralPath"
    }

    return [System.IO.Path]::GetFullPath(
        (Resolve-Path -LiteralPath $LiteralPath).Path
    )
}

function Resolve-FullPath {
    param([Parameter(Mandatory = $true)][string]$LiteralPath)

    return [System.IO.Path]::GetFullPath($LiteralPath)
}

function Assert-PathUnderRoot {
    param(
        [Parameter(Mandatory = $true)][string]$LiteralPath,
        [Parameter(Mandatory = $true)][string]$RootPath,
        [Parameter(Mandatory = $true)][string]$Label
    )

    $fullPath = Resolve-FullPath -LiteralPath $LiteralPath
    $fullRoot = (Resolve-FullPath -LiteralPath $RootPath).TrimEnd(
        [System.IO.Path]::DirectorySeparatorChar,
        [System.IO.Path]::AltDirectorySeparatorChar
    )
    $rootPrefix = $fullRoot + [System.IO.Path]::DirectorySeparatorChar

    $isRoot = $fullPath.Equals(
        $fullRoot,
        [System.StringComparison]::OrdinalIgnoreCase
    )
    $isChild = $fullPath.StartsWith(
        $rootPrefix,
        [System.StringComparison]::OrdinalIgnoreCase
    )

    if (-not $isRoot -and -not $isChild) {
        throw "$Label must stay under $fullRoot. Received: $fullPath"
    }
}

function Assert-PathOutsideRoot {
    param(
        [Parameter(Mandatory = $true)][string]$LiteralPath,
        [Parameter(Mandatory = $true)][string]$RootPath,
        [Parameter(Mandatory = $true)][string]$Label
    )

    $fullPath = Resolve-FullPath -LiteralPath $LiteralPath
    $fullRoot = (Resolve-FullPath -LiteralPath $RootPath).TrimEnd(
        [System.IO.Path]::DirectorySeparatorChar,
        [System.IO.Path]::AltDirectorySeparatorChar
    )
    $rootPrefix = $fullRoot + [System.IO.Path]::DirectorySeparatorChar

    $isRoot = $fullPath.Equals(
        $fullRoot,
        [System.StringComparison]::OrdinalIgnoreCase
    )
    $isChild = $fullPath.StartsWith(
        $rootPrefix,
        [System.StringComparison]::OrdinalIgnoreCase
    )

    if ($isRoot -or $isChild) {
        throw "$Label must stay outside $fullRoot. Received: $fullPath"
    }
}

function Assert-OnlyExpectedPreference {
    param(
        [Parameter(Mandatory = $true)][string]$PreferenceText,
        [Parameter(Mandatory = $true)][string]$PreferenceName,
        [Parameter(Mandatory = $true)][string]$ExpectedDeclaration
    )

    $namePattern = [Regex]::Escape($PreferenceName)
    $declarationPattern = 'user_pref\s*\(\s*"' + $namePattern + '"\s*,'
    $declarations = @(
        ($PreferenceText -split "\r?\n") |
            Where-Object { $_ -match $declarationPattern } |
            ForEach-Object { $_.Trim() }
    )

    if ($declarations.Count -eq 0) {
        throw "The isolated profile is missing preference: $PreferenceName"
    }

    foreach ($declaration in $declarations) {
        if ($declaration -cne $ExpectedDeclaration) {
            throw "The isolated profile has a conflicting $PreferenceName declaration: $declaration"
        }
    }
}

function Get-FileSnapshot {
    param([Parameter(Mandatory = $true)][string]$LiteralPath)

    $item = Get-Item -LiteralPath $LiteralPath
    $hash = Get-FileHash -LiteralPath $LiteralPath -Algorithm SHA256

    return [ordered]@{
        exists = $true
        path = $item.FullName
        length = [int64]$item.Length
        lastWriteTimeUtc = $item.LastWriteTimeUtc.ToString("o")
        sha256 = $hash.Hash
    }
}

function Get-OptionalFileSnapshot {
    param([Parameter(Mandatory = $true)][string]$LiteralPath)

    $fullPath = Resolve-FullPath -LiteralPath $LiteralPath
    if (-not (Test-Path -LiteralPath $fullPath)) {
        return [ordered]@{
            exists = $false
            path = $fullPath
        }
    }

    return Get-FileSnapshot -LiteralPath $fullPath
}

function Get-DatabaseFamilySnapshot {
    param([Parameter(Mandatory = $true)][string]$DatabasePath)

    return [ordered]@{
        main = Get-FileSnapshot -LiteralPath $DatabasePath
        wal = Get-OptionalFileSnapshot -LiteralPath ($DatabasePath + "-wal")
        shm = Get-OptionalFileSnapshot -LiteralPath ($DatabasePath + "-shm")
    }
}

function Test-SnapshotEqual {
    param(
        [Parameter(Mandatory = $true)]$Before,
        [Parameter(Mandatory = $true)]$After
    )

    $beforeJson = $Before | ConvertTo-Json -Depth 8 -Compress
    $afterJson = $After | ConvertTo-Json -Depth 8 -Compress
    return $beforeJson -ceq $afterJson
}

function Get-IsolatedDatabaseSnapshot {
    param([Parameter(Mandatory = $true)][string]$DatabasePath)

    $nodeCode = @'
const { DatabaseSync } = require("node:sqlite");
const path = process.argv[2];
const db = new DatabaseSync(path, { readOnly: true });
const tableExists = name => Boolean(
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name)
);
const count = name => tableExists(name)
  ? Number(db.prepare(`SELECT COUNT(*) AS count FROM "${name}"`).get().count)
  : null;
const output = {
  items: count("items"),
  collections: count("collections"),
  deletedItems: count("deletedItems")
};
db.close();
process.stdout.write(JSON.stringify(output));
'@

    $encodedNodeCode = [Convert]::ToBase64String(
        [System.Text.Encoding]::UTF8.GetBytes($nodeCode)
    )
    $nodeBootstrap = "eval(Buffer.from(process.argv[1],'base64').toString('utf8'))"
    $raw = & node -e $nodeBootstrap $encodedNodeCode $DatabasePath
    if ($LASTEXITCODE -ne 0) {
        throw "Unable to inspect isolated Zotero database: $DatabasePath"
    }

    $counts = $raw | ConvertFrom-Json
    return [ordered]@{
        file = Get-FileSnapshot -LiteralPath $DatabasePath
        counts = [ordered]@{
            items = $counts.items
            collections = $counts.collections
            deletedItems = $counts.deletedItems
        }
    }
}

function Assert-IsolatedDatabaseEmpty {
    param(
        [Parameter(Mandatory = $true)]$Snapshot,
        [Parameter(Mandatory = $true)][string]$Stage
    )

    foreach ($name in @("items", "collections", "deletedItems")) {
        $value = $Snapshot.counts[$name]
        if ($null -eq $value) {
            throw "Isolated database table is missing at ${Stage}: $name"
        }
        if ([int64]$value -ne 0) {
            throw "Isolated database is not empty at ${Stage}: $name=$value"
        }
    }
}

function Restore-EnvironmentValue {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [AllowNull()][string]$Value
    )

    if ($null -eq $Value) {
        Remove-Item -LiteralPath "Env:$Name" -ErrorAction SilentlyContinue
    }
    else {
        Set-Item -LiteralPath "Env:$Name" -Value $Value
    }
}

if ($SelfTest) {
    $unchangedBefore = [ordered]@{
        main = [ordered]@{ exists = $true; path = "test"; length = 1; lastWriteTimeUtc = "t"; sha256 = "a" }
        wal = [ordered]@{ exists = $false; path = "test-wal" }
        shm = [ordered]@{ exists = $false; path = "test-shm" }
    }
    $unchangedAfter = [ordered]@{
        main = [ordered]@{ exists = $true; path = "test"; length = 1; lastWriteTimeUtc = "t"; sha256 = "a" }
        wal = [ordered]@{ exists = $false; path = "test-wal" }
        shm = [ordered]@{ exists = $false; path = "test-shm" }
    }
    $changedAfter = [ordered]@{
        main = [ordered]@{ exists = $true; path = "test"; length = 1; lastWriteTimeUtc = "t"; sha256 = "b" }
        wal = [ordered]@{ exists = $false; path = "test-wal" }
        shm = [ordered]@{ exists = $false; path = "test-shm" }
    }

    if (-not (Test-SnapshotEqual -Before $unchangedBefore -After $unchangedAfter)) {
        throw "Isolation guard self-test rejected an unchanged snapshot."
    }
    if (Test-SnapshotEqual -Before $unchangedBefore -After $changedAfter) {
        throw "Isolation guard self-test accepted a changed snapshot."
    }

    $testRoot = Resolve-FullPath -LiteralPath (
        Join-Path ([System.IO.Path]::GetTempPath()) "zipp-isolation-self-test"
    )
    $insidePathRejected = $false
    try {
        Assert-PathOutsideRoot `
            -LiteralPath (Join-Path $testRoot "inside\zotero.sqlite") `
            -RootPath $testRoot `
            -Label "SelfTestPath"
    }
    catch {
        $insidePathRejected = $true
    }
    if (-not $insidePathRejected) {
        throw "Isolation guard self-test accepted a protected database under DevRoot."
    }

    [pscustomobject]@{
        status = "PASS"
        unchangedSnapshotAccepted = $true
        changedSnapshotRejected = $true
        protectedDatabaseUnderDevRootRejected = $true
    } | ConvertTo-Json
    exit 0
}

$projectRoot = [System.IO.Path]::GetFullPath(
    (Join-Path $PSScriptRoot "..")
)

if ([string]::IsNullOrWhiteSpace($DevRoot)) {
    $DevRoot = Split-Path -Parent $projectRoot
}
if ([string]::IsNullOrWhiteSpace($SandboxRoot)) {
    $SandboxRoot = Join-Path $DevRoot "zotero-import-preprocessor-test-sandboxes"
}
if ([string]::IsNullOrWhiteSpace($ProfileDir)) {
    $ProfileDir = Join-Path $SandboxRoot "zotero-1.2.1-final-profile"
}
if ([string]::IsNullOrWhiteSpace($DataDir)) {
    $DataDir = Join-Path $SandboxRoot "zotero-1.2.1-final-data"
}
if ([string]::IsNullOrWhiteSpace($NormalDb)) {
    $NormalDb = Join-Path (
        Join-Path $env:USERPROFILE "Zotero"
    ) "zotero.sqlite"
}
if ([string]::IsNullOrWhiteSpace($AuditDir)) {
    $AuditDir = Join-Path $SandboxRoot "runtime-audits\isolation-guard"
}

if ([string]::IsNullOrWhiteSpace($ZoteroExe)) {
    $zoteroCandidates = @()
    if (-not [string]::IsNullOrWhiteSpace($env:ZIPP_ZOTERO_EXE)) {
        $zoteroCandidates += $env:ZIPP_ZOTERO_EXE
    }
    if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
        $zoteroCandidates += Join-Path $env:ProgramFiles "Zotero\zotero.exe"
    }
    $programFilesX86 = [Environment]::GetEnvironmentVariable("ProgramFiles(x86)")
    if (-not [string]::IsNullOrWhiteSpace($programFilesX86)) {
        $zoteroCandidates += Join-Path $programFilesX86 "Zotero\zotero.exe"
    }

    $ZoteroExe = $zoteroCandidates |
        Where-Object { Test-Path -LiteralPath $_ } |
        Select-Object -First 1

    if ([string]::IsNullOrWhiteSpace($ZoteroExe)) {
        throw "Zotero executable was not found. Set ZIPP_ZOTERO_EXE or pass -ZoteroExe."
    }
}

$resolvedDevRoot = Resolve-ExistingPath -LiteralPath $DevRoot
$resolvedZoteroExe = Resolve-ExistingPath -LiteralPath $ZoteroExe
$resolvedSandboxRoot = Resolve-ExistingPath -LiteralPath $SandboxRoot
$resolvedProfileDir = Resolve-ExistingPath -LiteralPath $ProfileDir
$resolvedDataDir = Resolve-ExistingPath -LiteralPath $DataDir
$resolvedNormalDb = Resolve-ExistingPath -LiteralPath $NormalDb
$resolvedAuditDir = Resolve-FullPath -LiteralPath $AuditDir

Assert-PathUnderRoot -LiteralPath $resolvedSandboxRoot -RootPath $resolvedDevRoot -Label "SandboxRoot"
Assert-PathUnderRoot -LiteralPath $resolvedProfileDir -RootPath $resolvedDevRoot -Label "ProfileDir"
Assert-PathUnderRoot -LiteralPath $resolvedDataDir -RootPath $resolvedDevRoot -Label "DataDir"
Assert-PathUnderRoot -LiteralPath $resolvedAuditDir -RootPath $resolvedDevRoot -Label "AuditDir"
Assert-PathOutsideRoot -LiteralPath $resolvedNormalDb -RootPath $resolvedDevRoot -Label "NormalDb"

if (-not [System.IO.Path]::GetFileName($resolvedNormalDb).Equals(
    "zotero.sqlite",
    [System.StringComparison]::OrdinalIgnoreCase
)) {
    throw "NormalDb must point to a file named zotero.sqlite. Received: $resolvedNormalDb"
}

$runningZotero = @(Get-Process -Name "zotero" -ErrorAction SilentlyContinue)
if ($runningZotero.Count -gt 0) {
    $processList = ($runningZotero | ForEach-Object { $_.Id }) -join ", "
    throw "Refusing to start while another Zotero process is running. PIDs: $processList"
}

$preferenceFiles = @(
    (Join-Path $resolvedProfileDir "user.js"),
    (Join-Path $resolvedProfileDir "prefs.js")
) | Where-Object { Test-Path -LiteralPath $_ }

if (@($preferenceFiles).Count -eq 0) {
    throw "The isolated profile has no user.js or prefs.js: $resolvedProfileDir"
}

$preferenceText = ($preferenceFiles | ForEach-Object {
    Get-Content -LiteralPath $_ -Raw
}) -join "`n"

$escapedDataDir = $resolvedDataDir.Replace("\", "\\")
$expectedDataDirPreference = "user_pref(`"extensions.zotero.dataDir`", `"$escapedDataDir`");"
$expectedUseDataDirPreference = "user_pref(`"extensions.zotero.useDataDir`", true);"
$expectedAutoSyncPreference = "user_pref(`"extensions.zotero.sync.autoSync`", false);"

Assert-OnlyExpectedPreference `
    -PreferenceText $preferenceText `
    -PreferenceName "extensions.zotero.dataDir" `
    -ExpectedDeclaration $expectedDataDirPreference
Assert-OnlyExpectedPreference `
    -PreferenceText $preferenceText `
    -PreferenceName "extensions.zotero.useDataDir" `
    -ExpectedDeclaration $expectedUseDataDirPreference
Assert-OnlyExpectedPreference `
    -PreferenceText $preferenceText `
    -PreferenceName "extensions.zotero.sync.autoSync" `
    -ExpectedDeclaration $expectedAutoSyncPreference

$resolvedIsolatedDb = Resolve-ExistingPath -LiteralPath (
    Join-Path $resolvedDataDir "zotero.sqlite"
)

if ($resolvedNormalDb.Equals(
    $resolvedIsolatedDb,
    [System.StringComparison]::OrdinalIgnoreCase
)) {
    throw "NormalDb and the isolated Zotero database must be different files."
}

$environmentRoot = Join-Path $resolvedSandboxRoot "os-environment"
$isolatedAppData = Join-Path $environmentRoot "Roaming"
$isolatedLocalAppData = Join-Path $environmentRoot "Local"
$isolatedTemp = Join-Path $environmentRoot "Temp"
$launchArguments = @("-no-remote", "-profile", $resolvedProfileDir)

$before = [ordered]@{
    stage = "before"
    capturedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    launch = [ordered]@{
        executable = $resolvedZoteroExe
        arguments = $launchArguments
        profile = $resolvedProfileDir
        data = $resolvedDataDir
        appData = $isolatedAppData
        localAppData = $isolatedLocalAppData
        temp = $isolatedTemp
    }
    normalDatabase = Get-DatabaseFamilySnapshot -DatabasePath $resolvedNormalDb
    isolatedDatabase = Get-IsolatedDatabaseSnapshot -DatabasePath $resolvedIsolatedDb
}
Assert-IsolatedDatabaseEmpty -Snapshot $before.isolatedDatabase -Stage "before launch"

if (-not $AuditOnly -and -not $ConfirmNormalDb) {
    throw @"
Refusing to launch until the protected normal database path is confirmed.
Run with -AuditOnly, verify normalDatabase.main.path, then rerun with -ConfirmNormalDb.
Resolved NormalDb: $resolvedNormalDb
"@
}

if ($AuditOnly) {
    [pscustomobject]$before | ConvertTo-Json -Depth 8
    exit 0
}

New-Item -ItemType Directory -Path $resolvedAuditDir -Force | Out-Null
New-Item -ItemType Directory -Path $isolatedAppData, $isolatedLocalAppData, $isolatedTemp -Force | Out-Null

$auditStamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssfffZ")
$beforeAuditPath = Join-Path $resolvedAuditDir "zotero-isolation-$auditStamp-before.json"
$afterAuditPath = Join-Path $resolvedAuditDir "zotero-isolation-$auditStamp-after.json"
$before | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $beforeAuditPath -Encoding UTF8

$previousAppData = $env:APPDATA
$previousLocalAppData = $env:LOCALAPPDATA
$previousTemp = $env:TEMP
$previousTmp = $env:TMP
$previousMozNoRemote = $env:MOZ_NO_REMOTE
$launchError = $null
$zoteroExitCode = $null
$zoteroPid = $null

try {
    $env:APPDATA = $isolatedAppData
    $env:LOCALAPPDATA = $isolatedLocalAppData
    $env:TEMP = $isolatedTemp
    $env:TMP = $isolatedTemp
    $env:MOZ_NO_REMOTE = "1"

    $argumentList = @(
        "-no-remote",
        "-profile",
        ('"{0}"' -f $resolvedProfileDir)
    )

    $zoteroProcess = Start-Process `
        -FilePath $resolvedZoteroExe `
        -ArgumentList $argumentList `
        -WorkingDirectory (Split-Path -Parent $resolvedZoteroExe) `
        -PassThru `
        -Wait

    $zoteroPid = $zoteroProcess.Id
    $zoteroExitCode = $zoteroProcess.ExitCode
}
catch {
    $launchError = $_
}
finally {
    Restore-EnvironmentValue -Name "APPDATA" -Value $previousAppData
    Restore-EnvironmentValue -Name "LOCALAPPDATA" -Value $previousLocalAppData
    Restore-EnvironmentValue -Name "TEMP" -Value $previousTemp
    Restore-EnvironmentValue -Name "TMP" -Value $previousTmp
    Restore-EnvironmentValue -Name "MOZ_NO_REMOTE" -Value $previousMozNoRemote
}

for ($attempt = 0; $attempt -lt 50; $attempt++) {
    if (-not (Get-Process -Name "zotero" -ErrorAction SilentlyContinue)) {
        break
    }
    Start-Sleep -Milliseconds 200
}

$remainingZotero = @(Get-Process -Name "zotero" -ErrorAction SilentlyContinue)
if ($remainingZotero.Count -gt 0) {
    throw "Zotero is still running, so the post-run database audit cannot be trusted."
}

$after = [ordered]@{
    stage = "after"
    capturedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    zoteroPid = $zoteroPid
    zoteroExitCode = $zoteroExitCode
    normalDatabase = Get-DatabaseFamilySnapshot -DatabasePath $resolvedNormalDb
    isolatedDatabase = Get-IsolatedDatabaseSnapshot -DatabasePath $resolvedIsolatedDb
}
$after | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $afterAuditPath -Encoding UTF8

Assert-IsolatedDatabaseEmpty -Snapshot $after.isolatedDatabase -Stage "after launch"

if (-not (Test-SnapshotEqual -Before $before.normalDatabase -After $after.normalDatabase)) {
    throw @"
Normal Zotero database changed during the isolated run.
Before audit: $beforeAuditPath
After audit:  $afterAuditPath
"@
}

if ($null -ne $launchError) {
    throw $launchError
}
if ($zoteroExitCode -ne 0) {
    throw "Zotero exited with code $zoteroExitCode."
}

[pscustomobject]@{
    status = "PASS"
    normalDatabaseUnchanged = $true
    isolatedDatabaseEmpty = $true
    protectedNormalDatabase = $resolvedNormalDb
    zoteroExitCode = $zoteroExitCode
    beforeAudit = $beforeAuditPath
    afterAudit = $afterAuditPath
} | ConvertTo-Json -Depth 4

exit 0
