# 올인원 크로미움 (Chromium + 통합 확장 프로그램)

공식 크로미움(Chromium 스냅샷)을 **자동으로 다운로드·설치**하고, 아래 통합 확장 프로그램을 **압축해제된 확장으로 자동 로드**한 뒤 브라우저를 실행하는 원클릭 프로그램입니다.

## 단일 exe 버전 (권장)

**`AllInOne.exe` 하나만 실행하면 됩니다.** .NET 10 Native AOT로 빌드되어 런타임 설치 없이 단일 파일(약 5.8MB)로 동작하며, 확장 프로그램 파일은 exe 안에 리소스로 내장되어 있습니다. 별도 폴더 복사나 PowerShell 실행policy 설정이 필요 없습니다.

```
AllInOne.exe              ← 이 파일만 더블클릭
AllInOne.exe --help       ← 옵션 확인
AllInOne.exe --install-only
AllInOne.exe --force-download
AllInOne.exe --data-dir "D:\내폴더"
```

주요 옵션:

| 옵션 | 설명 |
|---|---|
| `--install-only` | 다운로드/설치만 수행 |
| `--force-download` | 캐시 ZIP을 무시하고 재다운로드 |
| `--reset-extensions` | 내장 확장 파일로 `extensions\` 덮어쓰기 |
| `--no-shortcut` | 바탕화면 바로가기 생성 안 함 |
| `--port <번호>` | CDP 포트 (기본 9333) |
| `--data-dir <경로>` | 데이터/프로필 폴더 (기본: exe 위치) |
| `--channel <이름>` | Stable / Beta / Dev / Canary / snapshot |
| `--version <버전>` | 특정 Chromium 리비전(예: `1739871`) 또는 버전 고정 |

exe 재빌드: `build-exe.bat` 을 실행합니다 (Native AOT, 필요 도구: .NET 10 SDK + Visual Studio Build Tools의 C++ 워크로드). C++ 도구가 없으면 다음 명령으로 자체 포함 단일 파일(약 70MB)을 만들 수 있습니다:

```
"C:\Program Files\dotnet\dotnet.exe" publish src\AllInOne\AllInOne.csproj -c Release -r win-x64 -p:PublishAot=false -p:PublishSingleFile=true -p:SelfContained=true -o publish-fallback
```

---

아래는 기존 PowerShell 버전에 대한 설명입니다. (참고용으로 남겨 두었습니다.)

- `Safer All-in-One Guard` (`extensions/chrome-extension`) — 기존 두 확장을 하나로 통합한 버전

## 사용법

| 파일 | 동작 |
|---|---|
| **`시작.bat`** | 필요하면 크로미움 다운로드/설치 → 확장 2개 로드 → 브라우저 + 대시보드 실행 |
| `설치.bat` | 브라우저 실행 없이 **다운로드/설치만** 수행 (바로가기 생성 포함) |
| `AllInOne.ps1` | 실제 로직 (PowerShell 스크립트) |

`시작.bat`을 더블클릭하면 됩니다. 첫 실행 시 약 350~500MB를 다운로드하므로 몇 분 정도 걸릴 수 있습니다. 이후 실행는 캐시된 크로미움을 그대로 사용합니다.

설치가 끝나면 바탕화면에 **올인원 크로미움** 바로가기가 만들어집니다(설정에서 끌 수 있음).

## 어떻게 동작하나요?

Chrome 137 이상에서는 보안상 `--load-extension` 명령행 스위치가 무시됩니다. 따라서 이 프로그램은 공식적으로 지원되는 CDP 방식을 사용합니다.

1. ChromiumDash에서 채널(기본 `Stable`)의 브랜치 위치를 조회한 뒤 공식 `chromium-browser-snapshots`(`Win_x64`)에서 가장 가까운 스냅샷을 선택합니다(조회 실패 시 `LAST_CHANGE`).
2. `runtime/downloads/`에 `chrome-win.zip`을 받아 `runtime/chromium-<리비전>/`에 압축해제합니다.
3. `user-data/`를 전용 프로필로 사용해 크로미움을 `--remote-debugging-port=9333`으로 실행합니다.
4. CDP `Extensions.getExtensions`로 이미 설치된 확장을 확인하고, 없는 확장만 `Extensions.loadUnpacked`로 로드합니다.
5. 확장 ID를 넣은 대시보드(`runtime/dashboard.html`)와 `chrome://extensions` 탭을 엽니다.

CDP로 로드한 압축해제 확장은 브라우저를 완전히 종료하면 프로필에 남지 않습니다. 그래서 실행할 때마다 스크립트가 확장을 다시 로드합니다. 이미 실행 중인 세션을 재사용할 때는 중복 로드하지 않습니다.

## 설정 (`config.json`)

```jsonc
{
  "chrome": {
    "channel": "Stable",     // Stable / Beta / Dev / Canary
    "version": "latest"      // "latest" 또는 "158.0.8127.88" 같이 고정
  },
  "runtimeDir": "runtime",   // 크로미움 설치 위치
  "profileDir": "user-data", // 브라우저 프로필
  "debugPort": 9333,         // CDP 포트
  "createShortcut": true,    // 바탕화면 바로가기
  "openExtensionsPage": true,// 실행 시 chrome://extensions 탭 오픈
  "extraArgs": [],           // 크로미움에 추가할 명령행 인자
  "extensions": [
    {
      "name": "Safer Html5 Guard",
      "path": "extensions\\chrome-extension",
      "source": "원본 폴더 경로",  // path가 없을 때 복사해 올 소스
      "options": "options.html",
      "description": "카드에 표시할 설명"
    },
    ...
  ]
}
```

- 확장 파일을 수정했다면 `extensions/` 폴더의 해당 파일을 수정하고 브라우저를 재시작하면 됩니다.
- 원본 폴더(기본 프로젝트)를 다시 복사하려면 `extensions/` 아래 해당 폴더를 지우고 `시작.bat`을 실행하면 `source` 경로에서 자동으로 복사됩니다.
- 다른 포트를 쓰려면 `debugPort`를 바꾸면 됩니다.

## 폴더 구조

```
AllInOne/
├─ 시작.bat              ← 실행
├─ 설치.bat              ← 설치만
├─ AllInOne.ps1          ← 메인 로직
├─ config.json           ← 설정
├─ dashboard.template.html
├─ extensions/
│  └─ chrome-extension/      (Safer All-in-One Guard)
├─ runtime/              ← 자동 생성
│  ├─ downloads/            (ZIP 캐시)
│  ├─ chrome-<버전>/         (설치된 크로미움)
│  ├─ dashboard.html
│  └─ status.json
└─ user-data/            ← 브라우저 프로필 (자동 생성)
```

## 참고 / 주의

- 통합 확장은 `debugger` 권한을 사용하므로 브라우저 상단에 **"확장 프로그램이 이 탭을 디버깅합니다"** 배너가 표시됩니다. 정상 동작이며 닫아도 됩니다.
- `Safer All-in-One Guard`는 디버거 세션 유지를 위해 **`Safer JSONP Host`** 핀 탭을 자동으로 엽니다. 닫으면 다시 생성됩니다.
- `user-data` 폴더에는 방문 기록/쿠키가 저장됩니다. 초기화하려면 크로미움을 종료한 뒤 해당 폴더를 삭제하세요.
- 크로미움 업데이트는 `config.json`의 `version`을 `latest`로 두고 새 안정 버전이 배포된 뒤 `시작.bat`을 실행하면 자동으로 진행됩니다. 강제 재다운로드는 `AllInOne.ps1 -ForceDownload`를 사용하세요.
