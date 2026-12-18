$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $args.Count) {
    Push-Location -LiteralPath $root
    try {
        & node scripts/dev.mjs
        if ($LASTEXITCODE -ne 0) { throw "StockLLM development exited with code $LASTEXITCODE." }
    } finally {
        Pop-Location
    }
    return
}
if ($args[0] -eq '-Docker') {
    $docker = Get-Command docker -CommandType Application -ErrorAction SilentlyContinue
    if (-not $docker) {
        throw "Docker with Compose is required for container commands. Run pnpm dev for local development."
    }
    $envFile = Join-Path $root '.env.dev'
    if (-not (Test-Path -LiteralPath $envFile)) {
        $names = 'STOCKLLM_ADMIN_DB_PASSWORD', 'STOCKLLM_APP_DB_PASSWORD', 'STOCKLLM_MARKET_DB_PASSWORD'
        $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
        try {
            $lines = foreach ($name in $names) {
                $bytes = New-Object byte[] 32
                $random.GetBytes($bytes)
                "$name=$([BitConverter]::ToString($bytes).Replace('-', ''))"
            }
            New-Item -ItemType File -Path $envFile -Value ($lines -join "`n") -ErrorAction Stop | Out-Null
        } finally {
            $random.Dispose()
        }
    }
    $options = @('compose', '--project-directory', $root, '-p', 'stockllm-dev', '--env-file', $envFile,
        '-f', (Join-Path $root 'compose.yaml'), '-f', (Join-Path $root 'compose.dev.yaml'))
    $command = @($args)
    $command = @($command | Select-Object -Skip 1)
    if ($command[0] -eq 'debug') {
        $options += @('-f', (Join-Path $root 'compose.debug.yaml'))
        $command = @('up', '--build')
    } elseif ($command[0] -eq 'check') {
        $command = @('run', '--build', '--rm', '--no-deps', 'checks')
    } elseif (-not $command.Count) {
        $command = @('up', '--build')
    }
    & $docker.Source @options @command
    if ($LASTEXITCODE -ne 0) { throw "Docker Compose failed (exit $LASTEXITCODE)." }
    return
}
throw 'Use pnpm dev or .\scripts\dev.ps1 -Docker'
