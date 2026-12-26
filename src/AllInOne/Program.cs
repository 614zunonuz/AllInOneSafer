using System.Diagnostics;
using System.Diagnostics.CodeAnalysis;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Net;
using System.Net.Http;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json.Nodes;

namespace AllInOne;

internal static class Program
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(90) };

    private static readonly (string Name, string Folder, string Options, string Description)[] Extensions =
    [
        ("Safer All-in-One Guard", "chrome-extension", "options.html",
         "localhost JSONP, 14315/10039 로컬 API 규칙, html_safe.js 교체를 하나로 통합")
    ];

    private const string ChromiumDashBase = "https://chromiumdash.appspot.com/";
    private const string SnapshotStoreBase = "https://storage.googleapis.com/chromium-browser-snapshots/";
    private const string SnapshotPlatform = "Win_x64";

    private static string _dataDir = "";
    private static int _port = 9333;
    private static string _channel = "Stable";
    private static string _version = "latest";
    private static bool _installOnly, _forceDownload, _noShortcut, _resetExtensions;

    private static void Step(string m) => Console.WriteLine($"\n==> {m}");
    private static void Info(string m) => Console.WriteLine("       " + m);
    private static void Ok(string m)
    {
        Console.ForegroundColor = ConsoleColor.Green;
        Console.WriteLine("  [OK] " + m);
        Console.ResetColor();
    }
    private static void Warn(string m)
    {
        Console.ForegroundColor = ConsoleColor.Yellow;
        Console.WriteLine("  [!]  " + m);
        Console.ResetColor();
    }
    private static void Fail(string m) => throw new InvalidOperationException(m);

    [SupportedOSPlatform("windows")]
    private static async Task<int> Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;

        if (args.Length == 1 && (args[0] == "--help" || args[0] == "-h"))
        {
            PrintHelp();
            return 0;
        }
        if (args.Length == 1 && args[0] == "--list-resources")
        {
            foreach (var n in Assembly.GetExecutingAssembly().GetManifestResourceNames())
                Console.WriteLine(n);
            return 0;
        }

        try
        {
            ParseArgs(args);
            _dataDir = Path.GetFullPath(_dataDir);

            var runtimeDir = Path.Combine(_dataDir, "runtime");
            var downloadDir = Path.Combine(runtimeDir, "downloads");
            var profileDir = Path.Combine(_dataDir, "user-data");
            Directory.CreateDirectory(runtimeDir);
            Directory.CreateDirectory(downloadDir);
            Directory.CreateDirectory(profileDir);

            Step("올인원 크로미움 준비");
            var extRoot = ExtractExtensions(_dataDir);
            Info($"데이터 폴더: {_dataDir}");

            var (version, url) = await GetDesiredChromiumAsync();
            Info($"선택된 버전: {version} / 채널: {_channel}");

            var chromeExe = await EnsureChromeAsync(version, url, runtimeDir, downloadDir);
            CreateShortcut(chromeExe);

            if (_installOnly)
            {
                Ok("설치 완료. AllInOne.exe 를 실행하세요.");
                return 0;
            }

            // ---------------------------------------------------- 브라우저 실행
            Step("크로미움 실행");
            JsonNode? versionInfo = await TryGetJsonAsync($"http://127.0.0.1:{_port}/json/version");
            bool startedNew = versionInfo is null;

            if (versionInfo is not null)
            {
                Info("이미 실행 중인 크로미움 세션을 재사용합니다.");
            }
            else
            {
                var chromeArgs = new List<string>
                {
                    $"--user-data-dir={profileDir}",
                    $"--remote-debugging-port={_port}",
                    "--remote-allow-origins=*",
                    "--enable-unsafe-extension-debugging",
                    "--no-first-run",
                    "--no-default-browser-check",
                    "--disable-default-apps",
                    "about:blank"
                };

                var psi = new ProcessStartInfo(chromeExe)
                {
                    UseShellExecute = true,
                    WindowStyle = ProcessWindowStyle.Normal
                };
                foreach (var a in chromeArgs) psi.ArgumentList.Add(a);
                using var proc = Process.Start(psi);
                Info($"PID {proc?.Id}");

                for (var i = 0; i < 80; i++)
                {
                    versionInfo = await TryGetJsonAsync($"http://127.0.0.1:{_port}/json/version");
                    if (versionInfo is not null) break;
                    if (proc is { HasExited: true }) Fail("크로미움이 시작 직후 종료되었습니다.");
                    await Task.Delay(500);
                }
                if (versionInfo is null) Fail($"디버깅 포트 {_port} 에 연결할 수 없습니다.");
            }

            var browser = (string?)versionInfo!["Browser"] ?? "Chromium";
            Ok($"디버깅 연결됨: {browser}");

            // ------------------------------------------------ 확장 프로그램 로드
            Step("확장 프로그램 로드");
            var wsUrl = (string?)versionInfo["webSocketDebuggerUrl"]
                        ?? throw new InvalidOperationException("WebSocket URL을 찾을 수 없습니다.");

            using var socket = new ClientWebSocket();
            await socket.ConnectAsync(new Uri(wsUrl), CancellationToken.None);

            try
            {
                var list = await CdpAsync(socket, 1, "Extensions.getExtensions", null);
                var installed = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                if (list["error"] is not null)
                {
                    Warn($"기존 확장 목록 조회 실패: {list["error"]?["message"]}");
                }
                else if (list["result"]?["extensions"] is JsonArray arr)
                {
                    foreach (var item in arr)
                    {
                        var p = (string?)item?["path"];
                        var id = (string?)item?["id"];
                        if (p is not null && id is not null) installed[Normalize(p)] = id;
                    }
                }

                var states = new JsonArray();
                var cmdId = 1;
                foreach (var ext in Extensions)
                {
                    var path = Path.Combine(extRoot, ext.Folder);
                    var key = Normalize(path);

                    if (installed.TryGetValue(key, out var existingId))
                    {
                        Ok($"이미 로드됨: {ext.Name} ({existingId})");
                        states.Add((JsonNode)StateNode(ext, existingId));
                        continue;
                    }

                    cmdId++;
                    var result = await CdpAsync(socket, cmdId, "Extensions.loadUnpacked",
                        new JsonObject { ["path"] = path });
                    if (result["error"] is not null)
                    {
                        Warn($"로드 실패: {ext.Name} — {result["error"]?["message"]}");
                        states.Add((JsonNode)StateNode(ext, null));
                        continue;
                    }

                    var id = (string?)result["result"]?["id"];
                    Ok($"로드 완료: {ext.Name} ({id})");
                    states.Add((JsonNode)StateNode(ext, id));
                }

                // ------------------------------------------ 대시보드 / 탭 열기
                var dashboardPath = Path.Combine(runtimeDir, "dashboard.html");
                var template = GetResourceText("dashboard.template.html");
                var html = template
                    .Replace("__VERSION__", WebUtility.HtmlEncode(browser))
                    .Replace("__CARDS__", BuildCards(states))
                    .Replace("__TIME__", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
                File.WriteAllText(dashboardPath, html, new UTF8Encoding(false));

                cmdId++;
                var dashUri = new Uri(dashboardPath).AbsoluteUri;
                var tab = await CdpAsync(socket, cmdId, "Target.createTarget", new JsonObject { ["url"] = dashUri });
                if (tab["error"] is not null) Warn($"대시보드 탭 열기 실패: {tab["error"]?["message"]}");

                if (startedNew)
                {
                    var targets = await TryGetJsonAsync($"http://127.0.0.1:{_port}/json/list") as JsonArray;
                    var blank = targets?.OfType<JsonNode>()
                        .FirstOrDefault(t => (string?)t["type"] == "page" && (string?)t["url"] == "about:blank");
                    if (blank?["id"] is JsonNode blankId)
                    {
                        cmdId++;
                        await CdpAsync(socket, cmdId, "Target.closeTarget",
                            new JsonObject { ["targetId"] = blankId.GetValue<string>() });
                    }
                }

                cmdId++;
                var extTab = await CdpAsync(socket, cmdId, "Target.createTarget",
                    new JsonObject { ["url"] = "chrome://extensions/" });
                if (extTab["error"] is not null) Warn($"확장 프로그램 탭 열기 실패: {extTab["error"]?["message"]}");

                var status = new JsonObject
                {
                    ["browser"] = browser,
                    ["version"] = version,
                    ["dataDir"] = _dataDir,
                    ["port"] = _port,
                    ["loadedAt"] = DateTime.Now.ToString("o"),
                    ["extensions"] = states.DeepClone()
                };
                File.WriteAllText(Path.Combine(runtimeDir, "status.json"),
                    status.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true }),
                    new UTF8Encoding(false));
            }
            finally
            {
                socket.Dispose();
            }

            Console.ForegroundColor = ConsoleColor.Green;
            Console.WriteLine("\n완료! 크로미움 창에서 확장 프로그램이 활성화되었습니다.");
            Console.ResetColor();
            Console.WriteLine("종료하려면 크로미움 창을 닫으면 됩니다.\n");
            return 0;
        }
        catch (Exception ex)
        {
            Console.ForegroundColor = ConsoleColor.Red;
            Console.WriteLine($"\n[오류] {ex.Message}");
            Console.ResetColor();
            if (Environment.GetEnvironmentVariable("ALLINONE_DEBUG") == "1")
                Console.WriteLine(ex.StackTrace);
            return 1;
        }
    }

    // ---------------------------------------------------------------- helpers
    private static void ParseArgs(string[] args)
    {
        _dataDir = AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        for (var i = 0; i < args.Length; i++)
        {
            switch (args[i].ToLowerInvariant())
            {
                case "--install-only": _installOnly = true; break;
                case "--force-download": _forceDownload = true; break;
                case "--no-shortcut": _noShortcut = true; break;
                case "--reset-extensions": _resetExtensions = true; break;
                case "--port": _port = int.Parse(args[++i]); break;
                case "--data-dir": _dataDir = args[++i]; break;
                case "--channel": _channel = args[++i]; break;
                case "--version": _version = args[++i]; break;
                default: Warn($"알 수 없는 인자 무시: {args[i]}"); break;
            }
        }
    }

    private static void PrintHelp()
    {
        Console.WriteLine(@"
올인원 크로미움 — 크로미움 다운로드/설치 + 통합 확장 자동 로드

사용법: AllInOne.exe [옵션]

  --install-only        다운로드/설치만 하고 브라우저는 실행하지 않음
  --force-download      캐시된 ZIP을 무시하고 다시 다운로드
  --reset-extensions    내장 확장 파일로 extensions 폴더를 덮어쓰기
  --no-shortcut         바탕화면 바로가기 생성 안 함
  --port <번호>         CDP 디버깅 포트 (기본 9333)
  --data-dir <경로>     데이터/프로필 폴더 (기본: exe 위치)
  --channel <이름>      Stable / Beta / Dev / Canary / snapshot (기본 Stable)
  --version <버전>      특정 Chromium 리비전(예: 1739871) 또는 버전 고정
  --list-resources      내장 리소스 목록 출력 (디버그용)
  --help                이 도움말
");
    }

    private static string Normalize(string path) =>
        Path.GetFullPath(path).TrimEnd('\\', '/').Replace('/', '\\').ToLowerInvariant();

    private static string ExtractExtensions(string dataDir)
    {
        var asm = Assembly.GetExecutingAssembly();
        var root = Path.Combine(dataDir, "extensions");
        Directory.CreateDirectory(root);
        var count = 0;

        foreach (var resourceName in asm.GetManifestResourceNames())
        {
            var name = resourceName.Replace('\\', '/');
            if (!name.StartsWith("extensions/", StringComparison.OrdinalIgnoreCase)) continue;

            var relative = name["extensions/".Length..].Replace('/', Path.DirectorySeparatorChar);
            var target = Path.Combine(root, relative);
            var dir = Path.GetDirectoryName(target);
            if (dir is not null) Directory.CreateDirectory(dir);
            if (!_resetExtensions && File.Exists(target)) continue;

            using var src = asm.GetManifestResourceStream(resourceName)
                            ?? throw new InvalidOperationException($"리소스 읽기 실패: {resourceName}");
            using var dst = File.Create(target);
            src.CopyTo(dst);
            count++;
        }

        if (count > 0) Ok($"내장 확장 프로그램 {count}개 파일 준비 완료");
        return root;
    }

    private static string GetResourceText(string name)
    {
        var asm = Assembly.GetExecutingAssembly();
        var full = asm.GetManifestResourceNames().FirstOrDefault(
            n => n.Equals(name, StringComparison.OrdinalIgnoreCase)
              || n.EndsWith("/" + name, StringComparison.OrdinalIgnoreCase))
            ?? throw new InvalidOperationException($"리소스 없음: {name}");
        using var s = asm.GetManifestResourceStream(full)!;
        using var r = new StreamReader(s, Encoding.UTF8);
        return r.ReadToEnd();
    }

    private static async Task<(string Version, string Url)> GetDesiredChromiumAsync()
    {
        string revision;
        if (_version is not "latest" and not "auto")
        {
            if (_version.StartsWith('r') && _version.Length > 1 && _version[1..].All(char.IsDigit))
            {
                revision = _version[1..];
            }
            else if (_version.All(char.IsDigit))
            {
                revision = _version;
            }
            else
            {
                var doc = await GetJsonAsync($"{ChromiumDashBase}fetch_version?version={Uri.EscapeDataString(_version)}");
                var pos = ((int?)doc["chromium_main_branch_position"]).GetValueOrDefault();
                if (pos <= 0) Fail($"지정한 버전을 찾을 수 없습니다: {_version}");
                revision = await FindSnapshotRevisionAsync(pos)
                           ?? Fail2($"지정한 버전({_version}, branch pos {pos})에 해당하는 Chromium 스냅샷을 찾을 수 없습니다.");
                Info($"지정 버전 {_version} (branch pos {pos}) -> Chromium r{revision}");
            }
        }
        else
        {
            string? resolved = null;
            if (!string.Equals(_channel, "snapshot", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(_channel, "latest", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    var doc = await GetJsonAsync(
                        $"{ChromiumDashBase}fetch_releases?channel={Uri.EscapeDataString(_channel)}&platform=Windows&num=1");
                    var entry = (doc as JsonArray)?[0];
                    var relVersion = (string?)entry?["version"];
                    var pos = (int?)entry?["chromium_main_branch_position"];
                    if (pos is > 0)
                    {
                        resolved = await FindSnapshotRevisionAsync(pos.Value);
                        if (resolved is not null)
                            Info($"채널 {_channel} 기준 버전: {relVersion} (branch pos {pos}) -> Chromium r{resolved}");
                    }
                }
                catch (Exception ex)
                {
                    Warn($"채널 {_channel} 기준 버전 조회 실패 ({ex.Message}) — 최신 스냅샷(LAST_CHANGE)을 사용합니다.");
                }
            }

            if (resolved is not null)
            {
                revision = resolved;
            }
            else
            {
                revision = (await Http.GetStringAsync($"{SnapshotStoreBase}{SnapshotPlatform}/LAST_CHANGE")).Trim();
                if (string.IsNullOrEmpty(revision) || !revision.All(char.IsDigit))
                    Fail($"유효하지 않은 Chromium LAST_CHANGE 응답: {revision}");
                Info($"최신 Chromium 스냅샷(LAST_CHANGE) 선택: r{revision}");
            }
        }

        var url = $"{SnapshotStoreBase}{SnapshotPlatform}/{revision}/chrome-win.zip";
        return ($"r{revision}", url);
    }

    private static async Task<string?> FindSnapshotRevisionAsync(int branchPosition)
    {
        var listUrl = $"{SnapshotStoreBase}?prefix={SnapshotPlatform}/&marker={SnapshotPlatform}/{branchPosition}/&max-keys=200";
        var xml = await Http.GetStringAsync(listUrl);

        var keyStartPrefix = $"<Key>{SnapshotPlatform}/";
        const string keyEndSuffix = "/chrome-win.zip</Key>";
        var best = int.MaxValue;
        var idx = 0;

        while ((idx = xml.IndexOf(keyStartPrefix, idx, StringComparison.Ordinal)) >= 0)
        {
            var revStart = idx + keyStartPrefix.Length;
            var keyClose = xml.IndexOf("</Key>", revStart, StringComparison.Ordinal);
            if (keyClose < 0) break;
            var endWithTag = keyClose + "</Key>".Length;
            var key = xml[idx..endWithTag];
            idx = endWithTag;

            if (!key.EndsWith(keyEndSuffix, StringComparison.Ordinal)) continue;
            var revText = key[keyStartPrefix.Length..^keyEndSuffix.Length];
            if (int.TryParse(revText, out var rev) && rev >= branchPosition && rev < best)
                best = rev;
        }

        return best == int.MaxValue ? null : best.ToString();
    }

    private static string Fail2(string message)
    {
        Fail(message);
        return "";
    }

    private static string? FindChromeExe(string runtimeDir, string version)
    {
        var candidates = new List<string>();
        var exact = Path.Combine(runtimeDir, "chromium-" + version);
        if (Directory.Exists(exact)) candidates.Add(exact);
        if (Directory.Exists(runtimeDir))
            candidates.AddRange(Directory.EnumerateDirectories(runtimeDir, "chromium-*")
                .OrderByDescending(x => x, StringComparer.OrdinalIgnoreCase));

        foreach (var dir in candidates)
        {
            try
            {
                var exe = Directory.EnumerateFiles(dir, "chrome.exe", SearchOption.AllDirectories).FirstOrDefault();
                if (exe is not null) return exe;
            }
            catch (IOException) { }
        }
        return null;
    }

    private static async Task<string> EnsureChromeAsync(string version, string url, string runtimeDir, string downloadDir)
    {
        var existing = FindChromeExe(runtimeDir, version);
        if (existing is not null && !_forceDownload)
        {
            Ok($"이미 설치되어 있습니다: {version}");
            return existing;
        }

        Step($"크로미움(Chromium) {version} 다운로드");
        var zip = Path.Combine(downloadDir, $"chromium-win64-{version}.zip");
        if (_forceDownload || !File.Exists(zip)) await DownloadAsync(url, zip);
        else Info($"캐시된 ZIP 사용: {zip}");

        var dest = Path.Combine(runtimeDir, "chromium-" + version);
        if (Directory.Exists(dest)) Directory.Delete(dest, true);
        Directory.CreateDirectory(dest);

        Info("압축 해제 중... (수십 초 소요될 수 있습니다)");
        ZipFile.ExtractToDirectory(zip, dest, true);

        var exe = Directory.EnumerateFiles(dest, "chrome.exe", SearchOption.AllDirectories).FirstOrDefault()
                  ?? Fail2("압축 해제 후 chrome.exe를 찾을 수 없습니다.");
        Ok($"설치 완료: {exe}");
        return exe;
    }

    private static async Task DownloadAsync(string url, string target)
    {
        Info(url);
        var tmp = target + ".part";
        using var response = await Http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead);
        response.EnsureSuccessStatusCode();
        var total = response.Content.Headers.ContentLength;
        await using var src = await response.Content.ReadAsStreamAsync();
        await using var dst = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None, 81920, true);

        var buffer = new byte[81920];
        long downloaded = 0, lastReport = 0;
        int value;
        while ((value = await src.ReadAsync(buffer)) > 0)
        {
            await dst.WriteAsync(buffer.AsMemory(0, value));
            downloaded += value;
            if (total is > 0 && downloaded - lastReport >= total.Value / 20)
            {
                lastReport = downloaded;
                Console.Write($"\r  {downloaded * 100 / total.Value}%");
            }
        }
        Console.WriteLine();
        await dst.FlushAsync();
        dst.Dispose();

        if (new FileInfo(tmp).Length < 50L * 1024 * 1024) Fail("다운로드 파일이 너무 작습니다.");
        File.Move(tmp, target, true);
    }

    private static void CreateShortcut(string chromeExe)
    {
        if (_noShortcut) return;
        var desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        if (string.IsNullOrEmpty(desktop) || !Directory.Exists(desktop)) return;

        var lnk = Path.Combine(desktop, "올인원 크로미움.lnk");
        var bundledExe = Path.Combine(AppContext.BaseDirectory, "AllInOne.exe");
        var exe = File.Exists(bundledExe) ? bundledExe
                  : Environment.ProcessPath ?? bundledExe;

        try
        {
            WriteShellLink(lnk, exe, $"--data-dir \"{_dataDir}\"",
                Path.GetDirectoryName(exe) ?? _dataDir, chromeExe, "올인원 크로미움");
            Ok($"바탕화면 바로가기 생성: {lnk}");
        }
        catch (Exception ex)
        {
            Warn($"바탕화면 바로가기 생성 실패: {ex.Message}");
        }
    }

    // COM/PowerShell 의존 없이 Shell Link(.lnk)를 직접 작성합니다. (Native AOT 호환)
    private static void WriteShellLink(string path, string target, string arguments,
        string workingDir, string iconLocation, string description)
    {
        using var ms = new MemoryStream();
        using var w = new BinaryWriter(ms, Encoding.UTF8, leaveOpen: true);

        // ShellLinkHeader (76 bytes)
        w.Write((uint)0x4C);
        w.Write(new byte[] { 0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00,
                             0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46 });
        const uint hasIdList = 0x00000001, hasLinkInfo = 0x00000002, hasName = 0x00000004;
        const uint hasWorkingDir = 0x00000010, hasArguments = 0x00000020;
        const uint hasIconLocation = 0x00000040, isUnicode = 0x00000080;
        w.Write(hasIdList | hasLinkInfo | hasName | hasWorkingDir | hasArguments | hasIconLocation | isUnicode);
        w.Write(0u);                 // FileAttributes
        w.Write(0UL); w.Write(0UL); w.Write(0UL); // Creation/Access/Write time
        w.Write(0u);                 // FileSize
        w.Write(0);                  // IconIndex
        w.Write(1u);                 // ShowCommand = SW_SHOWNORMAL
        w.Write((ushort)0);          // HotKey
        w.Write((ushort)0);          // Reserved1
        w.Write(0u); w.Write(0u);    // Reserved2, Reserved3

        // IDList (WScript.Shell/Explorer가 TargetPath를 해석하는 데 사용)
        var pidl = ILCreateFromPathW(target);
        if (pidl == IntPtr.Zero) throw new InvalidOperationException("PIDL 생성 실패: " + target);
        try
        {
            var size = 0;
            while (true)
            {
                var cb = Marshal.ReadInt16(pidl, size);
                if (cb == 0) { size += 2; break; }
                size += cb;
            }
            var idList = new byte[size];
            Marshal.Copy(pidl, idList, 0, size);
            w.Write((ushort)size);
            w.Write(idList);
        }
        finally
        {
            ILFree(pidl);
        }

        // LinkInfo
        using (var vm = new MemoryStream())
        {
            using var vw = new BinaryWriter(vm, Encoding.UTF8, leaveOpen: true);
            vw.Write((uint)0x15);    // VolumeIDSize (21 bytes)
            vw.Write(3u);            // DRIVE_FIXED
            vw.Write(0u);            // DriveSerialNumber
            vw.Write(0x14u);         // VolumeLabelOffset
            vw.Write(0u);            // VolumeLabelOffsetUnicode
            vw.Write((byte)0);       // empty label
            vw.Flush();
            var volumeId = vm.ToArray();

            var localBase = Encoding.UTF8.GetBytes(target + "\0");
            var suffix = Encoding.UTF8.GetBytes("\0");
            const int headerSize = 0x1C;
            var localOffset = headerSize + volumeId.Length;
            var suffixOffset = localOffset + localBase.Length;
            var linkInfoSize = suffixOffset + suffix.Length;

            w.Write((uint)linkInfoSize);
            w.Write((uint)headerSize);
            w.Write(1u);             // VolumeIDAndLocalBasePath
            w.Write((uint)headerSize);
            w.Write((uint)localOffset);
            w.Write(0u);             // CommonNetworkRelativeLinkOffset
            w.Write((uint)suffixOffset);
            w.Write(volumeId);
            w.Write(localBase);
            w.Write(suffix);
        }

        // StringData: NAME_STRING, WORKING_DIR, COMMAND_LINE_ARGS, ICON_LOCATION
        WriteCountedString(w, description);
        WriteCountedString(w, workingDir);
        WriteCountedString(w, arguments);
        WriteCountedString(w, iconLocation);
        w.Write(0u);                 // TerminalBlock
        w.Flush();

        File.WriteAllBytes(path, ms.ToArray());
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern IntPtr ILCreateFromPathW(string path);

    [DllImport("shell32.dll", ExactSpelling = true)]
    private static extern void ILFree(IntPtr pidl);

    private static void WriteCountedString(BinaryWriter writer, string value)
    {
        writer.Write((ushort)value.Length);
        writer.Write(Encoding.Unicode.GetBytes(value));
    }

    private static async Task<JsonNode?> TryGetJsonAsync(string url)
    {
        try
        {
            var text = await Http.GetStringAsync(url);
            return JsonNode.Parse(text);
        }
        catch { return null; }
    }

    private static async Task<JsonNode> GetJsonAsync(string url)
    {
        var text = await Http.GetStringAsync(url);
        return JsonNode.Parse(text) ?? Fail2("JSON 파싱 실패: " + url);
    }

    private static async Task<JsonNode> CdpAsync(ClientWebSocket socket, int id, string method, JsonObject? parameters)
    {
        var request = new JsonObject { ["id"] = id, ["method"] = method };
        if (parameters is not null) request["params"] = parameters.DeepClone();

        var bytes = Encoding.UTF8.GetBytes(request.ToJsonString());
        await socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None);

        var buffer = new byte[65536];
        while (true)
        {
            using var ms = new MemoryStream();
            WebSocketReceiveResult receive;
            do
            {
                receive = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None);
                if (receive.MessageType == WebSocketMessageType.Close) Fail("크로미움 디버깅 연결이 종료되었습니다.");
                ms.Write(buffer, 0, receive.Count);
            } while (!receive.EndOfMessage);

            var text = Encoding.UTF8.GetString(ms.ToArray());
            if (string.IsNullOrWhiteSpace(text)) continue;
            var message = JsonNode.Parse(text);
            if (message is null) continue;
            if (message["id"]?.GetValue<int>() == id) return message;
        }
    }

    private static JsonObject StateNode((string Name, string Folder, string Options, string Description) ext, string? id) =>
        new()
        {
            ["name"] = ext.Name,
            ["description"] = ext.Description,
            ["options"] = ext.Options,
            ["id"] = id
        };

    private static string BuildCards(JsonArray states)
    {
        var sb = new StringBuilder();
        foreach (var state in states)
        {
            if (state is not JsonObject s) continue;
            var name = WebUtility.HtmlEncode((string?)s["name"] ?? "");
            var desc = WebUtility.HtmlEncode((string?)s["description"] ?? "");
            var id = (string?)s["id"];

            if (string.IsNullOrEmpty(id))
            {
                sb.AppendLine($$"""
                <div class="card error">
                  <div class="card-head"><span class="dot bad"></span><h2>{{name}}</h2></div>
                  <p class="desc">{{desc}}</p>
                  <div class="meta">로드 실패 — <a href="chrome://extensions/">확장 프로그램 페이지</a>에서 직접 로드해 주세요.</div>
                </div>
                """);
                continue;
            }

            var options = (string?)s["options"] ?? "";
            var optionsUrl = $"chrome-extension://{id}/{options}";
            var infoUrl = $"chrome://extensions/?id={id}";
            sb.AppendLine($$"""
            <div class="card">
              <div class="card-head"><span class="dot"></span><h2>{{name}}</h2></div>
              <p class="desc">{{desc}}</p>
              <div class="meta">ID <code>{{id}}</code></div>
              <div class="actions">
                <a class="btn" href="{{optionsUrl}}">설정 / 팝업 열기</a>
                <a class="btn ghost" href="{{infoUrl}}">확장 정보</a>
              </div>
            </div>
            """);
        }
        return sb.ToString();
    }
}
