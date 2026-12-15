param(
    [Parameter(Mandatory = $true)][string]$App,
    [string]$Version = '0.2.0'
)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw 'Run this smoke check on Windows.'
}
$App = (Resolve-Path -LiteralPath $App).ProviderPath
$resources = Join-Path (Split-Path -Parent $App) 'resources'
$ffmpeg = Join-Path $resources 'bin\ffmpeg.exe'
$ffprobe = Join-Path $resources 'bin\ffprobe.exe'
$profile = Join-Path ([IO.Path]::GetTempPath()) ('Titan smoke ' + [Guid]::NewGuid().ToString('N'))
$null = [IO.Directory]::CreateDirectory($profile)
$runtime = @{}
$proc = $null
try {
    foreach ($key in 'TITAN_DESKTOP_PROFILE', 'TITAN_DESKTOP_SMOKE_REPORT', 'TITAN_DATA_DIR', 'TITAN_SPEECH_DIR', 'ELECTRON_RUN_AS_NODE') {
        $runtime[$key] = [Environment]::GetEnvironmentVariable($key)
    }
    $env:TITAN_DESKTOP_PROFILE = $profile
    $env:TITAN_DESKTOP_SMOKE_REPORT = Join-Path $profile 'smoke.json'
    $env:TITAN_DATA_DIR = Join-Path $profile 'data'
    $env:TITAN_SPEECH_DIR = Join-Path $profile 'speech'
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

    $proc = Start-Process -PassThru -WindowStyle Hidden -FilePath $App -WorkingDirectory (Split-Path -Parent $App)
    if (-not $proc.WaitForExit(50000)) {
        throw 'Packaged Titan did not close within 50 seconds.'
    }
    if ($proc.ExitCode -ne 0) {
        throw ('Packaged Titan exited with code ' + $proc.ExitCode)
    }
    $out = Get-Content -Raw -LiteralPath $env:TITAN_DESKTOP_SMOKE_REPORT | ConvertFrom-Json
    if (!$out.packaged -or $out.platform -ne 'win32' -or $out.arch -ne 'x64' -or $out.version -ne $Version -or !$out.renderer.ui -or !$out.renderer.sandboxed -or !$out.renderer.health.ok -or !$out.renderer.health.ffmpeg) {
        throw 'Smoke report did not verify the installed application, UI, sandbox and media health.'
    }

    $movie = Join-Path $profile 'fixture.mp4'
    $png = Join-Path $profile 'fixture.png'
    & $ffmpeg -v error -y -f image2 -loop 1 -framerate 30 -i (Join-Path $resources 'app/public/titan-192.png') -f lavfi -i 'sine=frequency=440:sample_rate=48000' -t 1 -c:v libx264 -pix_fmt yuv420p -c:a aac -threads 2 $movie
    if ($LASTEXITCODE -ne 0) { throw 'Bundled FFmpeg could not encode H.264/AAC.' }
    $info = & $ffprobe -v error -show_streams -of json $movie | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or !($info.streams | Where-Object { $_.codec_name -eq 'h264' -and $_.nb_frames -eq '30' }) -or !($info.streams | Where-Object { $_.codec_name -eq 'aac' })) {
        throw 'Bundled FFprobe did not find the expected video and audio.'
    }
    & $ffmpeg -v error -y -i $movie -vf 'fps=1,scale=96:72' -frames:v 1 -update 1 $png
    if ($LASTEXITCODE -ne 0) { throw 'Bundled FFmpeg could not create PNG frames.' }
    $still = & $ffprobe -v error -protocol_whitelist file -format_whitelist png_pipe -show_streams -of json $png | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or $still.streams[0].width -ne 96 -or $still.streams[0].height -ne 72) {
        throw 'Bundled FFprobe could not import PNG frames.'
    }
    & $ffmpeg -nostdin -v error -i $movie -vn -af 'volume=0.5,astats=metadata=0:reset=0' -f null -
    if ($LASTEXITCODE -ne 0) { throw 'Bundled FFmpeg could not analyze audio.' }

    $out | ConvertTo-Json -Depth 6
    Write-Output 'Windows smoke passed: packaged app, local API, H.264/AAC, PNG, audio analysis.'
} finally {
    if ($proc -and !$proc.HasExited) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        $null = $proc.WaitForExit(5000)
    }
    foreach ($key in $runtime.Keys) {
        [Environment]::SetEnvironmentVariable($key, $runtime[$key])
    }
    if (Test-Path -LiteralPath $profile -PathType Container) {
        $resolved = (Resolve-Path -LiteralPath $profile).ProviderPath
        $parent = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath
        if ((Split-Path -Parent $resolved) -eq $parent.TrimEnd([char]92) -and
            (Split-Path -Leaf $resolved) -match '^Titan smoke [a-f0-9]{32}$') {
            Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}
