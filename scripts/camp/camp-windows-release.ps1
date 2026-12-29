$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

function Assert-NativeExit {
    if ($LASTEXITCODE -ne 0) { throw "Native command exited with $LASTEXITCODE" }
}

function Get-PinnedArchive([string] $uri, [string] $dest, [string] $sha256, [string] $label) {
    $ProgressPreference = 'SilentlyContinue'
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        try {
            Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $dest
            break
        } catch {
            if ($attempt -eq 3) { throw }
            Start-Sleep -Seconds $attempt
        }
    }
    if ((Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -ne $sha256) {
        throw "Unexpected $label archive digest"
    }
}

$version = $env:RELEASE_VERSION
if ($version -notmatch '\A[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?\z') {
    throw 'Missing or invalid RELEASE_VERSION'
}
if ([string]::IsNullOrWhiteSpace($env:ARTIFACTS)) { throw 'Missing ARTIFACTS' }
$publish = Join-Path $env:ARTIFACTS 'signed-windows-amd64'
if (Test-Path -LiteralPath $publish) { throw "Output already exists at $publish" }

$signClient = $env:CAMP_WIN_SIGN_CLIENT
if (!$signClient -and $env:CAMP_WIN_LANE -eq '1') {
    $signClient = 'C:\camp\guest\camp-sign-client.mjs'
}
if (!$signClient -or !(Test-Path -LiteralPath $signClient -PathType Leaf)) {
    throw 'Missing CAMP_WIN_SIGN_CLIENT'
}
$signClient = (Resolve-Path -LiteralPath $signClient).Path

foreach ($tool in 'C:\camp\toolchains\rust-1.99.1\bin', 'C:\camp\toolchains\bun-1.5.0') {
    if (Test-Path -LiteralPath $tool -PathType Container) { $env:PATH = "$tool;$env:PATH" }
}
if ((rustc --version) -notmatch '^rustc 1\.99\.1\b') { throw 'Expected Rust 1.99.1' }
Assert-NativeExit
bun --version
Assert-NativeExit

$env:OPENCODE_RUNE_VERSION = $version
$env:OPENCODE_RUNE_BUILD_CHANNEL = 'stable'
$env:OPENCODE_RUNE_BUNDLE_ID = 'com.makesmores.openwork'
$env:OPENCODE_RUNE_WINDOW_TITLE = "S$([char]0x2019)more Camp"
$env:OPENCODE_RUNE_URL_SCHEME = 'openwork'
$env:OPENCODE_RUNE_BUNDLE_CLI = '0'
$env:CARGO_NET_GIT_FETCH_WITH_CLI = 'true'
$env:OPENCODE_CHANNEL = 'latest'
$env:OPENCODE_VERSION = '2.6.7'

function Get-CliVersion([string] $path) {
    $reported = (& $path --version | Out-String).Trim() -replace '^(?:opencode )?v', ''
    Assert-NativeExit
    if ($reported -cne $env:OPENCODE_VERSION) { throw "Unexpected CLI version '$reported' in $path" }
    return $reported
}

function Get-SignedFile([string] $path) {
    $signature = Get-AuthenticodeSignature -LiteralPath $path
    if (!($signature.SignerCertificate -ne $null -and $signature.Status -notin @('NotSigned', 'HashMismatch'))) {
        throw "Invalid signature on $path ($($signature.Status))"
    }
    return [ordered]@{
        name = Split-Path -Leaf $path
        sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
        status = $signature.Status.ToString()
        thumbprint = $signature.SignerCertificate.Thumbprint
    }
}

$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$out = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP "camp-$([guid]::NewGuid())")).FullName
$stage = Join-Path $out 'stage'
$installed = Join-Path $out 'installed'
$stem = "Smore-Camp-$version-windows-x64"
$installer = "$stem-setup.exe"
$setup = Join-Path $out $installer

