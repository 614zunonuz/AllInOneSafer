# Safer All-in-One Guard

`Html_Safe_3040.exe`(Yoondisk Html_Safe 5.0.0.100)의 브라우저 통신 부분과, 별도로 제공된 `local-api-interceptor`의 로컬 API 가로채기를 하나의 Chrome MV3 확장으로 합친 버전입니다.

**페이지의 복사·캡처·인쇄·개발자 도구는 차단하지 않습니다.** DOM/content script를 주입하지 않고, CDP `Fetch`로 네트워크 요청만 직접 응답합니다.

자세한 역공학 내용은 작업 폴더의 `ANALYSIS.md`를 참고하세요.

## 설치

1. Chrome에서 `chrome://extensions`를 엽니다.
2. **개발자 모드**를 켭니다.
3. **압축해제된 확장 프로그램을 로드합니다**를 클릭하고 이 폴더(`chrome-extension`)를 선택합니다.
4. 툴바 버튼에서 빠른 ON/OFF·재연결·로그를 확인하고, **설정**에서 규칙별 값을 변경합니다.

## 가로채는 요청

| 대상 | 요청 | 응답 |
|---|---|---|
| `127.0.0.1:7901` / `localhost:7901` | `GET /?callback=...` | `callback({"val":"...","ver":"..."})` 직접 HTTP 200. `val`/`ver`는 옵션에서 변경 가능. 호환 모드를 켜면 `ER:0` / `3000, 0, 5, 3040` 사용 |
| `127.0.0.1:14315` / `localhost:14315` | `POST /?TOKEN=...` | POST 본문의 `exfunc.fname` 기준: `GetVersion` → 버전 JSON(`kpmcnt`, `kpmsvc`, `secukitNX`), `checkLicense` → `Y`, `setEnvironment` → `true` |
| `127.0.0.1:10039` / `localhost:10039` | `GET /?callback=...` | 환경정보 JSONP(`val`, `ret`, `ip`, `netname`, `pcname`, `hddid`, `ver`) |
| `https://www.baeron.com/eduN/exam/js/html_safe.js?v=0` | `GET` | 확장에 포함된 `replacements/html_safe.js` 내용을 HTTP 200으로 반환 |
| `*/html_safe.js?v=20210407` | `GET` | 확장에 포함된 `replacements/html_safe_20210407.js` 내용을 HTTP 200으로 반환 |
| `*/html_safe_html5.js?v=20210409` | `GET` | 확장에 포함된 `replacements/html_safe_html5_20210409.js` 내용을 HTTP 200으로 반환 |

`14315` 요청은 JSON 본문, form-urlencoded로 감싼 JSON, 파싱이 어려운 본문 속 `"fname"` 값까지 모두 처리합니다. 오래된 `GET /?TOKEN=Getversion` 형태도 지원합니다. 콜백 이름은 요청의 `callback` 파라미터를 그대로 사용합니다.

## 동작 방식

- 일부 Chrome에서 `chrome.debugger`가 서비스 워커에 노출되지 않으므로, 디버거 세션은 `jsonp-host.html` 확장 페이지에서 실행합니다. 서비스 워커는 이 페이지를 핀 탭으로 자동 생성·유지합니다.
- CDP `Fetch.enable`로 요청 단계에서 멈춘 뒤 `Fetch.fulfillRequest`로 본문을 직접 반환합니다. 리다이렉트나 실제 소켓 연결이 발생하지 않습니다.
- Chrome 150 이상의 Local Network Access(LNA) 차단을 우회하기 위해 `Browser.setPermission`으로 `loopback-network`(구 이름 `local-network-access`) 권한을 부여합니다.
- 브라우저 캐시를 비활성화하고 CORS 응답 헤더를 직접 붙입니다.

## 옵션 / 팝업

| 항목 | 설명 |
|---|---|
| 요청 가로채기 사용 | 마스터 ON/OFF. 끄면 모든 규칙이 중지되고 로컬 네트워크 권한도 해제 |
| 7901 JSONP | 가로채기 ON/OFF, `val`, `ver`, 로컬 API 호환 응답(`ER:0`) |
| 로컬 API 규칙 | `14315`/`10039` 전체 ON/OFF와 규칙별 ON/OFF |
| html_safe.js 교체 | 고정 스크립트 교체 ON/OFF |
| 탭 다시 연결 | 디버거 세션을 다시 연결 |
| 로그 비우기 / 최근 요청 | 가로챈 규칙, 상태, URL, 시각 확인 |
| 설정 | 옵션 페이지 열기 |

교체할 JS를 수정했다면 `replacements/html_safe.js`를 편집한 뒤 `chrome://extensions`에서 확장을 새로고침하세요.

## 주의

- `debugger` 권한을 사용합니다. 브라우저 탭에 **"확장 프로그램이 이 탭을 디버깅합니다"** 안내가 표시될 수 있습니다.
- 이미 DevTools가 열려 있는 탭에서는 디버거를 붙일 수 없습니다. 해당 탭을 새로고침하거나 팝업의 **탭 다시 연결**을 사용하세요.
- `Safer CDP Host` 핀 탭이 자동으로 열립니다. 닫아도 서비스 워커가 다시 만들지만, 짧은 지연을 피하려면 닫지 마세요.
- LNA 권한은 **모든 사이트**에 부여됩니다. 브라우저의 로컬 네트워크 보호를 무력화하므로 신뢰할 수 없는 사이트를 자주 방문한다면 이 확장을 비활성화하는 것이 안전합니다.
- 본 도구는 본인이 관리하는 환경에서 개발/테스트/호환성 목적으로 사용하세요.

## 검증

| 스크립트 | 확인 내용 |
|---|---|
| `tools/test_extension.py` | MV3 로드, 옵션/팝업 렌더링, 설정 저장, CDP 연결, 7901 리다이렉트 0건/HTTP 200, 콜백 수신, 가드 미주입, 복사 허용, 예외 0건 |
| `tools/test_lna.py --grant` | 공개 주소 → loopback 시나리오에서 JSONP 콜백 수신 |
| `tools/test_replacement.py` | `html_safe.js?v=0` 200 응답, 첨부 JS 실행, `window.htmlSafe.installed === 1` |
| `tools/test_local_api.py` | 14315 세 가지 본문 형식, 10039 환경정보 JSONP, 팝업에 병합 규칙 표시, 로그 기록 |

Chrome 137 이상에서는 보안상 `--load-extension` 명령행 스위치가 무시되므로 자동 검증은 Chromium 158을 사용했습니다. 실제 설치는 위의 `chrome://extensions` 방법으로 진행하면 됩니다.
