# Encode argv explicitly: Windows PowerShell 5 otherwise strips nested quotes.
function ConvertTo-NativeArgument([AllowEmptyString()][string]$Value) {
 if($Value.Contains([char]0)){throw 'Native arguments cannot contain NUL.'}
 $escaped=[regex]::Replace($Value,'(\\*)"', {param($m) ('\' * ($m.Groups[1].Value.Length * 2 + 1)) + '"'})
 $escaped=[regex]::Replace($escaped,'(\\+)$', {param($m) '\' * ($m.Groups[1].Value.Length * 2)})
 return '"'+$escaped+'"'
}
function Invoke-NativeChecked([string]$Executable,[string[]]$ArgumentList) {
 $info=[Diagnostics.ProcessStartInfo]::new()
 $info.FileName=$Executable
 $info.WorkingDirectory=(Get-Location).ProviderPath
 $info.Arguments=($ArgumentList | ForEach-Object {ConvertTo-NativeArgument $_}) -join ' '
 $info.UseShellExecute=$false
 $info.CreateNoWindow=$true
 $info.RedirectStandardOutput=$true
 $info.RedirectStandardError=$true
 $process=[Diagnostics.Process]::Start($info)
 try {
  $stdoutTask=$process.StandardOutput.ReadToEndAsync()
  $stderrTask=$process.StandardError.ReadToEndAsync()
  $process.WaitForExit()
  $stdout=$stdoutTask.GetAwaiter().GetResult()
  $stderr=$stderrTask.GetAwaiter().GetResult()
  if($process.ExitCode -ne 0){
   $detail=((($stderr+' '+$stdout).Trim()) -replace '[\r\n]+',' ')
   if($detail.Length -gt 800){$detail=$detail.Substring(0,800)}
   if($detail){throw "Native command failed with exit code $($process.ExitCode). $detail"}
   throw "Native command failed with exit code $($process.ExitCode)."
  }
 } finally {$process.Dispose()}
}
