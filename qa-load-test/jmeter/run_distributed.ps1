# Telekocsi – elosztott terheléses teszt: 3 helyi Docker-konténer + N GitHub-runner,
# közös indulási időponttal.
#
# Futtatás a qa-load-test\jmeter mappából:
#   powershell -ExecutionPolicy Bypass -File .\run_distributed.ps1
#   powershell -ExecutionPolicy Bypass -File .\run_distributed.ps1 -Runners 3 -Threads 10 -Duration 180 -LeadMinutes 4
#
# Feltételek: Docker Desktop fut; a GitHub-részhez a gh CLI telepítve és bejelentkezve
# (gh auth login), és a load-distributed.yml workflow fel van pusholva.
# gh nélkül a script kiírja, mit kell a GitHub felületén beírni.

param(
    [int]$Runners = 3,
    [int]$Threads = 10,
    [int]$LoggedThreads = 2,
    [int]$Ramp = 30,
    [int]$Duration = 180,
    [int]$LeadMinutes = 4,
    [switch]$NoGitHub
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$startAt = (Get-Date).ToUniversalTime().AddMinutes($LeadMinutes).ToString("yyyy-MM-ddTHH:mm:ssZ")
$local = (Get-Date).AddMinutes($LeadMinutes).ToString("HH:mm:ss")
$total = (3 + $(if ($NoGitHub) { 0 } else { $Runners })) * ($Threads + $LoggedThreads)
Write-Host "Közös indulás: $startAt (helyi idő szerint $local)"
Write-Host "Összes virtuális felhasználó: kb. $total"
Write-Host ""

# Előző futás eredményeinek félretétele
if (Test-Path results\dist) {
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    Rename-Item results\dist "dist-$stamp"
    Write-Host "Az előző eredmények átnevezve: results\dist-$stamp"
}
New-Item -ItemType Directory -Force -Path results\dist | Out-Null

if (-not $NoGitHub) {
    if (Get-Command gh -ErrorAction SilentlyContinue) {
        gh workflow run load-distributed.yml `
            -f start_at=$startAt -f runners=$Runners -f threads=$Threads `
            -f logged_threads=$LoggedThreads -f ramp=$Ramp -f duration=$Duration
        Write-Host "GitHub workflow elindítva (gh run list --workflow load-distributed.yml)."
    } else {
        Write-Host "Nincs gh CLI. Indítsd kézzel MOST: GitHub -> Actions -> load-distributed -> Run workflow"
        Write-Host "  start_at = $startAt"
        Write-Host "  runners = $Runners, threads = $Threads, logged_threads = $LoggedThreads, ramp = $Ramp, duration = $Duration"
        Read-Host "Ha elindítottad, nyomj Entert"
    }
    Write-Host ""
}

$env:START_AT = $startAt
$env:THREADS = "$Threads"
$env:LOGGED_THREADS = "$LoggedThreads"
$env:RAMP = "$Ramp"
$env:DURATION = "$Duration"
docker compose up --build
docker compose down | Out-Null

Write-Host ""
Write-Host "Helyi futás kész."
if ((-not $NoGitHub) -and (Get-Command gh -ErrorAction SilentlyContinue)) {
    $runId = gh run list --workflow load-distributed.yml -L 1 --json databaseId -q ".[0].databaseId"
    Write-Host "GitHub-futás ($runId) megvárása..."
    gh run watch $runId --exit-status | Out-Null
    gh run download $runId -p "jtl-*" -D results\dist
}
Write-Host ""
if (Get-Command python -ErrorAction SilentlyContinue) {
    python merge_results.py results\dist
} else {
    Write-Host "Összesítés: python merge_results.py results\dist"
}
