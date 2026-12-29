# Parking Lotation (안드로이드 3D 주차·촬영위치 PWA)

안드로이드 크롬에서 **설치 없이 바로 열고, 홈 화면에 추가해 앱처럼 쓰는** 3D 촬영 위치 확인 + 차로 이동 경로 + 마지막 주차 위치 저장 PWA입니다.
외부 라이브러리·CDN·폰트 없이 **순수 HTML/CSS/JS + Canvas 2D 3D 투영 엔진**으로만 구현해 오프라인에서도 100% 동작합니다.

> 앱 이름: **Parking Lotation** — `manifest.webmanifest`, `index.html`, `sw.js` 캐시(`parking-lotation-v1`), 아이콘 전반에 반영.

---

## 1. 바로 실행하기

### 로컬 (PC에서 미리보기)

```bash
cd projects/android-parking-3d
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080 열기
```

`localhost` 는 HTTPS와 동등하게 취급되어 카메라·GPS·센서·Service Worker가 동작합니다.

### 안드로이드 크롬에서 사용 (HTTPS 필요)

카메라(`getUserMedia`), GPS(`geolocation`), 센서(`DeviceOrientation/Motion`), Service Worker, 홈 화면 설치는 모두 **HTTPS 보안 컨텍스트**에서만 동작합니다.
GitHub Pages 같은 정적 HTTPS 호스팅에 이 폴더를 그대로 올리면 됩니다. (`.nojekyll` 포함 → Jekyll 처리 없이 그대로 서빙)

1. 안드로이드 크롬으로 배포 주소를 엽니다.
2. 주소창 오른쪽 메뉴 → **홈 화면에 추가**(또는 앱 내 `앱 설치` 버튼) → 홈 화면 아이콘으로 앱처럼 실행됩니다.
3. 첫 사용 시 카메라·위치·센서 권한을 묻습니다. 한 번 허용하면 이후 유지됩니다.

---

## 2. 화면 구성 (4개 탭)

| 탭 | 기능 |
|---|---|
| 📸 **스캔/이동** | 후면 카메라 미리보기, 수동 셔터 촬영, 자동 연속 캡처(2초/1.5m/둘 다), GPS 실시간 경로, 실내 나침반+걸음/수동 이동 패드, 층수 선택(B5~3F), 썸네일 |
| 🧊 **3D 뷰어** | 순수 Canvas 3D 투영 엔진. 드래그 궤도 회전, 핀치/휠/버튼 줌, 탑뷰·입체뷰 전환, 층별 바닥 그리드, 이동 경로 라인, 사진 위치+카메라 프러스텀 핀, 마지막 주차 위치 자동차 마커+맥동 링. **사진 핀을 탭하면 그 위치에서 찍은 사진과 좌표·방향·시간 팝업** |
| 🧭 **내 차 찾기** | 마지막 주차 위치까지 남은 거리(m)·층수 차이·회전 화살표 실시간 표시. 카카오맵/네이버지도/구글맵 바로가기(야외). `poses.json` / 사진+poses JSON 번들 내보내기 |
| 🚗 **주차** | 큰 `🚗 마지막 주차 위치 저장` 버튼(스캔 탭에도 있음), 현재 마지막 주차 요약, 주차 기록 이력(최대 10건 · 복원 · 삭제), 현재 세션 정보·경로만 비우기 |

### 핵심 특징

