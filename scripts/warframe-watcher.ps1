param(
    [Parameter(Mandatory = $true)][string]$ConfigPath,
    [Parameter(Mandatory = $true)][string]$ExpectedExecutable
)

$ErrorActionPreference = 'Stop'
$configFile = [IO.Path]::GetFullPath($ConfigPath)
$expectedPath = [IO.Path]::GetFullPath($ExpectedExecutable)
$dataDirectory = [IO.Path]::GetDirectoryName($configFile)
$heartbeatFile = [IO.Path]::Combine($dataDirectory, 'warframe-watcher-heartbeat.json')
$logDirectory = [IO.Path]::Combine($dataDirectory, 'logs')
$logFile = [IO.Path]::Combine($logDirectory, 'warframe-watcher.log')
$logPreviousFile = [IO.Path]::Combine($logDirectory, 'warframe-watcher.old.log')
$logMaxBytes = 262144
$heartbeatIntervalSeconds = 30
# The app restarts a watcher whose heartbeat is older than this, so a holder
# younger than this is a healthy one and a repeat run need not wait for it.
$heartbeatFreshSeconds = 120
$mutexWaitMs = 20000
$hash = [Security.Cryptography.SHA256]::Create()
try { $key = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($configFile))).Replace('-', '') }
finally { $hash.Dispose() }

