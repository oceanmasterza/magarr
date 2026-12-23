# Called after successful Windows setup. These optional jobs have independent lifetimes.
$ErrorActionPreference = 'Stop'
function Get-QuietScript($Task, [string]$ExpectedFile) {
    if ($Task.Actions.Count -ne 1 -or $Task.Principal.LogonType -ne 'Interactive' -or
        $Task.Principal.RunLevel -ne 'Limited') { return }
    $action = $Task.Actions[0]
    if ($action.Execute -notin @('powershell.exe', "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe")) { return }
    if ($action.Arguments -notmatch '^(?:\s*-(?:NoProfile|NonInteractive|WindowStyle\s+Hidden|ExecutionPolicy\s+Bypass)\s+)+-File\s+(?:"([^"]+)"|(\S+))\s*$') { return }
    $file = [string]$Matches[1] + [string]$Matches[2]
    if ($file -match '^[A-Za-z]:\\' -and [IO.Path]::GetFileName($file) -eq $ExpectedFile -and
        (Test-Path -LiteralPath $file -PathType Leaf)) { return $file }
}

function Install-QuietLauncher {
    # Keep outside Magarr's uninstall tree so a standalone Relay job survives removal.
    $dir = Join-Path $env:ProgramFiles 'Magarr Task Launcher'
    $exe = Join-Path $dir 'QuietPowerShell-v1.exe'
    if (!(Test-Path -LiteralPath $exe)) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        Add-Type -OutputAssembly $exe -OutputType WindowsApplication -TypeDefinition @"
using System;
using System.Diagnostics;
using System.IO;
class QuietPowerShell {
    static int Main(string[] args) {
        if (args.Length != 1 || args[0].Contains("\"") || !File.Exists(args[0])) return 2;
        var info = new ProcessStartInfo {
            FileName = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
            Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + args[0] + "\"",
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        try {
            using (var child = Process.Start(info)) {
                child.StandardInput.Close();
                child.BeginOutputReadLine();
                child.BeginErrorReadLine();
                child.WaitForExit();
                return child.ExitCode;
            }
        } catch (Exception) { return 1; }
    }
}
"@
    }
    return $exe
}

$jobs = @{
    'Magarr Discovery Helpers' = 'Start-DiscoveryHelpers.ps1'
    'Relay Source Backup' = 'Backup-Source.ps1'
}
$failed = $false
foreach ($task in Get-ScheduledTask -TaskPath '\') {
    if (!$jobs.ContainsKey($task.TaskName)) { continue }
    try {
        $scriptPath = Get-QuietScript $task $jobs[$task.TaskName]
        if (!$scriptPath) { continue }
        $options = @{ Execute = Install-QuietLauncher; Argument = '"' + $scriptPath + '"' }
        if ($task.Actions[0].WorkingDirectory) { $options.WorkingDirectory = $task.Actions[0].WorkingDirectory }
        Set-ScheduledTask -TaskName $task.TaskName -TaskPath '\' -Action (New-ScheduledTaskAction @options) | Out-Null
    } catch {
        Write-Warning $_
        $failed = $true
    }
}
if ($failed) { throw 'Could not update one or more background jobs.' }