Push-Location $root
try {
    bun install --frozen-lockfile
    Assert-NativeExit
    bun run --cwd packages/cli script/build.ts --single --skip-web-ui
    Assert-NativeExit
    $cli = Join-Path $root 'packages\cli\dist\cli-windows-x64\bin\opencode.exe'
    Get-CliVersion $cli | Out-Null
    & node -e "if (!require('node:fs').readFileSync(process.argv[1]).includes('campMemberPlan')) throw Error('Missing campMemberPlan')" $cli
    Assert-NativeExit

    Set-Location "$root\packages\desktop"
    bash apps/desktop/scripts/set-crate-version.sh "$PWD" "$version"
    Assert-NativeExit

    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $ghosttyArchive = Join-Path $out 'libghostty-vt-source.tar.gz'
    Get-PinnedArchive 'https://tip.files.ghostty.org/83fb95624b0439ee660c2679b43b38c8b63769cd/libghostty-vt-source.tar.gz' $ghosttyArchive 'ed57ae9b95581c88f2614e976c1d3f146c02d443a3c26139200eb9de6e645eb4' 'Ghostty VT'
    $ghosttyRoot = Join-Path $out 'ghostty-source'
    New-Item -ItemType Directory -Path $ghosttyRoot | Out-Null
    & "$env:SystemRoot\System32\tar.exe" -xzf $ghosttyArchive -C $ghosttyRoot
    Assert-NativeExit
    $buildZig = @(Get-ChildItem -LiteralPath $ghosttyRoot -Recurse -File -Filter 'build.zig' -Depth 1)
    if ($buildZig.Count -ne 1) { throw 'Expected exactly one top-level Ghostty build.zig' }
    $env:GHOSTTY_SOURCE_DIR = $buildZig[0].DirectoryName
    $env:GHOSTTY_VT_CACHE_DIR = Join-Path $out 'ghostty-cache'

    $zigArchive = Join-Path $out 'zig.zip'
    Get-PinnedArchive 'https://ziglang.org/download/0.17.0/zig-x86_64-windows-0.17.0.zip' $zigArchive 'b5663f69581dcf391293fbf16c06cb80d81d806545ce618b4d0bab7f0eb8c428' 'Zig'
    Expand-Archive -LiteralPath $zigArchive -DestinationPath $out
    $zig = Join-Path $out 'zig-x86_64-windows-0.17.0\zig.exe'
    if (!(Test-Path -LiteralPath $zig -PathType Leaf)) { throw "Missing Zig executable at $zig" }
    $env:ZIG = $zig

    & ./apps/installer/scripts/package.ps1 -Out $out -Arch x64 -Profile release-thin -NoPgo -StageOnly
    Copy-Item -LiteralPath $cli -Destination "$stage\opencode-cli.exe"
    $cliVersion = Get-CliVersion "$stage\opencode-cli.exe"
    [IO.File]::WriteAllText((Join-Path $stage 'opencode-cli.version'), "$cliVersion`n")

    $zip = Join-Path $out 'python.zip'
    Get-PinnedArchive 'https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip' $zip '9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38' 'Python'
    Expand-Archive -LiteralPath $zip -DestinationPath "$stage\python"
    Copy-Item -LiteralPath "$root\.github\openwork\openwork_win.py" -Destination "$stage\python"
    Copy-Item -LiteralPath "$root\bundled" -Destination "$stage\openwork-bundled" -Recurse -Force
    foreach ($item in Get-ChildItem -LiteralPath $stage -Recurse -Force) {
        if ($item.Name -eq 'camp-google-desktop.json' -or $item.BaseName -in @('openwork-google', 'openwork-google-review')) {
            throw "Unexpected staging file $($item.FullName)"
        }
    }

    & node $signClient "$stage\opencode-desktop.exe"
    Assert-NativeExit
    & node $signClient "$stage\opencode-desktop.dll"
    Assert-NativeExit
    & node $signClient "$stage\opencode-cli.exe"
    Assert-NativeExit
    $entries = @(Get-ChildItem -LiteralPath $stage -Force | Sort-Object Name | ForEach-Object Name)
    $archive = Join-Path $out 'openwork.tar.zst'
    & "$env:SystemRoot\System32\tar.exe" --format paxr --zstd --options 'zstd:compression-level=9,zstd:threads=0' -cf $archive -C $stage -- @entries
    Assert-NativeExit
    & ./apps/installer/scripts/package.ps1 -Out $out -Arch x64 -Profile release-thin -Payload $archive
    Move-Item -LiteralPath "$out\OpenCode-Rune-$version-windows-x64-setup.exe" -Destination $setup
    & node $signClient $setup
    Assert-NativeExit
} finally {
    Pop-Location
}