# Logging must never stop the watcher: every failure here is swallowed.
function Write-WatcherLog([string]$Message) {
    try {
        $text = [regex]::Replace($Message, '(?i)([a-z]:[\\/]+Users[\\/]+)[^\\/:\r\n]+', '$1[redacted]')
        $line = '{0} [{1}] {2}' -f [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ'), $PID, $text
        if (-not [IO.Directory]::Exists($logDirectory)) { [void][IO.Directory]::CreateDirectory($logDirectory) }
        try {
            $existing = New-Object IO.FileInfo $logFile
            if ($existing.Exists -and $existing.Length -ge $logMaxBytes) {
                [IO.File]::Delete($logPreviousFile)
                [IO.File]::Move($logFile, $logPreviousFile)
            }
        } catch { }
        $share = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
        $stream = New-Object IO.FileStream($logFile, [IO.FileMode]::Append, [IO.FileAccess]::Write, $share)
        try {
            $bytes = (New-Object Text.UTF8Encoding($false)).GetBytes($line + "`r`n")
            $stream.Write($bytes, 0, $bytes.Length)
        } finally { $stream.Dispose() }
    } catch { }
}

# Returns state 'ok' with the parsed config, 'missing' when the file is gone, or
# 'invalid' when it exists but cannot be used (being rewritten, truncated, odd values).
function Read-WatcherConfig {
    $state = 'missing'
    for ($attempt = 0; $attempt -lt 3; $attempt++) {
        try {
            if (-not [IO.File]::Exists($configFile)) {
                $state = 'missing'
            } else {
                $state = 'invalid'
                $parsed = [IO.File]::ReadAllText($configFile) | ConvertFrom-Json
                if ($parsed -is [Management.Automation.PSCustomObject]) {
                    if ($parsed.enabled -ne $true) { return @{ state = 'ok'; config = $parsed } }
                    $grace = $parsed.exitGraceMs
                    $graceUsable = ($grace -is [int] -or $grace -is [long] -or $grace -is [double]) -and $grace -gt 0 -and $grace -le 60000
                    if ($parsed.executable -is [string] -and $parsed.executable.Trim().Length -gt 0 -and $graceUsable) {
                        return @{ state = 'ok'; config = $parsed }
                    }
                }
            }
        } catch { }
        if ($attempt -lt 2) { Start-Sleep -Milliseconds 200 }
    }
    return @{ state = $state; config = $null }
}

function Test-AppRunning($Config) {
    if ($null -eq $Config.appPid -or $Config.appPid -le 0) { return $false }
    try {
        $candidate = Get-Process -Id $Config.appPid -ErrorAction Stop
        if ($candidate.SessionId -ne $sessionId) { return $false }
        if (-not $candidate.Path) { return $null }
        return [String]::Equals([IO.Path]::GetFullPath($candidate.Path), $expectedPath, [StringComparison]::OrdinalIgnoreCase)
    } catch {
        if ($_.CategoryInfo.Category -eq [Management.Automation.ErrorCategory]::ObjectNotFound) { return $false }
        return $null
    }
}

# Warframe's launcher runs Warframe.x64.exe with -applet: for its content update.
# One Win32_Process query took 150 to 290 ms on 2026-09-24, hence the cache.
function Test-GameCommandLine($Candidate) {
    try {
        $found = @(Get-CimInstance Win32_Process -Filter "ProcessId=$($Candidate.Id)" -Property CommandLine -OperationTimeoutSec 5)
    } catch { return $true }
    if ($found.Count -eq 0) { return $null }
    $line = $found[0].CommandLine
    return -not ($line -and $line.IndexOf('-applet:', [StringComparison]::OrdinalIgnoreCase) -ge 0)
}

function Get-GameState {
    try {
        $unknown = $false
        $candidates = @()
        foreach ($candidate in @(Get-Process -ErrorAction Stop)) {
            if ($candidate.ProcessName -ne 'Warframe.x64') { continue }
            try {
                if ($candidate.SessionId -eq $sessionId) { $candidates += $candidate }
            } catch { $unknown = $true }
        }
        $game = $false
        $known = @{}
        foreach ($candidate in $candidates) {
            $verdictKey = "$($candidate.Id)"
            try {
                $started = $candidate.StartTime
                if ($started) { $verdictKey = "$($candidate.Id):$($started.Ticks)" }
            } catch { }
            if ($script:gameVerdicts.ContainsKey($verdictKey)) {
                $verdict = $script:gameVerdicts[$verdictKey]
            } else {
                $verdict = Test-GameCommandLine $candidate
            }
            if ($null -eq $verdict) { continue }
            $known[$verdictKey] = $verdict
            if ($verdict) { $game = $true }
        }
        $script:gameVerdicts = $known
        if ($game) { return $true }
        if ($unknown) { return $null }
        return $false
    } catch { return $null }
}

# The app reads this file to tell whether the watcher is alive. Written through a
# temporary file so a reader never sees half of it.
$script:lastHeartbeat = [DateTime]::MinValue
$script:heartbeatWritten = $false
$script:heartbeatFailed = $false
function Write-Heartbeat {
    $now = [DateTime]::UtcNow
    if (($now - $script:lastHeartbeat).TotalSeconds -lt $heartbeatIntervalSeconds) { return }
    $script:lastHeartbeat = $now
    $temporary = "$heartbeatFile.$PID.tmp"
    try {
        $json = ConvertTo-Json -InputObject @{
            pid = $PID
            revision = "$script:revision"
            timestamp = $now.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
        } -Compress
        [IO.File]::WriteAllText($temporary, $json)
        if ([IO.File]::Exists($heartbeatFile)) { [IO.File]::Replace($temporary, $heartbeatFile, [NullString]::Value) }
        else { [IO.File]::Move($temporary, $heartbeatFile) }
        $script:heartbeatWritten = $true
        $script:heartbeatFailed = $false
    } catch {
        try { [IO.File]::Delete($temporary) } catch { }
        if (-not $script:heartbeatFailed) {
            $script:heartbeatFailed = $true
            Write-WatcherLog "heartbeat write failed: $($_.Exception.Message)"
        }
    }
}

# True when a watcher of this config's revision is alive: a repeat run from the
# sign-in task's schedule then has nothing to take over and can leave at once.
function Test-CurrentWatcherAlive($Revision) {
    try {
        $beat = [IO.File]::ReadAllText($heartbeatFile) | ConvertFrom-Json
        if ($null -eq $beat -or -not $Revision -or "$($beat.revision)" -ne "$Revision") { return $false }
        $stamp = $beat.timestamp
        if ($stamp -isnot [DateTime]) {
            $parsedStamp = [DateTime]::MinValue
            $styles = [Globalization.DateTimeStyles]::AssumeUniversal -bor [Globalization.DateTimeStyles]::AdjustToUniversal
            if (-not [DateTime]::TryParse("$stamp", [Globalization.CultureInfo]::InvariantCulture, $styles, [ref]$parsedStamp)) { return $false }
            $stamp = $parsedStamp
        }
        return [Math]::Abs(([DateTime]::UtcNow - $stamp.ToUniversalTime()).TotalSeconds) -le $heartbeatFreshSeconds
    } catch { return $false }
}

function Enter-WatcherMutex([int]$Milliseconds) {
    try { return $mutex.WaitOne($Milliseconds) }
    catch [Threading.AbandonedMutexException] {
        Write-WatcherLog 'the previous watcher ended without releasing the lock; taking it over'
        return $true
    }
}

$gameVerdicts = @{}
$revision = $null
$mutex = New-Object Threading.Mutex($false, "Local\WFHelperWarframeWatcher-$key")
$ownsMutex = $false
try {
    Write-WatcherLog "watcher starting; config=$([IO.Path]::GetFileName($configFile)) executable=$expectedPath"
    $first = Read-WatcherConfig
    if ($first.state -eq 'missing') {
        Write-WatcherLog 'exit: the config file is gone'
        exit 0
    }
    if ($first.state -eq 'ok' -and $first.config.enabled -ne $true) {
        Write-WatcherLog 'exit: automatic launch is turned off'
        exit 0
    }
    $startRevision = if ($first.state -eq 'ok') { "$($first.config.revision)" } else { '' }
    Write-WatcherLog "config revision=$(if ($startRevision) { $startRevision.Substring(0, [Math]::Min(12, $startRevision.Length)) } else { 'unreadable' })"
    # The sign-in task also runs this script on a schedule. Another holder of the
    # same revision with a fresh heartbeat is a healthy watcher, so that run leaves
    # at once. Any other holder is one retiring after an update (older revision) or
    # one that has not written its first heartbeat, so wait for it to let go.
    $ownsMutex = Enter-WatcherMutex 0
    if (-not $ownsMutex) {
        if (Test-CurrentWatcherAlive $startRevision) {
            Write-WatcherLog 'exit: another watcher with this revision is already running'
            exit 0
        }
        Write-WatcherLog "another watcher holds the lock; waiting up to $($mutexWaitMs / 1000) s for it to finish"
        $waitStart = [DateTime]::UtcNow
        $ownsMutex = Enter-WatcherMutex $mutexWaitMs
        $waited = [int]([DateTime]::UtcNow - $waitStart).TotalMilliseconds
        if (-not $ownsMutex) {
            Write-WatcherLog "exit: the other watcher still holds the lock after $waited ms"
            exit 0
        }
        Write-WatcherLog "took over the lock after $waited ms"
    }
    $sessionId = (Get-Process -Id $PID -ErrorAction Stop).SessionId
    # Known before the first heartbeat, which carries it for repeat runs to compare.
    $settled = Read-WatcherConfig
    if ($settled.state -eq 'ok') { $revision = $settled.config.revision }
    $launchedForSession = $false
    $absentSince = $null
    $lastGood = $null
    $configProblem = $false
    $executableMissing = $false
    $nextLaunchAttempt = [DateTime]::MinValue
    $exitReason = $null
    while ($true) {
        Write-Heartbeat
        $read = Read-WatcherConfig
        if ($read.state -eq 'missing') { $exitReason = 'the config file is gone'; break }
        if ($read.state -eq 'invalid') {
            # Kept: the app rewrites this file in place, and an update can leave it half written.
            if (-not $configProblem) {
                $configProblem = $true
                Write-WatcherLog "the config file cannot be used; $(if ($lastGood) { 'keeping the last good config' } else { 'waiting for a good config' }) and retrying"
            }
            if ($null -eq $lastGood) { Start-Sleep -Seconds 2; continue }
            $config = $lastGood
        } else {
            if ($configProblem) {
                $configProblem = $false
                Write-WatcherLog 'the config file is usable again'
            }
            $config = $read.config
            if ($config.enabled -eq $true) { $lastGood = $config }
        }
        if ($config.enabled -ne $true) { $exitReason = 'automatic launch is turned off'; break }
        if ($null -eq $revision) { $revision = $config.revision }
        if ($config.revision -ne $revision) { $exitReason = 'a newer watcher revision took over'; break }
        if (-not [String]::Equals([IO.Path]::GetFullPath($config.executable), $expectedPath, [StringComparison]::OrdinalIgnoreCase)) {
            $exitReason = "the configured executable is $($config.executable), not this install's"
            break
        }
        # An update replaces the executable: wait it out, never launch a missing file.
        if (-not [IO.File]::Exists($expectedPath)) {
            if (-not $executableMissing) {
                $executableMissing = $true
                Write-WatcherLog 'the executable is missing (an update may be running); waiting for it'
            }
            Start-Sleep -Seconds 2
            continue
        }
        if ($executableMissing) {
            $executableMissing = $false
            Write-WatcherLog 'the executable is back'
        }
        $game = Get-GameState
        if ($null -eq $game) {
            $absentSince = $null
        } elseif ($game) {
            $absentSince = $null
            if (-not $launchedForSession -and [DateTime]::UtcNow -ge $nextLaunchAttempt) {
                $appRunning = Test-AppRunning $config
                if ($null -eq $appRunning) { Start-Sleep -Seconds 2; continue }
                if (-not $appRunning) {
                    try {
                        Start-Process -FilePath $expectedPath -ArgumentList $config.arguments | Out-Null
                        Write-WatcherLog 'Warframe is running; launched WFHelper'
                    } catch {
                        Write-WatcherLog "launching WFHelper failed: $($_.Exception.Message)"
                        $nextLaunchAttempt = [DateTime]::UtcNow.AddSeconds(10)
                        Start-Sleep -Seconds 2
                        continue
                    }
                } else {
                    Write-WatcherLog 'Warframe is running; WFHelper is already open'
                }
                $launchedForSession = $true
            }
        } else {
            if ($null -eq $absentSince) { $absentSince = [DateTime]::UtcNow }
            if (([DateTime]::UtcNow - $absentSince).TotalMilliseconds -ge $config.exitGraceMs) { $launchedForSession = $false }
        }
        Start-Sleep -Seconds 2
    }
    Write-WatcherLog "exit: $exitReason"
} catch {
    Write-WatcherLog "exit with an error: $($_.Exception.Message)"
    exit 1
} finally {
    if ($ownsMutex) {
        # Gone before the lock is released, so a successor never has its own file removed.
        if ($script:heartbeatWritten) { try { [IO.File]::Delete($heartbeatFile) } catch { } }
        try { $mutex.ReleaseMutex() } catch { }
    }
    $mutex.Dispose()
}
