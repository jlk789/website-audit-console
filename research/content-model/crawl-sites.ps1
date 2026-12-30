<#
Research crawl for the content-model project: runs the console's own init + crawl once per site,
each in its own home folder, so kupka.ca's database is never touched. Safe to stop with Ctrl+C
and run again: finished sites are skipped and an unfinished crawl continues.

Usage (from the repo root, after "npm run build"):
  .\research\content-model\crawl-sites.ps1
  .\research\content-model\crawl-sites.ps1 -MaxPages 100
#>
param(
  [string]$Sites = (Join-Path $PSScriptRoot 'sites.txt'),
  [string]$DataRoot = (Join-Path $env:USERPROFILE 'webmastery-research\content-model'),
  [int]$MaxPages = 200
)

$repo = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$cli = Join-Path $repo 'dist\cli\index.js'
$resolver = Join-Path $PSScriptRoot 'resolve-origin.mjs'
if (-not (Test-Path $cli)) { Write-Error 'dist\cli\index.js is missing. Run "npm run build" first.'; exit 1 }

New-Item -ItemType Directory -Force -Path $DataRoot | Out-Null
$log = Join-Path $DataRoot 'run-log.csv'
if (-not (Test-Path $log)) { 'site,origin,started,finished,result' | Set-Content -Encoding utf8 $log }

$list = Get-Content $Sites | ForEach-Object { $_.Trim() } | Where-Object { $_ -and -not $_.StartsWith('#') }
$i = 0
foreach ($site in $list) {
  $i++
  $siteHome = Join-Path $DataRoot $site
  if (Test-Path (Join-Path $siteHome 'done.txt')) { Write-Host "[$i/$($list.Count)] $site already crawled, skipping"; continue }

  $started = (Get-Date).ToString('s')
  $origin = node $resolver $site
  if ($LASTEXITCODE -ne 0 -or -not $origin) {
    Write-Warning "[$i/$($list.Count)] $site could not be reached"
    "$site,,$started,$((Get-Date).ToString('s')),unreachable" | Add-Content -Encoding utf8 $log
    continue
  }

  Write-Host "[$i/$($list.Count)] $site -> $origin"
  if (-not (Test-Path (Join-Path $siteHome 'config.json'))) {
    node $cli --home $siteHome init --site $origin | Out-Null
  }
  node $cli --home $siteHome crawl --max-pages $MaxPages
  $result = if ($LASTEXITCODE -eq 0) { 'done' } else { "exit $LASTEXITCODE" }
  if ($result -eq 'done') { $origin | Set-Content (Join-Path $siteHome 'done.txt') }
  "$site,$origin,$started,$((Get-Date).ToString('s')),$result" | Add-Content -Encoding utf8 $log
}
Write-Host "Finished. Results are in $DataRoot (one folder per site, each with its own data.db)."