- **마지막 주차 위치 저장**: 누르면 현재까지의 이동 경로 전체, 촬영 프레임 목록, 좌표(x,y,z)·층수·방향·GPS·기둥 메모를 `IndexedDB`(전체)와 `localStorage`(축약 요약)에 함께 보관. 이전 기록은 최대 10건 유지하며 각 기록을 다시 "마지막 주차"로 복원할 수 있습니다.
- **층수**: `B5, B4, B3, B2, B1, 1F, 2F, 3F` 버튼. 1층당 3.2m로 `y` 에 자동 반영(1F=0, 2F=3.2, B1=-3.2, B5=-16).
- **GPS**: `navigator.geolocation.watchPosition` 최초 수신점을 원점으로 위경도 → 미터 로컬 좌표(x=동쪽, z=남쪽, 북쪽=-z) 변환. 이동 시 경로 점 추가, 진행 방향(heading)은 GPS heading 사용.
- **실내**: 지하에서 GPS가 끊기면 나침반(`DeviceOrientationEvent`, Android `deviceorientationabsolute`·iOS `webkitCompassHeading`) + 가속도계 걸음 감지(`DeviceMotionEvent` + `StepDetector`, 0.72m/걸음) + 화면 이동 패드(전진/후진/좌/우, ↺↻ 15° 회전, 길게 누르면 반복)로 `(x, y, z)` 경로를 이어 기록합니다.
- **사진 저장 형식**: `{ id, timestamp, dataUrl(최대 960px JPEG 0.72 압축), pos:{x,y,z}, heading, lat, lng, accuracy, floor, floorLabel, note, source, width, height }` → IndexedDB `photos` 스토어.
- **자동 연속 캡처**: `꺼짐 / 2초 간격 / 1.5m 이동 간격 / 2초 + 1.5m` 중 선택. 카메라를 켜고 이동하면 자동으로 프레임을 저장합니다.
- **3D 뷰어**: 60fps `requestAnimationFrame` 렌더. 층별 바닥 그리드, 이동 경로 3D 라인, 사진 위치 + 카메라 시야 피라미드(프러스텀), 마지막 주차 위치 자동차 아이콘 + 맥동 링, 현재 위치 점. 핀 탭 → 사진 팝업(메모 저장·삭제 가능).
- **PC 3D 복원 내보내기**: `poses.json`(위치·방향·카메라 내부 파라미터, 이미지 제외) 또는 `사진 + poses 번들`(dataUrl 포함, COLMAP 등으로 넘길 수 있는 JSON 번들). 사진마다 3D 위치, 쿼터니언, 시선 벡터, PINHOLE 카메라(fx/fy/cx/cy, hfov 65°)를 포함합니다.

---

## 3. 파일 구조

```
projects/android-parking-3d/
├── index.html                  # 4개 탭 UI (한국어, 다크 HUD)
├── styles.css                  # #0f1419 배경 + 에메랄드/시안 포인트 테마
├── app.js                      # 카메라·GPS·센서 추적·촬영·주차 저장·내 차 찾기·내보내기
├── js/
│   ├── core.js                 # 순수 로직: 좌표 변환·방향·걸음 감지·3D 투영·프러스텀·저장소·번들
│   └── viewer3d.js             # 순수 Canvas 2D 3D 뷰어 엔진 (Orbit·Pinch·Pick)
├── manifest.webmanifest        # PWA manifest (name/short_name: Parking Lotation)
├── sw.js                       # Service Worker — 캐시 parking-lotation-v1, 오프라인 캐시
├── icons/
│   ├── icon-192.png            # 192×192 any
│   ├── icon-512.png            # 512×512 any
│   ├── icon-maskable-512.png   # 512×512 maskable
│   └── apple-touch-icon.png    # 180×180
├── tools/make_icons.py         # Pillow 아이콘 생성 스크립트
├── tests/
│   ├── test_app.js             # 단위·통합 테스트 303개 (Node 또는 QuickJS)
│   ├── run_tests.py            # QuickJS 러너 (Node 없는 환경)
│   ├── test_ui.js              # 가짜 DOM 기반 UI 스모크 테스트 79개
│   ├── run_ui_test.py          # UI 스모크용 QuickJS 러너
│   └── test_assets.py          # 아이콘·manifest·SW·CDN 부재 정적 검증 75개
├── .nojekyll                   # GitHub Pages 용
├── .gitignore
└── README.md
```

---

## 4. 저장소 설계

| 저장 위치 | 키 / 스토어 | 내용 |
|---|---|---|
| `localStorage` | `pl.lastParking` | 마지막 주차 기록 축약본(경로 최대 120점 샘플, 사진 dataUrl 제외) |
| `localStorage` | `pl.history` | 주차 기록 이력 최대 10건 (축약본, 최신순) |
| `localStorage` | `pl.session` | 현재 세션(층·위치·방향·원점·경로 최대 1200점) — 새로고침 후 이어서 기록 |
| IndexedDB `parking-lotation` | `photos` | 촬영 사진 전체(dataUrl 포함) |
| IndexedDB `parking-lotation` | `parkings` | 주차 기록 전체(경로 전체점·사진 요약) — 최대 10건 유지 |
| IndexedDB `parking-lotation` | `kv` | 예약(향후 확장용) |

IndexedDB를 쓸 수 없는 환경(사생활 보호 모드 등)에서는 자동으로 메모리 저장소로 폴백하고, `localStorage` 축약본으로 최소 기능을 유지합니다.

### 좌표계

