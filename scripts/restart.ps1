# dev helper: stop the server on the port (and agent CLIs it spawned), then start it again
# The server is created through WMI (Win32_Process.Create) so it does not belong to the calling
# shell's job object; otherwise it is killed when the shell session that started it is cleaned up.
param([int]$Port = 8787)
$root = Split-Path -Parent $PSScriptRoot
$conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
foreach ($c in $conns) { try { Stop-Process -Id $c.OwningProcess -Force -ErrorAction Stop } catch {} }
Get-CimInstance Win32_Process -Filter "Name='claude.exe'" | Where-Object { $_.CommandLine -like '*--strict-mcp-config*' -and $_.CommandLine -like '* -p *' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {} }
Start-Sleep -Milliseconds 800
$node = (Get-Command node).Source
$cmd = "cmd.exe /c `"`"$node`" server\index.js > data\server.log 2> data\server.err.log`""
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; CurrentDirectory = $root }
if ($r.ReturnValue -ne 0) { Write-Output "start failed: $($r.ReturnValue)" }
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Milliseconds 500
  if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { break }
}
Get-Content "$root\data\server.err.log" -Tail 8
(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Measure-Object).Count
