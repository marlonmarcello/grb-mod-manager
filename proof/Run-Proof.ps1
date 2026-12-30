#requires -Version 7.2
[CmdletBinding()]
param(
    [string]$ToolkitZip = $env:GRB_TOOLKIT_ZIP,
    [string]$ModZip,
    [string]$GameFolder,
    [switch]$BuildOnly
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or ![Environment]::Is64BitProcess) { throw 'Use 64-bit PowerShell on Windows.' }
$project = Join-Path $PSScriptRoot 'AnvilProof.csproj'
$output = Join-Path (Split-Path -Parent $PSScriptRoot) 'runtime\win-x64'
dotnet publish $project -c Release -o $output --nologo
if ($LASTEXITCODE -ne 0) { throw 'Bridge build failed. Install the .NET 10 SDK.' }
if ($BuildOnly) {return}
if (!$GameFolder -or !$ToolkitZip -or !$ModZip) {throw 'Supply -GameFolder, -ToolkitZip and -ModZip.'}
$game = (Resolve-Path -LiteralPath $GameFolder).ProviderPath
$kit = (Resolve-Path -LiteralPath $ToolkitZip).ProviderPath
$mod = (Resolve-Path -LiteralPath $ModZip).ProviderPath
$parent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$work = Join-Path $parent ('grb-proof-' + [guid]::NewGuid().ToString('N'))
if ($work.StartsWith($game,[StringComparison]::OrdinalIgnoreCase)) { throw 'Choose a separate temporary drive.' }
$null = New-Item -ItemType Directory -Path $work
Push-Location -LiteralPath $work
try {
    & (Join-Path $output 'AnvilProof.exe') $game $mod $kit
    if ($LASTEXITCODE -ne 0) {throw 'Proof failed.'}
} finally {
    Pop-Location
    if ((Resolve-Path -LiteralPath $work).ProviderPath -ceq $work -and
        (Split-Path -Leaf $work) -match '^grb-proof-[A-Fa-f0-9]{32}$' -and
        !(Get-Item -LiteralPath $work).LinkType) {
        Remove-Item -LiteralPath $work -Recurse -Force
    }
}
