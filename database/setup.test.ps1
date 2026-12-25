#Requires -Version 7.0
# Stop at the first project lookup or creation request. Never invoke a real CLI.
$ErrorActionPreference = 'Stop'
$LASTEXITCODE = 0
function Test-Selection([string]$Response, [string]$Expected) {
    function Invoke-NeonFixture {
        switch ("$($args[0]) $($args[1])") {
            'projects list' { return $Response }
            'projects create' { throw 'create' }
            default { throw ($args[0] + ' ' + $args[1]) }
        }
    }
    function neon.cmd { Invoke-NeonFixture @args }
    function neon { Invoke-NeonFixture @args }
    try {
        & (Join-Path $PSScriptRoot 'setup.ps1') -CreateIfMissing
        throw 'Setup went past project selection'
    } catch {
        if (!$_.Exception.Message.StartsWith($Expected)) { throw }
    }
}

$one = '{"name":"open-interview","id":"sample-123"}'
$other = '{"name":"unrelated","id":"other-456"}'
Test-Selection "[$one]" 'api /projects/sample-123'
Test-Selection "[$other,$one]" 'api /projects/sample-123'
Test-Selection '[]' 'create'
Test-Selection "[$other]" 'create'
Test-Selection ('{"projects":[' + $one + '],"shared_with_you":[]}') 'api /projects/sample-123'
Test-Selection '{"projects":[]}' 'create'
Test-Selection ('{"projects":[],"shared_with_you":[' + $one + ']}') 'The matching project is shared'
Test-Selection "[$one,$one]" 'Multiple matching'
Test-Selection '{}' 'Unexpected response'
Test-Selection '[{}]' 'Incomplete Neon project list'
Write-Host 'Project selection checks passed.'
