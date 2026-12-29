const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")

const filename = path.join(__dirname, "camp-windows-release.ps1")
const source = fs.readFileSync(filename, "utf8").replaceAll("\r\n", "\n")
const lines = source.split("\n").map(line => line.trim())

function inOrder(...steps) {
  let index = -1
  for (const step of steps) {
    index = lines.findIndex((line, i) => i > index && line.includes(step))
    assert.notEqual(index, -1, `Missing or out of order: ${step}`)
  }
}

test("requires release inputs, pinned toolchains and a host signing client", () => {
  assert.ok(fs.lstatSync(filename).isFile())
  assert.doesNotMatch(source, /pfx|password|secret|private.key|signtool/i)
  inOrder(
    "$ErrorActionPreference = 'Stop'",
    "$PSNativeCommandUseErrorActionPreference = $true",
    "$version = $env:RELEASE_VERSION",
    "throw 'Missing or invalid RELEASE_VERSION'",
    "IsNullOrWhiteSpace($env:ARTIFACTS)",
    "$signClient = $env:CAMP_WIN_SIGN_CLIENT",
    "$env:CAMP_WIN_LANE -eq '1'",
    String.raw`C:\camp\guest\camp-sign-client.mjs`,
    "throw 'Missing CAMP_WIN_SIGN_CLIENT'",
    String.raw`C:\camp\toolchains\rust-1.99.1\bin`,
    '$env:PATH = "$tool;$env:PATH"',
    String.raw`(rustc --version) -notmatch '^rustc 1\.99\.1\b'`,
    "bun --version",
  )
  assert.ok(source.includes(String.raw`C:\camp\toolchains\bun-1.5.0`))
})

