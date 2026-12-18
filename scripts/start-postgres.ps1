param(
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][string]$DataDirectory,
    [Parameter(Mandatory)][ValidateRange(1,65535)][int]$Port
)

$ErrorActionPreference = 'Stop'
$directory = Split-Path -Parent $DataDirectory
$options = @(
    '-D', '.', '-h', '127.0.0.1', '-p', $Port,
    '-c', 'logging_collector=on', '-c', 'log_directory=..', '-c', 'log_filename=postgres.log'
)
$server = Start-Process -FilePath $Executable -ArgumentList $options -WorkingDirectory $DataDirectory `
    -WindowStyle Hidden -RedirectStandardError (Join-Path $directory 'postgres-startup.log') -PassThru
$server.Id
