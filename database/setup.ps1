#Requires -Version 7.0
[CmdletBinding(DefaultParameterSetName='Discover')]
param(
    [Parameter(ParameterSetName='Existing', Mandatory)]
    [ValidatePattern('^[a-z0-9][a-z0-9-]+$')] [string]$ProjectId,
    [Parameter(ParameterSetName='Discover')] [switch]$CreateIfMissing,
    [ValidatePattern('^[a-zA-Z0-9_-]+$')] [string]$Branch
)

$ErrorActionPreference = 'Stop'
$origin = 'https://voice-voice.online'
$cli = if ($IsWindows) { 'neon.cmd' } else { 'neon' }

function Invoke-NeonJson([string[]]$Arguments) {
    $raw = & $cli @Arguments --output json
    if ($LASTEXITCODE -ne 0) { throw "Neon $($Arguments[0]) $($Arguments[1]) failed. Check the active Neon CLI profile." }
    $body = ($raw -join "`n").Trim()
    if ($body -eq 'Neon Auth is not configured for this branch') { return $null }
    return ConvertFrom-Json -InputObject $body -NoEnumerate
}

function Invoke-AuthChange([string[]]$Arguments) {
    & $cli neon-auth @Arguments @target | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Neon Auth $($Arguments[0]) failed." }
}

if (!$ProjectId) {
    $list = Invoke-NeonJson @('projects', 'list')
    # With an organization selected, Neon returns just the owned projects array.
    if ($list -is [array]) { $list = @{ projects = $list; shared_with_you = @() } }
    $shared = $list.shared_with_you ?? @()
    if ($list.projects -isnot [array] -or $shared -isnot [array]) {
        throw 'Unexpected response from neon projects list. No project was created.'
    }
    $projects = $list.projects + $shared
    foreach ($item in $projects) {
        if (!$item.id -or !$item.name) { throw 'Incomplete Neon project list. No project was created.' }
    }
    $candidates = @($projects | Where-Object { $_.name -match '^(open[-_ ]?interview|voice-voice(\.online)?)$' })
    if ($candidates.Count -gt 1) { throw 'Multiple matching Neon projects. Specify -ProjectId.' }
    if ($candidates.Count -eq 1 -and $candidates[0].id -notin $list.projects.id) {
        throw 'The matching project is shared. Specify -ProjectId to target it explicitly.'
    } elseif ($candidates.Count -eq 1) {
        $ProjectId = $candidates[0].id
    } elseif ($CreateIfMissing -and !$Branch) {
        $created = Invoke-NeonJson @('projects', 'create', '--name', 'open-interview', '--database', 'neondb', '--region-id', 'aws-ap-southeast-1', '--no-secrets')
        $ProjectId = $created.project.id
    } else {
        throw 'No Open Interview project found. Supply -ProjectId or use -CreateIfMissing for a dedicated project.'
    }
}

if ($ProjectId -notmatch '^[a-z0-9][a-z0-9-]+$') { throw 'Neon did not return a valid project ID.' }
$project = (Invoke-NeonJson @('api', "/projects/$ProjectId")).project
if ($project.id -ne $ProjectId -or $null -eq $project.settings) { throw 'Could not verify the Neon project settings.' }
if ($project.region_id -notlike 'aws-*' -or $project.settings.allowed_ips.ips -or $project.settings.block_public_connections) {
    throw 'Managed Auth needs a supported AWS project without IP Allow or blocked public connections. Network protections were left intact.'
}
$branches = Invoke-NeonJson @('branches', 'list', '--project-id', $ProjectId)
$matching = @($branches | Where-Object {
    if ($Branch) { $Branch -cin @($_.name, $_.id) } else { $_.default -eq $true }
})
if ($matching.Count -ne 1 -or $matching[0].id -notmatch '^br-[a-z0-9-]+$') {
    throw 'Could not verify the selected database branch.'
}
$selected = $matching[0]
Write-Host "Using $($project.name) ($ProjectId) / $($selected.name) / neondb"
$target = @('--project-id', $ProjectId, '--branch', $selected.id)
$statusArgs = @('neon-auth', 'status') + $target
$auth = Invoke-NeonJson $statusArgs
$newAuth = !$auth
if ($newAuth) {
    Invoke-AuthChange @('enable', '--database-name', 'neondb')
    $auth = Invoke-NeonJson $statusArgs
}
if ($auth.branch_id -ne $selected.id -or $auth.db_name -ne 'neondb' -or $auth.auth_provider -ne 'better_auth' -or !$auth.base_url -or !$auth.jwks_url) {
    throw 'Expected managed Better Auth on the selected branch and database. Check Neon Auth settings.'
}
if ($newAuth) {
    Invoke-AuthChange @('config', 'email-password', 'update', '--require-email-verification', '--email-verification-method', 'otp')
    Invoke-AuthChange @('domain', 'allow-localhost', 'disable')
}
$email = Invoke-NeonJson (@('neon-auth', 'config', 'email-password', 'get') + $target)
if (!$email.enabled -or $email.disable_sign_up -ne $false -or ($newAuth -and (!$email.require_email_verification -or $email.email_verification_method -ne 'otp'))) {
    throw 'Check email sign-in, verification and new account registration in Neon Auth.'
}
$provider = Invoke-NeonJson (@('neon-auth', 'config', 'email-provider', 'get') + $target)

# Keep database credentials inside the CLI's embedded psql process.
Push-Location -LiteralPath $PSScriptRoot
try {
    & $cli psql $selected.id --project-id $ProjectId --database-name neondb --ssl verify-full --fallback -- -X -v ON_ERROR_STOP=1 -f verify-auth.sql -f schema.sql
    if ($LASTEXITCODE -ne 0) { throw 'Database verification or migration failed.' }
} finally {
    Pop-Location
}

$domainArgs = @('neon-auth', 'domain', 'list') + $target
$domains = Invoke-NeonJson $domainArgs
if ($origin -notin $domains.domain) {
    Invoke-AuthChange @('domain', 'add', $origin)
    $domains = Invoke-NeonJson $domainArgs
}
if ($origin -notin $domains.domain) { throw 'The website origin was not registered.' }
@{ projectId = $ProjectId; branch = $selected.id; authUrl = $auth.base_url } |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot '.env.neon.json') -Encoding utf8
Write-Host "Verified account, session, verification and statistics tables. Trusted origin $origin"
Write-Host "NEON_AUTH_BASE_URL=$($auth.base_url)"
if ($provider.type -ne 'standard') { Write-Warning 'Configure custom SMTP in Neon Auth before public launch.' }