- `x` = 동쪽(+), `z` = 남쪽(+), 즉 **북쪽 = -z**, `y` = 높이(위 +).
- 원점은 최초 GPS 수신 위치(또는 앱에서 처음 시작한 `(0, 0)`).
- `1F y = 0`, `1개 층 = 3.2m`, `B1 = -3.2`, `B5 = -16`, `3F = +6.4`.
- `heading` = 0° 북, 시계방향(90° 동).

---

## 5. 테스트

Node.js가 있으면:

```bash
node tests/test_app.js        # 303개 검사 (구문·좌표·투영·저장소·번들·정적 검증·통합 시나리오)
python3 tests/test_assets.py  # 75개 검사 (아이콘·manifest·SW 캐시 목록·외부 CDN 부재)
```

Node.js가 없는 환경에서는 QuickJS(파이썬 `quickjs` 패키지) 러너로 같은 테스트를 실행합니다:

```bash
python3 tests/run_tests.py     # 단위·통합 테스트 303개
python3 tests/run_ui_test.py   # UI 스모크 테스트 79개 (가짜 DOM + Canvas 렌더)
python3 tests/test_assets.py   # 정적 자산 검사 75개
```

- **`test_ui.js`** 는 `index.html` 의 모든 id 를 가진 가짜 DOM, `getUserMedia`·`geolocation`·`DeviceOrientation/Motion`·Canvas 2D·IndexedDB 폴백 모크를 만들고 `app.js` 를 실제로 실행해 초기화 → 층 선택 → 이동 패드 → GPS → 나침반 → 걸음 → 카메라 촬영 → 자동 촬영 → 사진 모달 → 주차 저장 → 내 차 찾기 → 이력 복원/삭제 → 3D 뷰어 렌더 → 내보내기 → 경로 초기화를 검증합니다.

테스트 항목 요약:

1. **구문 검사** — `app.js`, `js/core.js`, `js/viewer3d.js`, `sw.js`, manifest JSON
2. **층수 변환** — B5~3F ↔ y(m), 라벨 파싱
3. **위경도 변환** — 위도/경도 1° 거리, cos(lat) 보정, 왕복 변환 오차
4. **방향** — heading 벡터, 방위각, 상대각(-180~180), 8방위 한국어
5. **경로** — 3D 거리, 샘플링(시작·끝 보존), 기록 축약(dataUrl 제거)
6. **걸음 감지** — 임계값 상승/하강, 최소 간격 280ms, 12걸음 시뮬레이션
7. **3D 투영** — 카메라 기저, 중앙 투영, 가려짐(뒤쪽), 거리/스케일, 궤도 회전, 줌, 탑뷰 방위
8. **프러스텀·핀 픽킹** — 시야 모서리 4개, 방향, 화면 좌표 픽킹, 뒤쪽 사진 제외
9. **저장소** — 저장/재시작 복원, 이력 최대 10건·오래된 기록 정리, 복원, 마지막/비-마지막 삭제, 사진 저장소
10. **번들** — 쿼터니언 회전 검증, poses 전용 vs 이미지 포함, COLMAP용 카메라 파라미터, 지도 링크
11. **정적 검증** — `Parking Lotation` 이름 반영, manifest/SW 캐시, 외부 CDN 없음, DOM id 누락 검사
12. **통합 시나리오** — B2 주차 → 1F로 이동 → 남은 거리·방위·층수차·번들·복원
13. **UI 스모크(별도 `run_ui_test.py`)** — 실제 `app.js` 흐름과 Canvas 3D 렌더 코드 예외 없음

---

## 6. 권한·환경 주의사항

- 카메라·위치·센서·Service Worker는 **HTTPS(또는 localhost)** 에서만 동작합니다. `http://` LAN 주소로 열면 카메라·GPS가 막힙니다.
- 안드로이드 크롬은 `DeviceOrientationEvent`/`DeviceMotionEvent` 권한 요청 API가 필요 없지만, 기기에 따라 나침반(자기계) 정확도가 낮을 수 있습니다. 실내에서는 수동 패드로 방향·위치를 보정하세요.
- iOS 사파리/크롬은 센서에 `requestPermission()` 사용자 제스처가 필요해 **`🧭 센서 권한`** 버튼으로 요청합니다.
- 지하에서는 GPS 좌표가 없으므로 지도 앱 바로가기가 비활성화되고 화살표·거리·층수 안내만 동작합니다.
- `localStorage` 에는 경로를 축약(120점)해 저장하므로, 긴 경로의 원본은 IndexedDB에 보관됩니다.
- 배포 후 파일을 수정하면 `sw.js` 의 `CACHE_NAME` 버전(`parking-lotation-v1` → `v2` …)을 올려 주세요.
