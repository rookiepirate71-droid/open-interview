# Run only on a disposable Windows Actions runner. No compiler or runtime setup.
param([string]$Stage, [string]$Source, [string]$BuildRun, [string]$RuneHash, [string]$BloodHash)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows') {
    throw 'Only run on a disposable GitHub-hosted Windows runner'
}
$account = 'Review' + [guid]::NewGuid().ToString('N').Substring(0,10)
$parent = (Resolve-Path -LiteralPath $env:ProgramData).ProviderPath
$root = Join-Path $parent $account
$created = $false
$python = (Get-Command python.exe -CommandType Application | Select-Object -First 1).Source
$password = ConvertTo-SecureString ('Aa1!' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force
$user = New-LocalUser -Name $account -Password $password
try {
    $group = Get-LocalGroup -SID 'S-1-5-32-545'
    if (!(Get-LocalGroupMember $group | Where-Object SID -eq $user.SID)) {
        Add-LocalGroupMember -Group $group -Member $user
    }
    New-Item -Type Directory -Path $root | Out-Null
    $created = $true
    icacls $root /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' "*$($user.SID):(OI)(CI)RX" | Out-Null
    if ($LASTEXITCODE) { throw 'Cannot secure review directory' }
    $scratch = New-Item -Type Directory -Path "$root/scratch"
    icacls $scratch.FullName /grant "*$($user.SID):(OI)(CI)M" | Out-Null
    if ($LASTEXITCODE) { throw 'Cannot prepare standard user scratch directory' }
    Set-Content "$root/mode" $env:TRIAL
    Copy-Item "$PSScriptRoot/*windows.py" $root
    $arguments = '-B -u -m unittest -v test_verify_windows'
    if ($Stage) {
        if ($Source -cnotmatch '^[a-f0-9]{40}$' -or $BuildRun -notmatch '^\d+$' -or
            $RuneHash -notmatch '^[a-f0-9]{64}$' -or $BloodHash -notmatch '^[a-f0-9]{64}$') {
            throw 'Invalid candidate pins'
        }
        Copy-Item -LiteralPath $Stage -Destination "$root/stage" -Recurse
        $arguments = "-B -u fresh_windows.py --scratch scratch stage $Source $BuildRun --rune-sha256 $RuneHash --blood-sha256 $BloodHash"
    }
    $cred = [pscredential]::new("$env:COMPUTERNAME\$account", $password)
    function Invoke-ReviewProcess([string]$CommandLine) {
        $proc = Start-Process -WindowStyle Hidden -FilePath $python -ArgumentList $CommandLine -WorkingDirectory $root -Credential $cred -LoadUserProfile -PassThru -RedirectStandardOutput "$root/out.txt" -RedirectStandardError "$root/err.txt"
        if (!$proc.WaitForExit(150000)) { $proc.Kill(); throw 'Review timed out' }
        $proc.WaitForExit()
        Get-Content "$root/out.txt"
        if ($proc.ExitCode -ne 0) {
            if (!$Stage) { Get-Content "$root/err.txt" }
            throw "Standard user check failed ($($proc.ExitCode))"
        }
    }
    if (!$Stage) { Invoke-ReviewProcess '-B -c "from fresh_windows import inventory; inventory()"' }
    Invoke-ReviewProcess $arguments
    Write-Output 'Standard user checks passed'
} finally {
    Remove-LocalUser -SID $user.SID
    if ($created) {
        $item = Get-Item -LiteralPath $root -Force
        if ($item.Parent.FullName -ne $parent -or $item.Name -cne $account -or
            $item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected review directory' }
        Remove-Item -LiteralPath $item.FullName -Recurse -Force
    }
}
