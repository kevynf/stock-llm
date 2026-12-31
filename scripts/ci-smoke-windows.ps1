$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_KIND -ne 'github-hosted') {
  throw 'Run only on an isolated GitHub-hosted Windows runner'
}
$prefix = "StockLLM-$($env:TAG.Substring(1))-win-x64"
if ((Get-FileHash portable.zip).Hash -ne $env:ZIP_SHA -or
    (Get-Content -Raw checksum.txt).TrimEnd() -cne "$env:ZIP_SHA  $prefix-portable.zip") { throw 'Portable checksum mismatch' }
if ((Get-FileHash installer.exe).Hash -ne $env:SETUP_SHA -or
    (Get-Content -Raw installer.sha256).TrimEnd() -cne "$env:SETUP_SHA  $prefix-setup.exe") { throw 'Installer checksum mismatch' }
$work = New-Item -ItemType Directory (Join-Path $env:PUBLIC "StockLLM-$env:GITHUB_RUN_ID")
$root = Join-Path $work 'StockLLM'
$password = ConvertTo-SecureString ([guid]::NewGuid().ToString('N') + 'aA1!') -AsPlainText -Force
$user = New-LocalUser -Name StockLLMRunner -Password $password
$credential = [pscredential]::new("$env:COMPUTERNAME\$($user.Name)",$password)
icacls.exe $work.FullName /grant 'StockLLMRunner:(OI)(CI)M'
if ($LASTEXITCODE) { throw 'Failed to grant access to the isolated workspace' }

Copy-Item -LiteralPath "$PWD/installer.exe" -Destination "$work/installer.exe"
[IO.Compression.ZipFile]::ExtractToDirectory("$PWD/portable.zip",$work.FullName)
$metadata = Get-Content -Raw "$root/app/Resources/version.json" | ConvertFrom-Json
if ("v$($metadata.version)" -cne $env:TAG -or (Test-Path "$root/workspace")) { throw 'Unexpected version or workspace' }