test("checks native exits and uses Windows PowerShell compatible encoding and downloads", () => {
  assert.ok(lines.includes('if ($LASTEXITCODE -ne 0) { throw "Native command exited with $LASTEXITCODE" }'))
  for (const [index, line] of lines.entries()) {
    if (/^(?:bun |bash |& node |& "\$env:SystemRoot|if \(\(rustc |\$(?:reported|desktopVersion) = )/.test(line)) {
      assert.equal(lines[index + 1], "Assert-NativeExit", line)
    }
  }
  assert.doesNotMatch(source, /[^\x00-\x7f]|-MaximumRetryCount|utf8NoBOM|\?\?|&&/)
})

test("retries downloads three times at most and verifies each archive before use", () => {
  assert.equal(lines.filter(line => line.includes("Invoke-WebRequest")).length, 1)
  inOrder(
    "function Get-PinnedArchive([string] $uri, [string] $dest, [string] $sha256, [string] $label)",
    "for ($attempt = 1; $attempt -le 3; $attempt++)",
    "Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $dest",
    "break",
    "} catch {",
    "if ($attempt -eq 3) { throw }",
    "if ((Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -ne $sha256)",
    'throw "Unexpected $label archive digest"',
    "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
    "Get-PinnedArchive 'https://tip.files.ghostty.org/",
    "Get-PinnedArchive 'https://ziglang.org/",
    "Get-PinnedArchive 'https://www.python.org/",
  )
})

test("stages with verified Ghostty source and the terminal crate's Windows x64 Zig distribution", () => {
  const rust = fs.readFileSync(path.join(__dirname, "../../packages/desktop/crates/terminal/build_support.rs"), "utf8")
  const ghosttyUrl = rust.match(/const GHOSTTY_TARBALL_URL: &str =\s*"([^"]+)";/)?.[1]
  const ghosttySha = rust.match(/const GHOSTTY_TARBALL_SHA256: &str =\s*"([a-f0-9]{64})";/)?.[1]
  const zig = rust.match(/"x86_64-pc-windows-msvc"[^=]*=>\s*\{?\s*Ok\(ZigDist \{\s*url: "([^"]+)",\s*sha256: "([a-f0-9]{64})",\s*folder: "([^"]+)"/)
  assert.ok(ghosttyUrl && ghosttySha && zig, "Expected Ghostty and Windows x64 Zig pins in build_support.rs")
  const [, zigUrl, zigSha, zigFolder] = zig
  inOrder(
    "$ghosttyArchive = Join-Path $out 'libghostty-vt-source.tar.gz'",
    `Get-PinnedArchive '${ghosttyUrl}' $ghosttyArchive '${ghosttySha}' 'Ghostty VT'`,
    "$ghosttyRoot = Join-Path $out 'ghostty-source'",
    "New-Item -ItemType Directory -Path $ghosttyRoot",
    String.raw`& "$env:SystemRoot\System32\tar.exe" -xzf $ghosttyArchive -C $ghosttyRoot`,
    "Assert-NativeExit",
    "$buildZig = @(Get-ChildItem -LiteralPath $ghosttyRoot -Recurse -File -Filter 'build.zig' -Depth 1)",
    "if ($buildZig.Count -ne 1) { throw",
    "$env:GHOSTTY_SOURCE_DIR = $buildZig[0].DirectoryName",
    "$env:GHOSTTY_VT_CACHE_DIR = Join-Path $out 'ghostty-cache'",
    "$zigArchive = Join-Path $out 'zig.zip'",
    `Get-PinnedArchive '${zigUrl}' $zigArchive '${zigSha}' 'Zig'`,
    "Expand-Archive -LiteralPath $zigArchive -DestinationPath $out",
    `$zig = Join-Path $out '${zigFolder}\\zig.exe'`,
    "if (!(Test-Path -LiteralPath $zig -PathType Leaf)) { throw",
    "$env:ZIG = $zig",
    "package.ps1 -Out $out -Arch x64 -Profile release-thin -NoPgo -StageOnly",
  )
})

test("builds the stable desktop with the local Windows CLI and records its reported version", () => {
  for (const [key, value] of Object.entries({
    VERSION: "$version",
    BUILD_CHANNEL: "'stable'",
    BUNDLE_ID: "'com.makesmores.openwork'",
    WINDOW_TITLE: '"S$([char]0x2019)more Camp"',
    URL_SCHEME: "'openwork'",
    BUNDLE_CLI: "'0'",
  })) assert.ok(lines.includes(`$env:OPENCODE_RUNE_${key} = ${value}`), key)
  assert.doesNotMatch(source, /opencode-windows-x64.*zip|fetch-cli\.mjs|2\.6\.6|\$safeVer/i)
  inOrder(
    "$env:CARGO_NET_GIT_FETCH_WITH_CLI = 'true'",
    "$env:OPENCODE_CHANNEL = 'latest'",
    "$env:OPENCODE_VERSION = '2.6.7'",
    "(& $path --version | Out-String).Trim() -replace '^(?:opencode )?v', ''",
    "$reported -cne $env:OPENCODE_VERSION",
    "bun install --frozen-lockfile",
    "bun run --cwd packages/cli script/build.ts --single --skip-web-ui",
    String.raw`packages\cli\dist\cli-windows-x64\bin\opencode.exe`,
    "Get-CliVersion $cli",
    ".includes('campMemberPlan')",
    String.raw`Set-Location "$root\packages\desktop"`,
    'bash apps/desktop/scripts/set-crate-version.sh "$PWD" "$version"',
    "package.ps1 -Out $out -Arch x64 -Profile release-thin -NoPgo -StageOnly",
    String.raw`Copy-Item -LiteralPath $cli -Destination "$stage\opencode-cli.exe"`,
    String.raw`$cliVersion = Get-CliVersion "$stage\opencode-cli.exe"`,
    "WriteAllText((Join-Path $stage 'opencode-cli.version'), \"$cliVersion`n\")",
  )
})

test("checks Python before extraction and rejects staging files before signing", () => {
  inOrder(
    "$zip = Join-Path $out 'python.zip'",
    "Get-PinnedArchive 'https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip' $zip '9e35319bffedab8b36ad44d8f377cb4f1733bcec257a0b6d04d94f01486ddb38' 'Python'",
    String.raw`Expand-Archive -LiteralPath $zip -DestinationPath "$stage\python"`,
    String.raw`\.github\openwork\openwork_win.py" -Destination "$stage\python"`,
    String.raw`"$root\bundled" -Destination "$stage\openwork-bundled" -Recurse`,
    "Get-ChildItem -LiteralPath $stage -Recurse -Force",
    "$item.Name -eq 'camp-google-desktop.json' -or $item.BaseName -in @('openwork-google', 'openwork-google-review')",
    "throw \"Unexpected staging file",
    "& node $signClient",
  )
})

test("signs each PE once and packs the signed payload before signing setup", () => {
  const calls = ["opencode-desktop.exe", "opencode-desktop.dll", "opencode-cli.exe"]
    .map(name => `& node $signClient "$stage\\${name}"`)
  calls.push("& node $signClient $setup")
  assert.deepEqual(lines.filter(line => /\bnode\s+\$signClient/.test(line)), calls)
  inOrder(
    ...calls.slice(0, 3),
    "Join-Path $out 'openwork.tar.zst'",
    "tar.exe\" --format paxr --zstd --options 'zstd:compression-level=9,zstd:threads=0' -cf $archive -C $stage -- @entries",
    "package.ps1 -Out $out -Arch x64 -Profile release-thin -Payload $archive",
    'OpenCode-Rune-$version-windows-x64-setup.exe" -Destination $setup',
    calls[3],
    "$setupInfo = Get-SignedFile $setup",
  )
})

test("prepares profile and redirected shell folders before silent setup", () => {
  assert.equal(lines.filter(line => line.includes("Start-Process -FilePath $setup")).length, 1)
  inOrder(
    String.raw`$userShellFolders = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders'`,
    "$programs = (Get-ItemProperty -LiteralPath $userShellFolders -Name Programs -ErrorAction SilentlyContinue).Programs",
    "$shellFolders = @(",
    "if ($env:APPDATA) {",
    String.raw`Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'`,
    "if ($env:LOCALAPPDATA) {",
    "Join-Path $env:LOCALAPPDATA 'Programs'",
    "if ($env:USERPROFILE) {",
    String.raw`Join-Path $env:USERPROFILE 'AppData\Roaming\Microsoft\Windows\Start Menu\Programs'`,
    "Join-Path $env:USERPROFILE 'Desktop'",
    "if ($programs) {",
    "$redirected = [Environment]::ExpandEnvironmentVariables($programs)",
    "if ([IO.Path]::IsPathRooted($redirected)) { $redirected }",
    "[Environment]::GetFolderPath('Programs')",
    "foreach ($folder in $shellFolders) {",
    "if ($folder) {",
    "New-Item -ItemType Directory -Force -Path $folder",
    "Start-Process -FilePath $setup",
  )
})

test("requires a clean silent install, matching signed files, versions and resources before export", () => {
  assert.equal(lines.filter(line => line.includes("if ($process.ExitCode")).length, 1)
  inOrder(
    "Get-AuthenticodeSignature -LiteralPath $path",
    "$signature.SignerCertificate -ne $null -and $signature.Status -notin @('NotSigned', 'HashMismatch')",
    "throw \"Invalid signature",
    "sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()",
    "[guid]::NewGuid()",
    "$installed = Join-Path $out 'installed'",
    "$setupLog = Join-Path $out 'setup.log'",
    "$process = Start-Process -FilePath $setup -ArgumentList '--silent', '--dir', \"`\"$installed`\"\", '--log', \"`\"$setupLog`\"\" -Wait -PassThru",
    "if (Test-Path -LiteralPath $setupLog -PathType Leaf) {",
    "Get-Content -LiteralPath $setupLog -Encoding UTF8 | Write-Host",
    "}",
    'if ($process.ExitCode -ne 0) { throw "Setup exited with $($process.ExitCode)" }',
    "$signedFiles = @($setupInfo)",
    "foreach ($name in 'opencode-desktop.exe', 'opencode-desktop.dll', 'opencode-cli.exe')",
    String.raw`$file = Get-SignedFile "$installed\$name"`,
    String.raw`$file.thumbprint -ne $setupInfo.thumbprint -or $file.sha256 -ne (Get-FileHash -LiteralPath "$stage\$name" -Algorithm SHA256).Hash`,
    "$signedFiles += $file",
    String.raw`"$installed\opencode-desktop.exe" --version`,
    '$desktopVersion -cne "opencode-rune $version (stable)"',
    String.raw`"$installed\opencode-cli.version"`,
    String.raw`$recorded -cne $cliVersion -or (Get-CliVersion "$installed\opencode-cli.exe") -cne $recorded`,
    String.raw`"$installed\openwork-bundled" -PathType Container`,
    String.raw`"$installed\python\openwork_win.py" -PathType Leaf`,
    "throw 'Incomplete installation'",
    "$evidence = [ordered]@{",
    "New-Item -ItemType Directory -Path $publish",
  )
})

test("exports exactly the setup, LF checksum and release evidence", () => {
  inOrder(
    "$publish = Join-Path $env:ARTIFACTS 'signed-windows-amd64'",
    'if (Test-Path -LiteralPath $publish) { throw',
    '$stem = "Smore-Camp-$version-windows-x64"',
    '$installer = "$stem-setup.exe"',
    "$setup = Join-Path $out $installer",
    "$evidence = [ordered]@{",
    "version = $version",
    "installer = $installer",
    "installerSha256 = $setupInfo.sha256",
    "cliVersion = $cliVersion",
    "installedFromThisInstaller = $true",
    "installedExecutableVerified = $true",
    "signedFiles = $signedFiles",
  )
  assert.deepEqual(lines.filter(line => line.includes("$publish")).slice(3), [
    String.raw`Copy-Item -LiteralPath $setup -Destination "$publish\$installer"`,
    "[IO.File]::WriteAllText((Join-Path $publish 'SHA256SUMS.txt'), \"$($setupInfo.sha256)  $installer`n\", [Text.Encoding]::ASCII)",
    '[IO.File]::WriteAllText((Join-Path $publish "$stem.evidence.json"), ($evidence | ConvertTo-Json -Depth 4))',
  ])
})
