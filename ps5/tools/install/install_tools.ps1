# Windows installer for the localization tools (UNTESTED on Windows: written on Linux, run it and send me the output).
# usage (PowerShell, no admin needed):  powershell -ExecutionPolicy Bypass -File install_tools.ps1 [-Prefix C:\arabic-tools]
# Downloads the official GitHub release of each tool (latest). When no asset matches the pattern it prints the real
# asset names and continues, so one wrong pattern does not stop the rest. It never touches the PS5 or any game file.
param([string]$Prefix = (Join-Path $HOME 'arabic-tools'))
$ErrorActionPreference = 'Continue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
New-Item -ItemType Directory -Force -Path $Prefix | Out-Null
$results = [ordered]@{}
$tools = @(
  @{ n='UABEA';                 r='nesrak1/UABEA';                        p=@('(?i)windows.*\.zip$','(?i)win.*\.zip$') },
  @{ n='Il2CppDumper';          r='Perfare/Il2CppDumper';                 p=@('(?i)net.*\.zip$','(?i)\.zip$') },
  @{ n='repak';                 r='trumank/repak';                        p=@('(?i)repak_cli.*x86_64-pc-windows-msvc.*\.zip$','(?i)windows.*\.zip$') },
  @{ n='retoc';                 r='trumank/retoc';                        p=@('(?i)retoc.*x86_64-pc-windows-msvc.*\.zip$','(?i)windows.*\.zip$') },
  @{ n='UE4localizationsTool';  r='amrshaheen61/UE4localizationsTool';    p=@('(?i)\.zip$','(?i)\.rar$','(?i)\.7z$') },
  @{ n='GDRETools';             r='bruvzg/gdsdecomp';                     p=@('(?i)windows.*\.zip$','(?i)win.*\.zip$') },
  @{ n='UndertaleModTool';      r='UnderminersTeam/UndertaleModTool';     p=@('(?i)windows.*\.zip$','(?i)gui.*\.zip$','(?i)\.zip$') },
  @{ n='msdf-atlas-gen';        r='Chlumsky/msdf-atlas-gen';              p=@('(?i)win.*\.zip$','(?i)\.zip$') },
  @{ n='HDiffPatch';            r='sisong/HDiffPatch';                    p=@('(?i)windows.*64.*\.zip$','(?i)windows.*\.zip$') },
  @{ n='PS4PKGTool';            r='pearlxcore/PS4PKGTool';                p=@('(?i)\.zip$','(?i)\.exe$') }
)
foreach ($t in $tools) {
  try {
    $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/$($t.r)/releases/latest" -Headers @{ 'User-Agent'='arabic-tools' }
    $asset = $null
    foreach ($pat in $t.p) { $asset = $rel.assets | Where-Object { $_.name -match $pat } | Select-Object -First 1; if ($asset) { break } }
    if (-not $asset) { $results[$t.n] = "NO MATCH. Real assets: " + (($rel.assets | ForEach-Object name) -join ', '); continue }
    $dir = Join-Path $Prefix $t.n; New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $file = Join-Path $dir $asset.name
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $file -UseBasicParsing
    $sha = (Get-FileHash $file -Algorithm SHA256).Hash
    if ($file -match '\.zip$') { Expand-Archive -Force -Path $file -DestinationPath $dir }
    $results[$t.n] = "OK $($rel.tag_name)  $($asset.name)  sha256=$sha"
  } catch { $results[$t.n] = "FAILED: $($_.Exception.Message)" }
}
# Python libraries (UnityPy, shaping, fonts)
try { & python -m pip install --upgrade "UnityPy>=1.20" arabic-reshaper python-bidi fonttools Pillow freetype-py lz4 numpy | Out-Null; $results['python-libs'] = 'OK' }
catch { $results['python-libs'] = "FAILED (is Python 3 installed and on PATH?): $($_.Exception.Message)" }
# .NET 10 Desktop Runtime is required by PS4PKGTool
try { & winget install --id Microsoft.DotNet.DesktopRuntime.10 -e --accept-source-agreements --accept-package-agreements | Out-Null; $results['dotnet10-desktop'] = 'requested via winget' }
catch { $results['dotnet10-desktop'] = 'install manually: https://dotnet.microsoft.com/en-us/download/dotnet/10.0' }
"`n== result (prefix: $Prefix) =="; $results.GetEnumerator() | ForEach-Object { '{0,-24} {1}' -f $_.Key, $_.Value }