$verify = {
  param([ValidateSet('portable','installed')][string]$Edition)
  $ErrorActionPreference = 'Stop'
  $work = (Get-Location).Path
  $root = Join-Path $work 'StockLLM'
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $profileKey = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid"
  $env:USERPROFILE = Get-ItemPropertyValue -LiteralPath $profileKey -Name ProfileImagePath
  $env:APPDATA = Join-Path $env:USERPROFILE 'AppData\Roaming'
  $env:LOCALAPPDATA = Join-Path $env:USERPROFILE 'AppData\Local'
  if (!(Test-Path $env:LOCALAPPDATA)) { throw 'Runner profile not loaded' }
  Write-Host "Using local profile $env:LOCALAPPDATA"
  $env:TEMP = $env:TMP = (New-Item -ItemType Directory "$work/temp").FullName
  $env:WEBVIEW2_USER_DATA_FOLDER = "$work/WebView2"
  $env:STOCKLLM_DESKTOP_CHECK = '1'
  $env:STOCKLLM_CHECK_VERSION = (Get-Content -Raw "$root/app/Resources/version.json" | ConvertFrom-Json).version
  $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot"
  function Confirm-DesktopLifecycle([string]$directory, [string]$workspace) {
    if (Test-Path $workspace) { throw "Expected a fresh workspace for $directory" }
    & "$directory/app/Resources/app/runtime/python.exe" -I -B -X utf8 -c 'import aktools.mcp_server'
    if ($LASTEXITCODE -ne 0) { throw 'Bundled AKTools MCP failed to load' }
    Push-Location "$directory/app/Resources/app/runtime/apps/server"
    try {
      & "$directory/app/bin/bun.exe" -e 'await Promise.all([import("@earendil-works/pi-coding-agent"),import("@earendil-works/pi-ai"),import("@earendil-works/pi-mcp"),import("typebox")])'
      if ($LASTEXITCODE -ne 0) { throw 'Packaged Agent dependencies failed to load' }
    } finally {
      Pop-Location
    }
    Write-Host "Starting $directory with workspace $workspace"
    $entry = Start-Process "$directory/StockLLM.exe" -WorkingDirectory $directory -WindowStyle Hidden -PassThru -RedirectStandardError "$directory/startup.err" -RedirectStandardOutput "$directory/startup.out"
    if (!$entry.WaitForExit(180000)) { throw "Desktop timed out in $directory" }
    if ($entry.ExitCode -ne 0) {
      Get-ChildItem "$workspace/data" -ErrorAction SilentlyContinue | Select-Object Name,Length | Out-Host
      Get-Content "$directory/app/bin/startup-error.txt" -ErrorAction SilentlyContinue
      throw "Desktop failed in $directory with exit code $($entry.ExitCode)"
    }
    if ((Get-Content -Raw "$workspace/startup.ok") -cne $env:STOCKLLM_CHECK_VERSION) {
      throw 'WebView2 did not confirm the UI and API version'
    }
    $timings = Get-Content -Raw "$workspace/startup.json" | ConvertFrom-Json
    Write-Host "Desktop startup from app entry (ms) - service $($timings.service), window $($timings.window), icons $($timings.icons), navigation callback $($timings.navigation), navigation start $($timings.navigationStart), page callback $($timings.page), workspace $($timings.workspace)"
    Write-Host "WebView2 from navigation start (ms) - response $($timings.response), interactive $($timings.interactive), load $($timings.load), additional time to verification $($timings.afterLoad)"
    Get-Content "$directory/startup.out" | Where-Object { $_ -like 'Native splash:*' }
    $prefix = [IO.Path]::GetFullPath($directory) + '\'
    foreach ($attempt in 1..20) {
      $remaining = Get-Process -Name StockLLM,launcher,bun,python -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) }
      if (!$remaining) { break }
      Start-Sleep -Milliseconds 250
    }
    if ($remaining) { throw "Desktop processes still running in $directory" }
    foreach ($name in 'stockllm.db','market.db') {
      if ((Get-Item "$workspace/data/$name").Length -eq 0) { throw "Empty SQLite database $name" }
    }
    if (Test-Path "$workspace/data/pgdata") { throw 'Desktop unexpectedly created PostgreSQL data' }
    Write-Host "Verified WebView2, API, SQLite and shutdown in $directory"
  }
  if ($Edition -eq 'portable') {
    Confirm-DesktopLifecycle $root "$root/workspace"
    Set-Content -LiteralPath "$work/result.txt" -Value 'verified'
    return
  }
  $installed = Join-Path $work 'installed'
  $setup = Start-Process "$work/installer.exe" -WindowStyle Hidden -PassThru -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/LANG=chinesesimplified','/TASKS=desktopicon','/GROUP=StockLLM-CI',"/DIR=$installed","/SAVEINF=$work/options.inf"
  if (!$setup.WaitForExit(240000) -or $setup.ExitCode -ne 0) { throw 'Installation failed' }
  if (!(Test-Path "$installed/installed.ini")) { throw 'Missing installation marker' }
  if ('Lang=chinesesimplified' -notin (Get-Content "$work/options.inf")) { throw 'Missing Chinese installer language' }
  $desktopLink = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'StockLLM.lnk'
  $menuLink = Join-Path ([Environment]::GetFolderPath('Programs')) 'StockLLM-CI/StockLLM.lnk'
  if (!(Test-Path $desktopLink) -or !(Test-Path $menuLink)) { throw 'Missing shortcuts' }
  if (Get-Process -Name launcher,bun,StockLLM -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$installed\*" }) { throw 'Silent setup launched the client' }
  foreach ($name in 'StockLLM.exe','app/Resources/app/bun/index.js','app/Resources/app/runtime/apps/server/dist/desktop.js') {
    if ((Get-FileHash "$installed/$name").Hash -ne (Get-FileHash "$root/$name").Hash) { throw "Installer mismatch: $name" }
  }
  $env:WEBVIEW2_USER_DATA_FOLDER = "$work/InstalledWebView2"
  $workspace = "$env:LOCALAPPDATA/StockLLM/workspace"
  Confirm-DesktopLifecycle $installed $workspace
  if (Test-Path "$installed/workspace") { throw 'Installed edition wrote data next to the executable' }
  $remove = Start-Process "$installed/unins000.exe" -WindowStyle Hidden -PassThru -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART'
  if (!$remove.WaitForExit(120000) -or $remove.ExitCode -ne 0 -or (Test-Path "$installed/StockLLM.exe") -or
      (Test-Path $desktopLink) -or (Test-Path $menuLink) -or
      !(Test-Path "$workspace/data/stockllm.db")) { throw 'Uninstall or data retention failed' }
  Set-Content -LiteralPath "$work/result.txt" -Value 'verified'
}
$verify.ToString() | Set-Content "$work/verify.ps1"
$edition = $env:EDITION
if ($edition -notin 'portable','installed') { throw 'Expected a Windows edition' }
$process = Start-Process "$PSHOME/pwsh.exe" -Credential $credential -LoadUserProfile -WorkingDirectory $work -WindowStyle Hidden -PassThru -ArgumentList '-NoProfile','-NonInteractive','-File','verify.ps1',$edition -RedirectStandardError "$work/errors.log" -RedirectStandardOutput "$work/progress.log"
if (!$process.WaitForExit(750000)) { throw 'Windows verification timed out' }
$process.WaitForExit()
Get-Content "$work/progress.log"
if ($process.ExitCode -ne 0 -or !(Test-Path "$work/result.txt") -or (Get-Content "$work/result.txt") -ne 'verified') {
  Get-Content "$work/errors.log" -Tail 16 -ErrorAction SilentlyContinue
  foreach ($directory in $root,"$work/installed") {
    Get-Content "$directory/app/bin/app.log","$directory/startup.err","$directory/startup.out" -Tail 12 -ErrorAction SilentlyContinue
  }
  throw 'Windows verification failed'
}