$setupInfo = Get-SignedFile $setup
$userShellFolders = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders'
$programs = (Get-ItemProperty -LiteralPath $userShellFolders -Name Programs -ErrorAction SilentlyContinue).Programs
$shellFolders = @(
    if ($env:APPDATA) {
        Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
    }
    if ($env:LOCALAPPDATA) {
        Join-Path $env:LOCALAPPDATA 'Programs'
    }
    if ($env:USERPROFILE) {
        Join-Path $env:USERPROFILE 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs'
        Join-Path $env:USERPROFILE 'Desktop'
    }
    if ($programs) {
        $redirected = [Environment]::ExpandEnvironmentVariables($programs)
        if ([IO.Path]::IsPathRooted($redirected)) { $redirected }
    }
    [Environment]::GetFolderPath('Programs')
)
foreach ($folder in $shellFolders) {
    if ($folder) {
        New-Item -ItemType Directory -Force -Path $folder | Out-Null
    }
}

$setupLog = Join-Path $out 'setup.log'
$process = Start-Process -FilePath $setup -ArgumentList '--silent', '--dir', "`"$installed`"", '--log', "`"$setupLog`"" -Wait -PassThru
if (Test-Path -LiteralPath $setupLog -PathType Leaf) {
    Get-Content -LiteralPath $setupLog -Encoding UTF8 | Write-Host
}
if ($process.ExitCode -ne 0) { throw "Setup exited with $($process.ExitCode)" }
$signedFiles = @($setupInfo)
foreach ($name in 'opencode-desktop.exe', 'opencode-desktop.dll', 'opencode-cli.exe') {
    $file = Get-SignedFile "$installed\$name"
    if ($file.thumbprint -ne $setupInfo.thumbprint -or $file.sha256 -ne (Get-FileHash -LiteralPath "$stage\$name" -Algorithm SHA256).Hash) {
        throw "Installed $name does not match the signed payload"
    }
    $signedFiles += $file
}
$desktopVersion = (& "$installed\opencode-desktop.exe" --version | Out-String).Trim()
Assert-NativeExit
if ($desktopVersion -cne "opencode-rune $version (stable)") { throw "Unexpected desktop version '$desktopVersion'" }
$recorded = (Get-Content -LiteralPath "$installed\opencode-cli.version" -Raw).Trim()
if ($recorded -cne $cliVersion -or (Get-CliVersion "$installed\opencode-cli.exe") -cne $recorded) {
    throw 'Installed CLI version mismatch'
}
if (!(Test-Path -LiteralPath "$installed\openwork-bundled" -PathType Container) -or
    !(Test-Path -LiteralPath "$installed\python\openwork_win.py" -PathType Leaf)) {
    throw 'Incomplete installation'
}

$evidence = [ordered]@{
    version = $version
    installer = $installer
    installerSha256 = $setupInfo.sha256
    cliVersion = $cliVersion
    installedFromThisInstaller = $true
    installedExecutableVerified = $true
    signedFiles = $signedFiles
}
New-Item -ItemType Directory -Path $publish | Out-Null
Copy-Item -LiteralPath $setup -Destination "$publish\$installer"
[IO.File]::WriteAllText((Join-Path $publish 'SHA256SUMS.txt'), "$($setupInfo.sha256)  $installer`n", [Text.Encoding]::ASCII)
[IO.File]::WriteAllText((Join-Path $publish "$stem.evidence.json"), ($evidence | ConvertTo-Json -Depth 4))
