$ErrorActionPreference = 'Stop'
$metadata = Get-Content -Raw -LiteralPath apps/desktop/artifacts/stable-win-x64-update.json | ConvertFrom-Json
$expected = (Get-Content -Raw package.json | ConvertFrom-Json).version
if ($metadata.version -cne $expected -or ($env:GITHUB_EVENT_NAME -eq 'push' -and "v$expected" -cne $env:RELEASE_TAG)) { throw "Version mismatch" }
"version=$expected" >> $env:GITHUB_OUTPUT
$stage = New-Item -ItemType Directory "$env:RUNNER_TEMP/portable"
$runtime = 'StockLLM/Resources/app/runtime'
$modules = "$runtime/apps/server/node_modules"
$exclude = @(
  '--exclude', 'StockLLM/Resources/uninstall',
  '--exclude', "$runtime/Lib/site-packages/numpy/*/tests",
  '--exclude', "$modules/pino/test",
  '--exclude', "$modules/pino-*/test",
  '--exclude', "$modules/sonic-boom/test",
  '--exclude', "$modules/thread-stream/test",
  '--exclude', "$modules/@modelcontextprotocol/sdk/dist/*/examples",
  '--exclude', "$modules/@earendil-works/pi-coding-agent/examples"
)
$pi = Get-Content -Raw apps/desktop/dist/server/node_modules/@earendil-works/pi-coding-agent/package.json | ConvertFrom-Json
if ($pi.version -eq '1.10.0' -and $pi.exports.'.'.import -eq './dist/index.js') {
  $exclude += '--exclude', "$modules/@earendil-works/pi-coding-agent/dist/bundle"
}
& "$env:SystemRoot/System32/tar.exe" -xf apps/desktop/artifacts/stable-win-x64-StockLLM.tar.zst -C $stage.FullName @exclude
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$root = Join-Path $stage 'StockLLM'
$version = Get-Content -Raw "$root/Resources/version.json" | ConvertFrom-Json
if ($version.version -cne $metadata.version -or $version.hash -cne $metadata.hash) { throw "Unexpected application archive" }
$app = New-Item -ItemType Directory "$root/app"
Move-Item -LiteralPath "$root/bin","$root/Resources" -Destination $app.FullName
Copy-Item apps/desktop/build/launcher/Release/StockLLM.exe $root
$zip = "$PWD/apps/desktop/artifacts/StockLLM-$($version.version)-win-x64-portable.zip"
[IO.Compression.ZipFile]::CreateFromDirectory($stage.FullName,$zip,[IO.Compression.CompressionLevel]::SmallestSize,$false)
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
try {
  $sizes = @{}
  foreach ($entry in $archive.Entries) {
    $part = switch -Regex ($entry.FullName) {
      '/bin/bun\.exe$' { 'Bun'; break }
      '/runtime/(Lib/|DLLs/|python[^/]*$)' { 'Python and plugins'; break }
      '/runtime/Library/' { 'Python shared libraries'; break }
      '/runtime/apps/server/' { 'Server'; break }
      '/runtime/apps/web/' { 'Web'; break }
      default { 'Desktop and other files' }
    }
    $sizes[$part] += $entry.Length
  }
  $total = ($archive.Entries | Measure-Object Length -Sum).Sum
  "### Portable ZIP · {0:N2} MiB compressed · {1:N2} MiB extracted" -f ((Get-Item $zip).Length/1MB),($total/1MB) >> $env:GITHUB_STEP_SUMMARY
  $sizes.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object {
    "- {0}: {1:N2} MiB" -f $_.Key,($_.Value/1MB) >> $env:GITHUB_STEP_SUMMARY
  }
  if (!$archive.GetEntry('StockLLM/StockLLM.exe')) { throw "Missing Windows entry point" }
  $sdk = "StockLLM/app/Resources/app/runtime/apps/server/node_modules/@earendil-works"
  foreach ($file in 'pi-coding-agent/dist/index.js','pi-ai/dist/index.js','pi-mcp/dist/index.js','pi-codemode/dist/runtime/worker.js') {
    if (!$archive.GetEntry("$sdk/$file")) { throw "Missing Agent dependency: $file" }
  }
  if (!($archive.Entries.FullName -match '/apps/server/dist/chunk-[^/]+\.js$')) { throw "Missing desktop service chunks" }
  if ($archive.Entries.FullName -match '/(node_modules/(fastify|@stockllm)|numpy/[^/]+/tests)/') { throw "Unexpected development files" }
  if ($archive.Entries.FullName -match '/(postgres|pg_ctl|initdb)\.exe$|/vector\.dll$|/node_modules/(pg|pg-[^/]+|pgpass|postgres-[^/]+|drizzle-orm)/|/(stockllm|market)\.db($|-)|/apps/server/dist/main\.js$') { throw "Unexpected PostgreSQL or local database files" }
  if ($archive.Entries.FullName -match '^StockLLM/(workspace/|app/Resources/uninstall$)|(^|/)\.installer/|/auth\.json(\..*)?$|/database\.env$|/StockLLM-Setup\.exe$') { throw "Unexpected installer or user data" }
  foreach ($file in 'bin/launcher.exe','bin/bun.exe','Resources/app/mark-light.ico','Resources/app/mark-dark.ico','Resources/app/bun/index.js','Resources/app/runtime/apps/web/dist/index.html','Resources/app/runtime/apps/server/dist/desktop.js','Resources/app/runtime/python.exe','Resources/app/runtime/plugins/python/worker.py','Resources/app/runtime/Lib/site-packages/akshare/__init__.py','Resources/app/runtime/Lib/site-packages/baostock/__init__.py','Resources/app/runtime/Lib/site-packages/pypdf/__init__.py') {
    if (!$archive.GetEntry("StockLLM/app/$file")) { throw "Missing $file" }
  }
} finally {
  $archive.Dispose()
}
$compiler = (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source
if (!$compiler) {
  $compiler = Get-ChildItem "${env:ProgramFiles(x86)}/Inno Setup */ISCC.exe","$env:ProgramFiles/Inno Setup */ISCC.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (!$compiler) { throw 'Inno Setup compiler required' }
$chinese = Join-Path (Split-Path $compiler) 'Languages/ChineseSimplified.isl'
if (!(Test-Path $chinese)) {
  $chinese = "$env:RUNNER_TEMP/ChineseSimplified.isl"
  Invoke-WebRequest 'https://raw.githubusercontent.com/jrsoftware/issrc/6ef32198ef1f7b7b375cd4b6b90896c2a58eb4c2/Files/Languages/ChineseSimplified.isl' -OutFile $chinese
  if ((Get-FileHash $chinese).Hash -ne 'E0B0B350E2245F3C5E65586DFE43D574F6E7F06F2261149ABA284954B3FC9A8D') { throw 'Unexpected translation file' }
}
& $compiler /Q "/DAppVersion=$($version.version)" "/DSourceRoot=$root" "/DChineseMessages=$chinese" apps/desktop/setup.iss
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$setup = "$PWD/apps/desktop/artifacts/StockLLM-$($version.version)-win-x64-setup.exe"
foreach ($file in $zip,$setup) {
  $digest = (Get-FileHash $file -Algorithm SHA256).Hash.ToLowerInvariant()
  "$digest  $([IO.Path]::GetFileName($file))`n" | Set-Content "$file.sha256" -NoNewline -Encoding ascii
  $key = if ($file -eq $zip) { 'sha' } else { 'setup_sha' }
  "$key=$digest" >> $env:GITHUB_OUTPUT
}
if ($env:GITHUB_EVENT_NAME -eq 'push') { Move-Item -LiteralPath RELEASE.md -Destination apps/desktop/artifacts/RELEASE.md }
