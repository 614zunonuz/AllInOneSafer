#requires -Version 5.1
[CmdletBinding()]
param(
    [switch]$InstallOnly,
    [switch]$ForceDownload,
    [switch]$NoShortcut,
    [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false) } catch { }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Write-Step { param([string]$m) Write-Host "`n==> $m" -ForegroundColor Cyan }
function Write-Ok   { param([string]$m) Write-Host "  [OK] $m" -ForegroundColor Green }
function Write-Info { param([string]$m) Write-Host "       $m" -ForegroundColor Gray }
function Write-Warn2 { param([string]$m) Write-Host "  [!]  $m" -ForegroundColor Yellow }
function Fail { param([string]$m) throw $m }

function Resolve-LocalPath {
    param([string]$p)
    if ([IO.Path]::IsPathRooted($p)) { return [IO.Path]::GetFullPath($p) }
    return [IO.Path]::GetFullPath((Join-Path $PSScriptRoot $p))
}

function Normalize-Path {
    param([string]$p)
    return ([IO.Path]::GetFullPath($p)).TrimEnd('\', '/').Replace('/', '\').ToLowerInvariant()
}

# ---------------------------------------------------------------- CDP helpers
function Invoke-CdpCommand {
    param(
        [System.Net.WebSockets.ClientWebSocket]$Socket,
        [int]$Id,
        [string]$Method,
        [hashtable]$Params = @{}
    )

    $payload = @{ id = $Id; method = $Method; params = $Params } | ConvertTo-Json -Depth 10 -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
    $ct = [Threading.CancellationToken]::None
    $Socket.SendAsync([ArraySegment[byte]]::new($bytes), [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $ct).GetAwaiter().GetResult() | Out-Null

    $buffer = New-Object byte[] 65536
    while ($true) {
        $ms = New-Object IO.MemoryStream
        do {
            $receive = $Socket.ReceiveAsync([ArraySegment[byte]]::new($buffer), $ct).GetAwaiter().GetResult()
            if ($receive.MessageType -eq [System.Net.WebSockets.WebSocketMessageType]::Close) {
                Fail '크로미움 디버깅 연결이 종료되었습니다.'
            }
            $ms.Write($buffer, 0, $receive.Count)
        } while (-not $receive.EndOfMessage)

        $text = [Text.Encoding]::UTF8.GetString($ms.ToArray())
        if ([string]::IsNullOrWhiteSpace($text)) { continue }
        $message = $text | ConvertFrom-Json
        if ($null -ne $message.id -and [int]$message.id -eq $Id) { return $message }
    }
}

# ------------------------------------------------------------ version / download
function Find-ChromiumSnapshotRevision {
    param([int]$BranchPosition)

    $listUrl = "https://storage.googleapis.com/chromium-browser-snapshots/?prefix=Win_x64/&marker=Win_x64/$BranchPosition/&max-keys=200"
    $xml = Invoke-RestMethod -Uri $listUrl -TimeoutSec 60
    $keys = @($xml.ListBucketResult.Contents | ForEach-Object { [string]$_.Key })
    $best = $null
    foreach ($key in $keys) {
        if ($key -match '^Win_x64/(\d+)/chrome-win\.zip$') {
            $rev = [int]$Matches[1]
            if ($rev -ge $BranchPosition -and ($null -eq $best -or $rev -lt $best)) {
                $best = $rev
            }
        }
    }
    return $best
}

function Get-DesiredChromium {
    param($Cfg)

    $requested = [string]$Cfg.chrome.version
    $revision = $null
    if ($requested -and $requested -ne 'latest' -and $requested -ne 'auto') {
        Write-Info "지정 버전 사용: $requested"
        if ($requested -match '^r?(\d+)$') {
            $revision = $Matches[1]
        }
        else {
            $enc = [Uri]::EscapeDataString($requested)
            $info = Invoke-RestMethod -Uri "https://chromiumdash.appspot.com/fetch_version?version=$enc" -TimeoutSec 60
            $pos = [int]$info.chromium_main_branch_position
            if ($pos -le 0) { Fail "지정한 버전을 찾을 수 없습니다: $requested" }
            $revision = Find-ChromiumSnapshotRevision -BranchPosition $pos
            if (-not $revision) { Fail "지정한 버전($requested, branch pos $pos)에 해당하는 Chromium 스냅샷을 찾을 수 없습니다." }
            Write-Info "지정 버전 $requested (branch pos $pos) -> Chromium r$revision"
        }
    }
    else {
        $channel = [string]$Cfg.chrome.channel
        if (-not $channel) { $channel = 'Stable' }
        if ($channel -ne 'snapshot' -and $channel -ne 'latest') {
            try {
                $enc = [Uri]::EscapeDataString($channel)
                $releases = Invoke-RestMethod -Uri "https://chromiumdash.appspot.com/fetch_releases?channel=$enc&platform=Windows&num=1" -TimeoutSec 60
                $entry = @($releases)[0]
                $pos = [int]$entry.chromium_main_branch_position
                if ($pos -gt 0) {
                    $revision = Find-ChromiumSnapshotRevision -BranchPosition $pos
                    if ($revision) {
                        Write-Info "채널 $channel 기준 버전: $($entry.version) (branch pos $pos) -> Chromium r$revision"
                    }
                }
            }
            catch {
                Write-Warn2 "채널 $channel 기준 버전 조회 실패 ($($_.Exception.Message)) — 최신 스냅샷(LAST_CHANGE)을 사용합니다."
            }
        }
        if (-not $revision) {
            $revision = ([string](Invoke-RestMethod -Uri 'https://storage.googleapis.com/chromium-browser-snapshots/Win_x64/LAST_CHANGE' -TimeoutSec 60)).Trim()
            if ($revision -notmatch '^\d+$') { Fail "유효하지 않은 Chromium LAST_CHANGE 응답: $revision" }
            Write-Info "최신 Chromium 스냅샷(LAST_CHANGE) 선택: r$revision"
        }
    }

    $url = "https://storage.googleapis.com/chromium-browser-snapshots/Win_x64/$revision/chrome-win.zip"
    return [pscustomobject]@{ Version = "r$revision"; Url = $url }
}

function Find-ChromeExe {
    param([string]$Directory, [string]$Version)

    if ($Version) {
        $exact = Join-Path $Directory ("chromium-" + $Version)
        if (Test-Path $exact) {
            $hit = Get-ChildItem -Path $exact -Recurse -Filter 'chrome.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($hit) { return $hit.FullName }
        }
    }

    $folders = Get-ChildItem -Path $Directory -Directory -Filter 'chromium-*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending
    foreach ($folder in $folders) {
        $hit = Get-ChildItem -Path $folder.FullName -Recurse -Filter 'chrome.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($hit) { return $hit.FullName }
    }
    return $null
}

function Install-Chromium {
    param($Desired, [string]$RuntimeDir, [string]$DownloadDir, [switch]$Force)

    $existing = Find-ChromeExe -Directory $RuntimeDir -Version $Desired.Version
    if ($existing -and -not $Force) {
        Write-Ok "이미 설치되어 있습니다: $($Desired.Version)"
        return $existing
    }

    Write-Step "크로미움(Chromium) $($Desired.Version) 다운로드"
    $zip = Join-Path $DownloadDir ("chromium-win64-" + $Desired.Version + ".zip")
    if ((-not (Test-Path $zip)) -or $Force) {
        Write-Info $Desired.Url
        & curl.exe -fL --retry 3 --connect-timeout 20 --output $zip $Desired.Url
        if ($LASTEXITCODE -ne 0) { Fail "다운로드 실패 (curl exit code $LASTEXITCODE)" }
        $item = Get-Item $zip
        if ($item.Length -lt 50MB) { Fail "다운로드 파일이 너무 작습니다: $($item.Length) bytes" }
    }
    else {
        Write-Info "캐시된 ZIP 사용: $zip"
    }

    $dest = Join-Path $RuntimeDir ("chromium-" + $Desired.Version)
    if (Test-Path $dest) { Remove-Item -Path $dest -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $dest | Out-Null

    Write-Info "압축 해제 중... (수십 초 소요될 수 있습니다)"
    $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
    if ($tar) {
        & tar.exe -xf $zip -C $dest
        if ($LASTEXITCODE -ne 0) { Expand-Archive -Path $zip -DestinationPath $dest -Force }
    }
    else {
        Expand-Archive -Path $zip -DestinationPath $dest -Force
    }

    $exe = Get-ChildItem -Path $dest -Recurse -Filter 'chrome.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $exe) { Fail '압축 해제 후 chrome.exe를 찾을 수 없습니다.' }
    Write-Ok "설치 완료: $($exe.FullName)"
    return $exe.FullName
}

function Ensure-ExtensionFolders {
    param($Cfg)
    foreach ($ext in @($Cfg.extensions)) {
        $path = Resolve-LocalPath $ext.path
        $manifest = Join-Path $path 'manifest.json'
        if (Test-Path $manifest) { continue }

        if ($ext.PSObject.Properties['source'] -and $ext.source) {
            $src = Resolve-LocalPath ([string]$ext.source)
            if (Test-Path (Join-Path $src 'manifest.json')) {
                $parent = Split-Path $path -Parent
                New-Item -ItemType Directory -Force -Path $parent | Out-Null
                Copy-Item -Path $src -Destination $parent -Recurse -Force
                Write-Ok "확장 프로그램 복사: $($ext.name)"
                continue
            }
        }
        Fail "확장 프로그램 폴더를 찾을 수 없습니다: $path"
    }
}

function New-DesktopShortcut {
    param([string]$ChromeExe, $Cfg)
    if ($NoShortcut -or $Cfg.createShortcut -eq $false) { return }
    $desktop = [Environment]::GetFolderPath('Desktop')
    if (-not $desktop -or -not (Test-Path $desktop)) { return }

    $lnkPath = Join-Path $desktop '올인원 크로미움.lnk'
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($lnkPath)
    $link.TargetPath = (Join-Path $PSScriptRoot '시작.bat')
    $link.Arguments = ''
    $link.WorkingDirectory = $PSScriptRoot
    $link.IconLocation = "$ChromeExe,0"
    $link.Description = '크로미움 + 2개 확장 프로그램 올인원 실행'
    $link.Save()
    Write-Ok "바탕화면 바로가기 생성: $lnkPath"
}

function Build-Dashboard {
    param($Cfg, [string]$RuntimeDir, $BrowserVersion, $ExtensionStates)

    $templatePath = Join-Path $PSScriptRoot 'dashboard.template.html'
    $outPath = Join-Path $RuntimeDir 'dashboard.html'
    $html = Get-Content -Path $templatePath -Raw -Encoding UTF8

    $cards = New-Object System.Collections.Generic.List[string]
    foreach ($state in $ExtensionStates) {
        $name = [System.Net.WebUtility]::HtmlEncode([string]$state.name)
        $desc = [System.Net.WebUtility]::HtmlEncode([string]$state.description)
        $id = [string]$state.id
        if (-not $id) {
            $cards.Add(@"
<div class="card error">
  <div class="card-head"><span class="dot bad"></span><h2>$name</h2></div>
  <p class="desc">$desc</p>
  <div class="meta">로드 실패 — <a href="chrome://extensions/">확장 프로그램 페이지</a>에서 직접 로드해 주세요.</div>
</div>
"@)
            continue
        }

        $optionsUrl = 'chrome-extension://' + $id + '/' + [string]$state.options
        $infoUrl = 'chrome://extensions/?id=' + $id
        $cards.Add(@"
<div class="card">
  <div class="card-head"><span class="dot"></span><h2>$name</h2></div>
  <p class="desc">$desc</p>
  <div class="meta">ID <code>$id</code></div>
  <div class="actions">
    <a class="btn" href="$optionsUrl">설정 / 팝업 열기</a>
    <a class="btn ghost" href="$infoUrl">확장 정보</a>
  </div>
</div>
"@)
    }

    $html = $html.Replace('__VERSION__', [System.Net.WebUtility]::HtmlEncode([string]$BrowserVersion))
    $html = $html.Replace('__CARDS__', ($cards -join "`n"))
    $html = $html.Replace('__TIME__', (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))
    [IO.File]::WriteAllText($outPath, $html, [Text.UTF8Encoding]::new($false))
    return $outPath
}

# ==================================================================== MAIN ====
try {
    Write-Step '올인원 크로미움 준비'

    if (-not $ConfigPath) { $ConfigPath = Join-Path $PSScriptRoot 'config.json' }
    if (-not (Test-Path $ConfigPath)) { Fail "설정 파일이 없습니다: $ConfigPath" }
    $cfg = Get-Content -Path $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json

    $runtimeDir = Resolve-LocalPath ([string]$cfg.runtimeDir)
    $profileDir = Resolve-LocalPath ([string]$cfg.profileDir)
    $downloadDir = Join-Path $runtimeDir 'downloads'
    $port = [int]$cfg.debugPort
    New-Item -ItemType Directory -Force -Path $runtimeDir, $downloadDir, $profileDir | Out-Null

    $desired = Get-DesiredChromium -Cfg $cfg
    Write-Info "선택된 버전: $($desired.Version) / 채널: $($cfg.chrome.channel)"
    $chromeExe = Install-Chromium -Desired $desired -RuntimeDir $runtimeDir -DownloadDir $downloadDir -Force:$ForceDownload
    Ensure-ExtensionFolders -Cfg $cfg
    New-DesktopShortcut -ChromeExe $chromeExe -Cfg $cfg

    if ($InstallOnly) {
        Write-Ok '설치 완료. 시작.bat 로 실행하세요.'
        return
    }

    # ---- launch browser with CDP enabled ------------------------------------
    Write-Step '크로미움 실행'
    $argsList = [System.Collections.Generic.List[string]]::new()
    $argsList.Add("--user-data-dir=`"$profileDir`"")
    $argsList.Add("--remote-debugging-port=$port")
    $argsList.Add('--remote-allow-origins=*')
    $argsList.Add('--enable-unsafe-extension-debugging')
    $argsList.Add('--no-first-run')
    $argsList.Add('--no-default-browser-check')
    $argsList.Add('--disable-default-apps')
    foreach ($extra in @($cfg.extraArgs)) {
        if ($extra) { $argsList.Add([string]$extra) }
    }
    $argsList.Add('about:blank')

    # 이미 같은 포트로 실행 중이면 새 프로세스를 만들지 않고 재사용합니다.
    $versionInfo = $null
    try { $versionInfo = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/version" -TimeoutSec 2 } catch { }

    $startedNewBrowser = $false
    if ($versionInfo) {
        Write-Info '이미 실행 중인 크로미움 세션을 재사용합니다.'
    }
    else {
        $startedNewBrowser = $true
        $browserProc = Start-Process -FilePath $chromeExe -ArgumentList $argsList.ToArray() -PassThru
        Write-Info "PID $($browserProc.Id)"

        for ($i = 0; $i -lt 80; $i++) {
            try {
                $versionInfo = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/version" -TimeoutSec 2
                break
            }
            catch {
                if ($browserProc.HasExited) { Fail "크로미움이 시작 직후 종료되었습니다 (exit $($browserProc.ExitCode))." }
                Start-Sleep -Milliseconds 500
            }
        }
        if (-not $versionInfo) { Fail "디버깅 포트 $port 에 연결할 수 없습니다." }
    }
    Write-Ok "디버깅 연결됨: $($versionInfo.Browser)"

    # ---- load unpacked extensions over CDP ----------------------------------
    Write-Step '확장 프로그램 로드'
    $socket = [System.Net.WebSockets.ClientWebSocket]::new()
    $socket.ConnectAsync([Uri]$versionInfo.webSocketDebuggerUrl, [Threading.CancellationToken]::None).GetAwaiter().GetResult() | Out-Null

    try {
        $cmdId = 1
        $listResult = Invoke-CdpCommand -Socket $socket -Id $cmdId -Method 'Extensions.getExtensions'
        $installed = @()
        if ($listResult.error) {
            Write-Warn2 "기존 확장 목록 조회 실패: $($listResult.error.message)"
        }
        else {
            $installed = @($listResult.result.extensions)
        }

        $states = New-Object System.Collections.Generic.List[object]
        foreach ($ext in @($cfg.extensions)) {
            $path = Resolve-LocalPath ([string]$ext.path)
            $normalized = Normalize-Path $path
            $found = $installed | Where-Object { $_.path -and (Normalize-Path ([string]$_.path)) -eq $normalized } | Select-Object -First 1

            if ($found) {
                Write-Ok "이미 로드됨: $($ext.name) ($($found.id))"
                $states.Add([pscustomobject]@{
                    name = $ext.name; description = $ext.description; options = $ext.options; id = $found.id
                })
                continue
            }

            $cmdId++
            $loadResult = Invoke-CdpCommand -Socket $socket -Id $cmdId -Method 'Extensions.loadUnpacked' -Params @{ path = $path }
            if ($loadResult.error) {
                Write-Warn2 "로드 실패: $($ext.name) — $($loadResult.error.message)"
                $states.Add([pscustomobject]@{
                    name = $ext.name; description = $ext.description; options = $ext.options; id = $null
                })
                continue
            }
            Write-Ok "로드 완료: $($ext.name) ($($loadResult.result.id))"
            $states.Add([pscustomobject]@{
                name = $ext.name; description = $ext.description; options = $ext.options; id = $loadResult.result.id
            })
        }

        # ---- dashboard + tabs ------------------------------------------------
        $dashboardPath = Build-Dashboard -Cfg $cfg -RuntimeDir $runtimeDir -BrowserVersion $versionInfo.Browser -ExtensionStates $states
        $cmdId++
        $dashUri = ([Uri]$dashboardPath).AbsoluteUri
        $tabResult = Invoke-CdpCommand -Socket $socket -Id $cmdId -Method 'Target.createTarget' -Params @{ url = $dashUri }
        if ($tabResult.error) { Write-Warn2 "대시보드 탭 열기 실패: $($tabResult.error.message)" }

        if ($startedNewBrowser) {
            try {
                $pages = Invoke-RestMethod -Uri "http://127.0.0.1:$port/json/list" -TimeoutSec 5
                $blank = $pages | Where-Object { $_.type -eq 'page' -and $_.url -eq 'about:blank' } | Select-Object -First 1
                if ($blank) {
                    $cmdId++
                    Invoke-CdpCommand -Socket $socket -Id $cmdId -Method 'Target.closeTarget' -Params @{ targetId = $blank.id } | Out-Null
                }
            }
            catch { }
        }

        if ($cfg.openExtensionsPage -eq $true) {
            $cmdId++
            $extTab = Invoke-CdpCommand -Socket $socket -Id $cmdId -Method 'Target.createTarget' -Params @{ url = 'chrome://extensions/' }
            if ($extTab.error) { Write-Warn2 "확장 프로그램 탭 열기 실패: $($extTab.error.message)" }
        }

        $status = [ordered]@{
            browser = [string]$versionInfo.Browser
            version = [string]$desired.Version
            profile = [string]$profileDir
            port = $port
            loadedAt = (Get-Date).ToString('o')
        }
        $status['extensions'] = @($states | ForEach-Object { $_ })
        $json = $status | ConvertTo-Json -Depth 6
        Set-Content -Path (Join-Path $runtimeDir 'status.json') -Value $json -Encoding UTF8

        $socket.CloseAsync([System.Net.WebSockets.WebSocketCloseStatus]::NormalClosure, 'done', [Threading.CancellationToken]::None).GetAwaiter().GetResult() | Out-Null
    }
    finally {
        $socket.Dispose()
    }

    Write-Host "`n완료! 크로미움 창에서 두 확장 프로그램이 활성화되었습니다." -ForegroundColor Green
    Write-Host "종료하려면 크로미움 창을 닫으면 됩니다.`n" -ForegroundColor DarkGray
}
catch {
    Write-Host "`n[오류] $($_.Exception.Message)" -ForegroundColor Red
    if ($env:ALLINONE_DEBUG) { Write-Host "$($_.ScriptStackTrace)" -ForegroundColor DarkRed }
    exit 1
}
