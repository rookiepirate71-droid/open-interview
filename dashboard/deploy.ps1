#Requires -Version 7.4
param([switch]$CreateIfMissing, [switch]$Publish)

$ErrorActionPreference = 'Stop'
$cli = if ($IsWindows) { 'neon.cmd' } else { 'neon' }
$npm = if ($IsWindows) { 'npm.cmd' } else { 'npm' }
$origin = 'https://voice-voice.online'
$config = Join-Path $PSScriptRoot '../database/.env.neon.json'
if (!(Test-Path -LiteralPath $config)) {
    & (Join-Path $PSScriptRoot '../database/setup.ps1') -CreateIfMissing:$CreateIfMissing
}
$db = Get-Content -LiteralPath $config -Raw | ConvertFrom-Json
if ($db.projectId -notmatch '^[a-z0-9][a-z0-9-]+$' -or $db.branch -notmatch '^br-[a-z0-9-]+$') {
    throw 'Run database/setup.ps1 for the target project.'
}
$target = @('--project-id', $db.projectId, '--branch', $db.branch, '--output', 'json')
$auth = & $cli neon-auth status @target | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $auth.branch_id -ne $db.branch -or $auth.db_name -ne 'neondb' -or
    !$auth.base_url -or $auth.base_url -cne $db.authUrl -or $auth.auth_provider -ne 'better_auth') {
    throw 'Neon Auth no longer matches the database setup.'
}
if ($Publish) {
    $production = & $cli branches get $db.branch --project-id $db.projectId --output json | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or $production.id -ne $db.branch -or $production.default -ne $true) {
        throw 'Only the default Neon branch can be published to voice-voice.online.'
    }
}

Push-Location -LiteralPath $PSScriptRoot
try {
    & $npm ci --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE) { throw 'Could not install the pinned dependencies.' }
    $deploy = & $cli functions deploy oistats --src stats.mjs --wait @target | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or $deploy.status -ne 'completed' -or !$deploy.invocation_url) {
        throw 'The statistics function did not deploy.'
    }
    $uri = [uri]$deploy.invocation_url
    if ($uri.Scheme -ne 'https' -or $uri.Host -notlike "$($db.branch)-oistats.compute.*.neon.tech" -or
        $uri.UserInfo -or $uri.Query -or $uri.Fragment -or !$uri.IsDefaultPort) {
        throw 'Unexpected function URL for this branch.'
    }
    $check = Invoke-WebRequest -Uri $uri -Headers @{Origin=$origin} -SkipHttpErrorCheck -MaximumRedirection 0 -TimeoutSec 30
    if ($check.StatusCode -ne 401 -or $origin -notin $check.Headers['Access-Control-Allow-Origin']) {
        throw 'The deployed API did not pass the signed-out access check.'
    }
    $env:NEON_AUTH_BASE_URL = $auth.base_url
    $env:OI_STATS_URL = $uri.AbsoluteUri
    & $npm run build
    if ($LASTEXITCODE) { throw 'Could not build the dashboard.' }
    Write-Host "Verified the signed-out response from $uri. Public files are in dashboard/dist."
} finally {
    Pop-Location
}

if (!$Publish) { return }
$PSNativeCommandUseErrorActionPreference = $true
$repo = 'https://github.com/rookiepirate71-droid/open-interview.git'
$pages = Join-Path ([IO.Path]::GetTempPath()) ('open-interview-pages-' + [guid]::NewGuid())
$files = 'index.html', 'dashboard.css', 'dashboard.js'
try {
    git -c core.autocrlf=false clone --depth 1 --single-branch --branch gh-pages $repo $pages
    if ((Get-Content -LiteralPath (Join-Path $pages CNAME) -Raw).Trim() -ne 'voice-voice.online') {
        throw 'Unexpected GitHub Pages domain.'
    }
    if (!(Select-String -LiteralPath (Join-Path $pages index.html) -SimpleMatch 'href="dashboard/"' -Quiet)) {
        git -C $pages apply (Join-Path $PSScriptRoot navigation.patch)
    }
    $destination = Join-Path $pages 'dashboard'
    if (!(Test-Path -LiteralPath $destination)) {
        New-Item -Path $destination -ItemType Directory | Out-Null
    }
    foreach ($file in $files) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot dist $file) -Destination $destination
        git -C $pages add -- "dashboard/$file"
    }
    git -C $pages add -- index.html src/studio.css
    if (git -C $pages diff --cached --name-only) {
        # The temporary clone cannot inherit repository-local author settings.
        $authorName = git -C $pages config --default 'Open Interview Pages' --get user.name
        $authorEmail = git -C $pages config --default 'pages@open-interview.invalid' --get user.email
        git -C $pages -c "user.name=$authorName" -c "user.email=$authorEmail" commit -m 'Connect the practice dashboard to Neon Auth and per-account statistics'
        git -C $pages push origin HEAD:gh-pages
    }
    $revision = git -C $pages rev-parse HEAD
    Write-Host "Pages revision $revision. Checking public files..."
} finally {
    if ((Test-Path -LiteralPath $pages) -and (Resolve-Path -LiteralPath $pages).Path -eq $pages) {
        Remove-Item -LiteralPath $pages -Recurse -Force
    }
}

$expected = Get-Content -LiteralPath (Join-Path $PSScriptRoot dist dashboard.js) -Raw
for ($attempt = 0; $attempt -lt 20; $attempt++) {
    try {
        $live = Invoke-WebRequest "$origin/dashboard/dashboard.js?rev=$revision" -MaximumRedirection 0 -TimeoutSec 12
        $script = $live.Content -is [byte[]] ? [Text.Encoding]::UTF8.GetString($live.Content) : $live.Content
        if ($script.Trim() -ceq $expected.Trim()) {
            $landing = Invoke-WebRequest "$origin/?rev=$revision" -MaximumRedirection 0 -TimeoutSec 12
            $page = Invoke-WebRequest "$origin/dashboard/?rev=$revision" -MaximumRedirection 0 -TimeoutSec 12
            if ($landing.Content.Contains('href="dashboard/"') -and $page.Content.Contains('src="dashboard.js"')) {
                Write-Host "Verified $origin/dashboard/"
                return
            }
        }
    } catch { Write-Verbose $_.Exception.Message }
    Start-Sleep -Seconds 10
}
throw "Pushed $revision. The public dashboard could not be verified yet. Check the GitHub Pages deployment and domain."
