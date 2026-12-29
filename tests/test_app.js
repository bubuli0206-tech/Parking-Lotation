/*!
 * tests/test_app.js — Parking Lotation 단위·통합 테스트
 *
 * 실행 방법
 *   1) Node:    node tests/test_app.js
 *   2) QuickJS: python3 tests/run_tests.py   (Node 가 없는 환경)
 *
 * 검사 범위: 구문, 상수/층수 변환, 위경도↔미터, 방향/방위각, 걸음 감지,
 *            경로/압축, 3D 투영/프러스텀/핀 픽킹, 주차 저장·복원·이력(최대 10),
 *            poses 번들/쿼터니언, 지도 링크, index.html·manifest·sw.js 정적 검증
 */
(function (global) {
  "use strict";

  var RESULT = { checks: 0, passed: 0, failed: 0, groups: {}, failures: [] };
  var currentGroup = "";

  function group(name) {
    currentGroup = name;
    if (!RESULT.groups[name]) RESULT.groups[name] = { passed: 0, failed: 0 };
    console.log("\n■ " + name);
  }
  function check(cond, msg) {
    RESULT.checks++;
    if (cond) {
      RESULT.passed++;
      RESULT.groups[currentGroup].passed++;
    } else {
      RESULT.failed++;
      RESULT.groups[currentGroup].failed++;
      RESULT.failures.push("[" + currentGroup + "] " + msg);
      console.log("  ✗ " + msg);
    }
  }
  function eq(a, b, msg) {
    check(a === b, msg + " — 기대 " + JSON.stringify(b) + ", 실제 " + JSON.stringify(a));
  }
  function approx(a, b, tol, msg) {
    check(typeof a === "number" && isFinite(a) && Math.abs(a - b) <= tol,
      msg + " — 기대 " + b + "±" + tol + ", 실제 " + a);
  }

  // ── 소스 로드 ──
  var SRC = {};
  var CORE = null;
  var USE_NODE = typeof require === "function" && typeof module !== "undefined" && typeof __dirname !== "undefined";

  function loadSources() {
    if (USE_NODE) {
      var fs = require("fs"), path = require("path");
      var base = path.join(__dirname, "..");
      var files = {
        "index.html": "index.html", "styles.css": "styles.css", "app.js": "app.js",
        "js/core.js": "js/core.js", "js/viewer3d.js": "js/viewer3d.js",
        "sw.js": "sw.js", "manifest.webmanifest": "manifest.webmanifest"
      };
      Object.keys(files).forEach(function (k) {
        SRC[k] = fs.readFileSync(path.join(base, files[k]), "utf8");
      });
      CORE = require(path.join(base, "js/core.js"));
    } else if (global.__SOURCES__) {
      SRC = global.__SOURCES__;
      (0, eval)(SRC["js/core.js"]);
      CORE = global.ParkingCore;
    } else {
      throw new Error("소스를 불러올 수 없습니다 (Node 또는 QuickJS 러너로 실행하세요)");
    }
  }

  function finish() {
    RESULT.ok = RESULT.failed === 0;
    console.log("\n══════════════════════════════════");
    console.log("총 " + RESULT.checks + "개 검사 · 통과 " + RESULT.passed + " · 실패 " + RESULT.failed);
    if (RESULT.failed) {
      console.log("실패 목록:");
      RESULT.failures.forEach(function (f) { console.log("  - " + f); });
    }
    console.log(RESULT.ok ? "✅ 전체 통과" : "❌ 실패 있음");
    global.__TEST_RESULT__ = RESULT;
    if (USE_NODE && typeof process !== "undefined") process.exitCode = RESULT.ok ? 0 : 1;
  }

  // ═════════════════════════ 1. 구문 검사 ═════════════════════════
  function testSyntax() {
    group("구문 검사");
    ["app.js", "js/core.js", "js/viewer3d.js", "sw.js"].forEach(function (name) {
      var ok = false, err = null;
      try { new Function(SRC[name]); ok = true; } catch (e) { err = e; }
      check(ok, name + " 구문 오류 없음" + (err ? " (" + err.message + ")" : ""));
    });
    var mf = null;
    try { mf = JSON.parse(SRC["manifest.webmanifest"]); } catch (e) { mf = null; }
    check(!!mf, "manifest.webmanifest 가 유효한 JSON");
  }

  // ═════════════════════════ 2. 상수·층수 ═════════════════════════
  function testConstants() {
    group("앱 상수 · 층수 변환");
    eq(CORE.APP_NAME, "Parking Lotation", "APP_NAME");
    eq(CORE.FLOOR_HEIGHT, 3.2, "FLOOR_HEIGHT");
    eq(CORE.FLOORS.length, 8, "FLOORS 개수 (B5~3F)");
    eq(CORE.FLOORS[0].label, "B5", "첫 층 라벨");
    eq(CORE.FLOORS[7].label, "3F", "마지막 층 라벨");
    eq(CORE.MAX_HISTORY, 10, "MAX_HISTORY");

    eq(CORE.floorToY(1), 0, "1F → y 0");
    eq(CORE.floorToY(2), 3.2, "2F → y 3.2");
    eq(CORE.floorToY(3), 6.4, "3F → y 6.4");
    eq(CORE.floorToY(-1), -3.2, "B1 → y -3.2");
    eq(CORE.floorToY(-5), -16, "B5 → y -16");
    eq(CORE.floorLabel(1), "1F", "level 1 → 1F");
    eq(CORE.floorLabel(-5), "B5", "level -5 → B5");
    eq(CORE.floorLabel(3), "3F", "level 3 → 3F");
    eq(CORE.parseFloor("B5"), -5, "parseFloor B5");
    eq(CORE.parseFloor("1f"), 1, "parseFloor 1f (소문자)");
    eq(CORE.parseFloor(" B3 "), -3, "parseFloor 공백");
    eq(CORE.parseFloor("4F"), null, "parseFloor 범위 밖 4F");
    eq(CORE.parseFloor("B6"), null, "parseFloor 범위 밖 B6");
    eq(CORE.parseFloor("B0"), null, "parseFloor B0");
    eq(CORE.parseFloor("abc"), null, "parseFloor 알 수 없음");
    eq(CORE.floorByLabel("2F").level, 2, "floorByLabel 2F");
  }

  // ═════════════════════════ 3. 좌표 변환 ═════════════════════════
  function testGeo() {
    group("위경도 ↔ 로컬 미터 좌표");
    var o = { lat: 37.0, lng: 127.0 };
    var north = CORE.geoToLocal(37.001, 127.0, o);
    approx(north.x, 0, 1e-4, "북쪽 이동 시 x=0");
    approx(north.z, -110.54, 0.001, "위도 +0.001° → z -110.54m (북쪽 = -z)");

    var east = CORE.geoToLocal(37.0, 127.001, o);
    var expectX = 111320 * Math.cos(37 * Math.PI / 180) * 0.001;
    approx(east.x, expectX, 0.001, "경도 +0.001° → x = 111320·cos(lat)·Δlng");
    approx(east.z, 0, 1e-4, "동쪽 이동 시 z=0");

    var north60 = CORE.geoToLocal(60.001, 127.0, { lat: 60, lng: 127 });
    approx(north60.z, -110.54, 0.001, "위도 60°에서도 위도 0.001° = 110.54m");

    var east60a = CORE.geoToLocal(60, 128.001, { lat: 60, lng: 128 }).x;
    var east0a = CORE.geoToLocal(0, 128.001, { lat: 0, lng: 128 }).x;
    approx(east60a, east0a * 0.5, 0.1, "위도 60° 경도 거리는 적도의 절반(cos60=0.5)");

    var lat = 37.123456, lng = 127.654321;
    var loc = CORE.geoToLocal(lat, lng, o);
    var back = CORE.localToGeo(loc.x, loc.z, o);
    approx(back.lat, lat, 1e-7, "localToGeo 역변환 위도");
    approx(back.lng, lng, 1e-7, "localToGeo 역변환 경도");

    approx(CORE.distance2D({ x: 0, z: 0 }, north), 110.54, 0.01, "distance2D 북쪽 110.54m");
    approx(CORE.distance2D({ x: 0, z: 0 }, { x: 3, z: 4 }), 5, 1e-9, "distance2D 3-4-5");
    approx(CORE.distance3D({ x: 0, y: 0, z: 0 }, { x: 0, y: 3.2, z: 0 }), 3.2, 1e-9, "distance3D 높이차");
  }

  // ═════════════════════════ 4. 방향·방위각 ═════════════════════════
  function testHeading() {
    group("방향 · 방위각 · 상대각");
    var n = CORE.headingVector(0), e = CORE.headingVector(90), s = CORE.headingVector(180), w = CORE.headingVector(270);
    approx(n.dx, 0, 1e-9, "0°(북) dx=0"); approx(n.dz, -1, 1e-9, "0°(북) dz=-1");
    approx(e.dx, 1, 1e-9, "90°(동) dx=1"); approx(e.dz, 0, 1e-9, "90°(동) dz=0");
    approx(s.dx, 0, 1e-9, "180°(남) dx=0"); approx(s.dz, 1, 1e-9, "180°(남) dz=1");
    approx(w.dx, -1, 1e-9, "270°(서) dx=-1"); approx(w.dz, 0, 1e-9, "270°(서) dz=0");

    approx(CORE.vectorHeading(0, -1), 0, 1e-9, "vectorHeading 북");
    approx(CORE.vectorHeading(1, 0), 90, 1e-9, "vectorHeading 동");
    approx(CORE.vectorHeading(0, 1), 180, 1e-9, "vectorHeading 남");
    approx(CORE.vectorHeading(-1, 0), 270, 1e-9, "vectorHeading 서");
    approx(CORE.vectorHeading(1, -1), 45, 1e-9, "vectorHeading 북동");
    eq(CORE.vectorHeading(0, 0), 0, "vectorHeading 영벡터는 0");

    approx(CORE.bearingDeg({ x: 0, z: 0 }, { x: 0, z: -10 }), 0, 1e-9, "bearing 북");
    approx(CORE.bearingDeg({ x: 0, z: 0 }, { x: 10, z: 0 }), 90, 1e-9, "bearing 동");
    approx(CORE.bearingDeg({ x: 2, z: 2 }, { x: 2, z: -8 }), 0, 1e-9, "bearing 상대 좌표 북");

    eq(CORE.normalizeHeading(-10), 350, "normalizeHeading -10");
    eq(CORE.normalizeHeading(720), 0, "normalizeHeading 720");
    approx(CORE.relativeAngle(350, 10), -20, 1e-9, "relativeAngle 350-10 = -20");
    approx(CORE.relativeAngle(10, 350), 20, 1e-9, "relativeAngle 10-350 = +20");
    approx(CORE.relativeAngle(180, -170), -10, 1e-9, "relativeAngle 180-(-170) = -10");

    eq(CORE.cardinal(0), "북", "cardinal 0");
    eq(CORE.cardinal(45), "북동", "cardinal 45");
    eq(CORE.cardinal(90), "동", "cardinal 90");
    eq(CORE.cardinal(180), "남", "cardinal 180");
    eq(CORE.cardinal(225), "남서", "cardinal 225");
    eq(CORE.cardinal(315), "북서", "cardinal 315");
    eq(CORE.cardinal(359), "북", "cardinal 359");
    eq(CORE.headingText(127), "127° 남동", "headingText 127");
  }

  // ═════════════════════════ 5. 경로 계산·압축 ═════════════════════════
  function testPath() {
    group("경로 길이 · 압축 · 기록 요약");
    eq(CORE.pathLength([]), 0, "빈 경로 길이 0");
    eq(CORE.pathLength([{ x: 0, y: 0, z: 0 }]), 0, "점 1개 길이 0");
    approx(CORE.pathLength([{ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }, { x: 3, y: 0, z: 4 }]), 7, 1e-9, "3-4-5 경로 길이 7");
    approx(CORE.pathLength([
      { x: 0, y: 0, z: 0 }, { x: 0, y: 3.2, z: 0 }, { x: 0, y: 3.2, z: 3.2 }
    ]), 6.4, 1e-9, "층 이동 포함 3D 경로");

    var pts = [];
    for (var i = 0; i < 1000; i++) pts.push({ x: i, y: 0, z: 0 });
    var ds = CORE.downsamplePath(pts, 120);
    eq(ds.length, 120, "downsamplePath 1000 → 120개");
    eq(ds[0].x, 0, "downsamplePath 시작점 보존");
    eq(ds[ds.length - 1].x, 999, "downsamplePath 끝점 보존");
    var mono = true;
    for (var j = 1; j < ds.length; j++) if (ds[j].x < ds[j - 1].x) mono = false;
    check(mono, "downsamplePath 순서 단조 증가");
    var shortArr = [{ x: 1, y: 0, z: 1 }, { x: 2, y: 0, z: 2 }];
    var shortDs = CORE.downsamplePath(shortArr, 120);
    check(shortDs.length === 2 && shortDs[0].x === 1, "짧은 경로는 그대로");
    check(shortDs !== shortArr, "downsamplePath 새 배열 반환");

    var rec = {
      id: "pk_1", createdAt: "2026-12-30T00:00:00.000Z", timestamp: 1000,
      pos: { x: 5, y: 3.2, z: -2 }, floor: 2, heading: 127.4, lat: 37, lng: 127, accuracy: 8,
      note: "B2 기둥 14번", path: pts, photoCount: 2, distance: 999,
      photos: [
        { id: "ph_a", timestamp: 900, pos: { x: 1, y: 0, z: 1 }, heading: 10, dataUrl: "data:image/jpeg;base64,AAAA" },
        { id: "ph_b", timestamp: 950, pos: { x: 2, y: 0, z: 2 }, heading: 20, dataUrl: "data:image/jpeg;base64,BBBB" }
      ]
    };
    var c = CORE.compactRecord(rec, 50);
    eq(c.path.length, 50, "compactRecord 경로 샘플링 50개");
    eq(c.floorLabel, "2F", "compactRecord floorLabel 계산");
    eq(c.note, "B2 기둥 14번", "compactRecord 메모 유지");
    check(JSON.stringify(c).indexOf("data:image") === -1, "compactRecord 에 dataUrl 미포함");
    check(JSON.stringify(c).indexOf("dataUrl") === -1, "compactRecord 에 dataUrl 키 미포함");
    eq(c.photos.length, 2, "compactRecord 사진 요약 2개");
    eq(c.photos[0].id, "ph_a", "compactRecord 사진 id 유지");
    eq(c.photos[0].pos.x, 1, "compactRecord 사진 위치 유지");
    check(c.path !== rec.path, "compactRecord 경로는 새 배열");
  }

  // ═════════════════════════ 6. 걸음 감지 ═════════════════════════
  function testStepDetector() {
    group("걸음 감지기 (StepDetector)");
    var sd = new CORE.StepDetector();
    eq(sd.push(0, 9.8, 0, 1000), false, "정지(9.8)는 걸음 아님");
    eq(sd.push(0, 12.6, 0, 1100), true, "고임계값 돌파 → 첫 걸음");
    eq(sd.push(0, 12.8, 0, 1150), false, "연속 고값은 중복 걸음 아님");
    eq(sd.push(0, 8.9, 0, 1200), false, "저임계값에서 재무장");
    eq(sd.push(0, 12.4, 0, 1300), false, "최소 간격 280ms 이내 걸음 무시");
    eq(sd.push(0, 8.8, 0, 1350), false, "다시 재무장");
    eq(sd.push(0, 12.1, 0, 1400), true, "400ms 후 걸음 인정");
    eq(sd.stepCount, 2, "stepCount 누적 2");

    var sd2 = new CORE.StepDetector({ stepLength: 0.7 });
    var count = 0;
    var t = 0;
    for (var k = 0; k < 12; k++) {
      if (sd2.push(0, 12.5, 0, t)) count++;
      if (sd2.push(0, 9.0, 0, t + 120)) count++;
      t += 520;
    }
    eq(count, 12, "걸음 12회 시뮬레이션 → 12걸음");
    approx(sd2.stepLength, 0.7, 1e-9, "stepLength 옵션 반영");
    sd2.reset();
    eq(sd2.stepCount, 0, "reset 후 stepCount 0");
    eq(sd2.armed, true, "reset 후 armed");
  }

  // ═════════════════════════ 7. 3D 투영 ═════════════════════════
  function testProjection() {
    group("3D 카메라 · 원근 투영");
    var vp = { width: 400, height: 400 };
    var cam = { yaw: 0, pitch: 0, dist: 10, target: { x: 0, y: 0, z: 0 }, fov: CORE.DEFAULT_FOV };
    var c = CORE.computeCamera(cam);
    approx(c.eye.x, 0, 1e-9, "yaw 0 eye.x=0");
    approx(c.eye.y, 0, 1e-9, "pitch 0 eye.y=0");
    approx(c.eye.z, 10, 1e-9, "yaw 0 eye.z = +dist");
    approx(c.forward.z, -1, 1e-9, "시선 방향 -z");
    approx(c.right.x, 1, 1e-9, "카메라 right = +x");
    approx(c.up.y, 1, 1e-9, "카메라 up = +y");

    var center = CORE.projectPoint({ x: 0, y: 0, z: 0 }, cam, vp);
    approx(center.sx, 200, 1e-9, "타깃이 화면 중앙 x");
    approx(center.sy, 200, 1e-9, "타깃이 화면 중앙 y");
    approx(center.depth, 10, 1e-9, "타깃까지 깊이 10");
    var expectScale = (200 / Math.tan(CORE.DEFAULT_FOV / 2)) / 10;
    approx(center.scale, expectScale, 1e-6, "px/m 스케일 공식");
    check(center.visible, "타깃 visible");

    var eastPoint = CORE.projectPoint({ x: 1, y: 0, z: 0 }, cam, vp);
    var northPoint = CORE.projectPoint({ x: 0, y: 0, z: -1 }, cam, vp);
    var upPoint = CORE.projectPoint({ x: 0, y: 1, z: 0 }, cam, vp);
    check(eastPoint.sx > 200, "+x 는 화면 오른쪽");
    approx(northPoint.sy, 200, 1e-9, "수평 시선(pitch 0)에서 같은 높이의 북쪽 점은 화면 중앙 높이");
    check(upPoint.sy < 200, "+y 는 화면 위쪽");
    var camTilt = { yaw: 0, pitch: 0.5, dist: 10, target: { x: 0, y: 0, z: 0 }, fov: CORE.DEFAULT_FOV };
    var tiltedCenter = CORE.projectPoint({ x: 0, y: 0, z: 0 }, camTilt, vp);
    var tiltedNorth = CORE.projectPoint({ x: 0, y: 0, z: -3 }, camTilt, vp);
    check(tiltedNorth.visible && tiltedNorth.sy < tiltedCenter.sy, "위에서 내려다보는 시선에서 먼 북쪽(-z) 점은 화면 위쪽");

    var behind = CORE.projectPoint({ x: 0, y: 0, z: 20 }, cam, vp);
    check(!behind.visible, "카메라 뒤 점은 visible=false");
    check(behind.depth < 0, "카메라 뒤 점 depth < 0");

    // 멀수록 작게
    var far = CORE.projectPoint({ x: 1, y: 0, z: -20 }, cam, vp);
    var near = CORE.projectPoint({ x: 1, y: 0, z: 5 }, cam, vp);
    check(Math.abs(far.sx - 200) < Math.abs(near.sx - 200), "먼 점은 중앙에 더 가깝게(작게) 투영");
    check(far.scale < near.scale, "먼 점의 px/m 스케일이 더 작음");

    // 궤도 회전 yaw=90°: eye 가 +x 쪽
    var cam90 = { yaw: Math.PI / 2, pitch: 0, dist: 10, target: { x: 0, y: 0, z: 0 }, fov: CORE.DEFAULT_FOV };
    var c90 = CORE.computeCamera(cam90);
    approx(c90.eye.x, 10, 1e-9, "yaw 90° eye 가 +x");
    approx(c90.eye.z, 0, 1e-9, "yaw 90° eye.z=0");
    var pEast = CORE.projectPoint({ x: 5, y: 0, z: 0 }, cam90, vp);
    var pWest = CORE.projectPoint({ x: -5, y: 0, z: 0 }, cam90, vp);
    approx(pEast.depth, 5, 1e-9, "동쪽 점이 카메라 가까이(depth 5)");
    approx(pWest.depth, 15, 1e-9, "서쪽 점이 멀리(depth 15)");

    // 줌(거리 2배) → 화면 오프셋 절반
    var camZoom = { yaw: 0, pitch: 0, dist: 20, target: { x: 0, y: 0, z: 0 }, fov: CORE.DEFAULT_FOV };
    var pZ = CORE.projectPoint({ x: 1, y: 0, z: 0 }, camZoom, vp);
    approx(pZ.sx - 200, (eastPoint.sx - 200) / 2, 1e-6, "dist 2배 → 화면 변위 절반");
    approx(pZ.scale, eastPoint.scale / 2, 1e-9, "dist 2배 → 스케일 절반");

    // 탑뷰 (pitch 89°) : 북쪽이 화면 위, 동쪽이 화면 오른쪽
    var camTop = { yaw: 0, pitch: 1.545, dist: 30, target: { x: 0, y: 0, z: 0 }, fov: CORE.DEFAULT_FOV };
    var tCenter = CORE.projectPoint({ x: 0, y: 0, z: 0 }, camTop, vp);
    var tNorth = CORE.projectPoint({ x: 0, y: 0, z: -5 }, camTop, vp);
    var tEast = CORE.projectPoint({ x: 5, y: 0, z: 0 }, camTop, vp);
    check(tCenter.visible && tNorth.visible && tEast.visible, "탑뷰에서 세 점 모두 보임");
    approx(tCenter.sx, 200, 1e-6, "탑뷰 중앙 x");
    check(tNorth.sy < tCenter.sy, "탑뷰 북쪽(-z)이 화면 위");
    check(tEast.sx > tCenter.sx, "탑뷰 동쪽(+x)이 화면 오른쪽");
    check(tNorth.sy < 200 && tEast.sx > 200, "탑뷰 방위 일치");

    // computeBounds
    var b = CORE.computeBounds([
      { x: -10, y: 0, z: -5 }, { x: 10, y: 6.4, z: 5 }, { x: 0, y: 3.2, z: 0 }
    ]);
    approx(b.center.x, 0, 1e-9, "bounds center.x");
    approx(b.center.y, 3.2, 1e-9, "bounds center.y");
    approx(b.center.z, 0, 1e-9, "bounds center.z");
    check(b.radius > 9, "bounds radius 계산");

    // 같은 입력 → 같은 출력
    var r1 = CORE.projectPoint({ x: 3, y: 2, z: -4 }, { yaw: -0.7, pitch: 0.6, dist: 25, target: { x: 1, y: 0, z: 1 }, fov: CORE.DEFAULT_FOV }, vp);
    var r2 = CORE.projectPoint({ x: 3, y: 2, z: -4 }, { yaw: -0.7, pitch: 0.6, dist: 25, target: { x: 1, y: 0, z: 1 }, fov: CORE.DEFAULT_FOV }, vp);
    eq(r1.sx, r2.sx, "투영 결정적 sx");
    eq(r1.sy, r2.sy, "투영 결정적 sy");
  }

  // ═════════════════════════ 8. 프러스텀 · 핀 픽킹 ═════════════════════════
  function testFrustumAndPick() {
    group("카메라 프러스텀 · 핀 픽킹");
    var photo = { id: "ph1", pos: { x: 0, y: 3.2, z: 0 }, heading: 0 };
    var fr = CORE.frustumRays(photo, { length: 2 });
    eq(fr.corners.length, 4, "프러스텀 모서리 4개");
    approx(fr.apex.x, 0, 1e-9, "apex x");
    approx(fr.apex.y, 3.2, 1e-9, "apex y");
    approx(fr.forwardEnd.z, -2, 1e-9, "heading 0 북쪽(-z)으로 2m");
    approx(fr.forwardEnd.x, 0, 1e-9, "heading 0 정면 x=0");
    for (var i = 0; i < 4; i++) {
      var d = CORE.distance3D(fr.apex, fr.corners[i]);
      approx(d, 2, 1e-6, "모서리 " + (i + 1) + " 거리 = length 2m");
    }
    check(fr.corners[0].x < 0, "좌상 모서리 x < 0");
    check(fr.corners[1].x > 0, "우상 모서리 x > 0");
    check(fr.corners[0].y > fr.apex.y, "상단 모서리 y > apex");
    check(fr.corners[2].y < fr.apex.y, "하단 모서리 y < apex");
    check(fr.corners[0].z < 0, "heading 0 프러스텀은 -z 방향");

    var eastPhoto = { id: "ph2", pos: { x: 0, y: 0, z: 0 }, heading: 90 };
    var fe = CORE.frustumRays(eastPhoto, { length: 2 });
    approx(fe.forwardEnd.x, 2, 1e-9, "heading 90 은 +x(동) 방향");
    approx(fe.forwardEnd.z, 0, 1e-9, "heading 90 정면 z=0");

    var vp = { width: 400, height: 400 };
    var cam = { yaw: 0, pitch: 0.6, dist: 20, target: { x: 0, y: 0, z: 0 }, fov: CORE.DEFAULT_FOV };
    var photos = [
      { id: "a", pos: { x: 0, y: 0, z: 0 } },
      { id: "b", pos: { x: 2, y: 0, z: 0 } },
      { id: "c", pos: { x: 0, y: 0, z: 20 } } // 카메라 뒤
    ];
    var pa = CORE.projectPoint(photos[0].pos, cam, vp);
    var pb = CORE.projectPoint(photos[1].pos, cam, vp);
    var hit = CORE.pickPhoto(photos, { x: pa.sx + 1, y: pa.sy + 1 }, cam, vp, 30);
    check(!!hit && hit.id === "a", "가장 가까운 핀 a 픽킹");
    check(!!hit && hit.index === 0, "픽킹 index 0");
    var hitB = CORE.pickPhoto(photos, { x: pb.sx, y: pb.sy }, cam, vp, 30);
    check(!!hitB && hitB.id === "b", "핀 b 픽킹");
    var miss = CORE.pickPhoto(photos, { x: 5, y: 5 }, cam, vp, 5);
    check(miss === null, "먼 클릭은 null");
    var behindHit = CORE.pickPhoto([photos[2]], { x: pa.sx, y: pa.sy }, cam, vp, 400);
    check(behindHit === null, "카메라 뒤 사진은 픽킹 제외");
  }

  // ═════════════════════════ 9. 저장소 (비동기) ═════════════════════════
  function makeRecord(i, nPts) {
    var path = [];
    for (var k = 0; k < (nPts || 30); k++) {
      path.push({ x: k * 0.5, y: i % 2 ? 3.2 : 0, z: -k * 0.4, floor: i % 2 ? 2 : 1, ts: 1000 + k, source: "gps", lat: 37, lng: 127 });
    }
    return {
      id: "pk_" + i, createdAt: new Date(1700000000000 + i * 60000).toISOString(), timestamp: 1700000000000 + i * 60000,
      pos: { x: i, y: i % 2 ? 3.2 : 0, z: -i }, floor: i % 2 ? 2 : 1, floorLabel: i % 2 ? "2F" : "1F",
      heading: i * 30, lat: 37 + i * 0.0001, lng: 127 + i * 0.0001, accuracy: 10,
      note: "기둥 " + i, path: path,
      photos: [{ id: "ph_" + i, timestamp: 1700000000000 + i * 60000, pos: { x: i, y: 0, z: -i }, heading: i * 10, note: "", dataUrl: "data:image/jpeg;base64,SHOULD_NOT_BE_IN_LOCAL" }],
      photoCount: 1, distance: 12.3
    };
  }

  async function testStore() {
    group("주차 저장소 (localStorage + IndexedDB · 최대 10건)");
    var local = CORE.createMemoryStorage();
    var db = CORE.createMemoryDB();
    var store = CORE.createStore({ local: local, db: db });

    eq(store.loadLastLocal(), null, "초기 마지막 주차 없음");
    eq(store.loadHistoryLocal().length, 0, "초기 이력 0건");

    // 첫 저장: 긴 경로(500점)가 IDB 에는 전체, localStorage 에는 120점 이하
    var big = makeRecord(1, 500);
    var res = await store.saveParking(big);
    eq(res.last.id, "pk_1", "saveParking 결과 last.id");
    eq(res.history.length, 1, "저장 후 이력 1건");
    eq(store.loadLastLocal().path.length, 120, "localStorage 축약본 경로 120점");
    eq(store.loadLastLocal().note, "기둥 1", "localStorage 축약본 메모");
    check(JSON.stringify(local.getItem(CORE.STORAGE_KEYS.last)).indexOf("data:image") === -1, "localStorage 에 dataUrl 저장 안 함");
    var full = await db.getParking("pk_1");
    check(!!full && full.path.length === 500, "IndexedDB 에 전체 경로 500점 저장");
    var lastFull = await store.loadLastFull();
    eq(lastFull.path.length, 500, "loadLastFull 은 IDB 전체본 반환");

    // 12건 저장 → 이력·DB 모두 10건, 최신순
    for (var i = 2; i <= 12; i++) await store.saveParking(makeRecord(i, 40));
    var hist = store.loadHistoryLocal();
    eq(hist.length, 10, "이력 최대 10건 유지");
    eq(hist[0].id, "pk_12", "이력 최신이 맨 앞");
    eq(hist[hist.length - 1].id, "pk_3", "가장 오래된 3건(pk_1,pk_2) 제외");
    var dbAll = await db.getAllParkings();
    eq(dbAll.length, 10, "IndexedDB parkings 도 10건으로 정리");
    var has1 = dbAll.some(function (p) { return p.id === "pk_1"; });
    check(!has1, "오래된 pk_1 은 IndexedDB 에서 삭제");

    // 이전 기록 복원
    var restored = await store.restoreParking("pk_7");
    check(!!restored && restored.id === "pk_7", "restoreParking(pk_7) 반환");
    eq(store.loadLastLocal().id, "pk_7", "복원 후 마지막 주차 id");
    eq(store.loadLastLocal().note, "기둥 7", "복원 후 메모");
    var lastAfter = await store.loadLastFull();
    eq(lastAfter.id, "pk_7", "복원 후 loadLastFull id");
    eq(lastAfter.path.length, 40, "복원 후 전체 경로 유지");
    check(restored.photos.length === 1 && restored.photos[0].id === "ph_7", "복원 기록 사진 요약 유지");

    // 마지막 기록 삭제 → 다음 최신 기록이 마지막이 됨
    var del = await store.deleteParking("pk_7");
    eq(del.history.length, 9, "삭제 후 이력 9건");
    eq(del.last.id, "pk_12", "마지막 삭제 시 다음 최신(pk_12)이 마지막");
    check(!del.history.some(function (h) { return h.id === "pk_7"; }), "이력에서 pk_7 제거");
    var dbAfterDel = await db.getAllParkings();
    check(!dbAfterDel.some(function (p) { return p.id === "pk_7"; }), "IDB 에서도 pk_7 삭제");

    // 마지막이 아닌 기록 삭제 → 마지막 유지
    var del2 = await store.deleteParking("pk_5");
    eq(del2.last.id, "pk_12", "비-마지막 삭제 시 마지막 유지");
    eq(del2.history.length, 8, "비-마지막 삭제 후 이력 8건");

    // 같은 id 덮어쓰기 (중복 이력 없음)
    var upd = makeRecord(12, 25); upd.note = "수정된 메모";
    await store.saveParking(upd);
    eq(store.loadHistoryLocal().length, 8, "같은 id 재저장 시 이력 중복 없음");
    eq(store.loadHistoryLocal()[0].note, "수정된 메모", "재저장 시 메모 갱신");
    eq(store.loadLastLocal().id, "pk_12", "재저장 시 마지막 갱신");

    // 세션 저장/복원
    var sess = { v: 1, floor: -2, floorLabel: "B2", pos: { x: 1.5, y: -6.4, z: -3.25 }, heading: 127, path: [{ x: 0, y: -6.4, z: 0 }, { x: 1.5, y: -6.4, z: -3.25 }] };
    eq(store.saveSession(sess), true, "saveSession 성공");
    var loaded = store.loadSession();
    eq(loaded.floorLabel, "B2", "loadSession floorLabel");
    approx(loaded.pos.z, -3.25, 1e-9, "loadSession pos.z");
    eq(loaded.path.length, 2, "loadSession path");

    // 새 store 인스턴스(앱 재시작)에서도 동일 local/db 로 복원
    var store2 = CORE.createStore({ local: local, db: db });
    eq(store2.loadLastLocal().id, "pk_12", "재시작 후 localStorage 마지막 유지");
    var last2 = await store2.loadLastFull();
    eq(last2.note, "수정된 메모", "재시작 후 IDB 전체본 복원");

    // 사진 저장소
    var p1 = { id: "ph_x", timestamp: 200, dataUrl: "data:image/jpeg;base64,AAA", pos: { x: 0, y: 0, z: 0 }, heading: 10, floor: 1 };
    var p2 = { id: "ph_y", timestamp: 100, dataUrl: "data:image/jpeg;base64,BBB", pos: { x: 1, y: 0, z: 1 }, heading: 20, floor: 1 };
    await store.addPhoto(p1);
    await store.addPhoto(p2);
    var photos = await store.listPhotos();
    eq(photos.length, 2, "listPhotos 2장");
    eq(photos[0].id, "ph_y", "listPhotos 시간순 정렬(오래된 것 먼저)");
    eq(photos[1].dataUrl, p1.dataUrl, "사진 dataUrl 유지");
    await store.deletePhoto("ph_x");
    var photos2 = await store.listPhotos();
    eq(photos2.length, 1, "deletePhoto 후 1장");
    eq(photos2[0].id, "ph_y", "남은 사진 ph_y");

    // IDB 없는 환경(폴백)에서도 동작
    var storeMem = CORE.createStore({ local: CORE.createMemoryStorage(), db: CORE.createMemoryDB() });
    await storeMem.saveParking(makeRecord(99, 20));
    eq(storeMem.loadLastLocal().id, "pk_99", "폴백 저장소 저장");
    var restoredLocalOnly = await storeMem.restoreParking("pk_99");
    check(!!restoredLocalOnly && restoredLocalOnly.id === "pk_99", "폴백 저장소 복원");
  }

  // ═════════════════════════ 10. 내보내기 · 지도 링크 ═════════════════════════
  function testExport() {
    group("poses 번들 · 쿼터니언 · 지도 링크");
    // 쿼터니언: heading 90 → 기본 전방 (0,0,-1) 을 (1,0,0) 으로 회전
    var q = CORE.quaternionFromHeading(90);
    approx(q.x, 0, 1e-6, "q.x = 0");
    approx(q.y, -Math.SQRT1_2, 1e-5, "heading 90 q.y = -0.7071");
    approx(q.z, 0, 1e-6, "q.z = 0");
    approx(q.w, Math.SQRT1_2, 1e-5, "heading 90 q.w = 0.7071");
    approx(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w, 1, 1e-6, "쿼터니언 크기 1");
    // v' = v + 2 qv × (qv × v + w v) 형태로 회전 검증
    var v = { x: 0, y: 0, z: -1 };
    var qv = { x: q.x, y: q.y, z: q.z };
    function cross(a, b) { return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }; }
    var t = cross(qv, { x: v.x + q.w * 0, y: v.y, z: v.z });
    // 표준 공식 t = 2*(qv × v); v' = v + w*t + qv × t
    var t2 = cross(qv, v);
    t2 = { x: t2.x * 2, y: t2.y * 2, z: t2.z * 2 };
    var qt = cross(qv, t2);
    var rotated = { x: v.x + q.w * t2.x + qt.x, y: v.y + q.w * t2.y + qt.y, z: v.z + q.w * t2.z + qt.z };
    approx(rotated.x, 1, 1e-5, "쿼터니언 회전 결과 x=1 (동쪽)");
    approx(rotated.y, 0, 1e-5, "쿼터니언 회전 결과 y=0");
    approx(rotated.z, 0, 1e-5, "쿼터니언 회전 결과 z=0");

    var photos = [
      { id: "ph_1", timestamp: 1000, pos: { x: 1, y: 0, z: -2 }, heading: 30, floor: 1, floorLabel: "1F", lat: 37.5, lng: 127.1, accuracy: 6, width: 960, height: 540, dataUrl: "data:image/jpeg;base64,PHOTO1", source: "manual", note: "1번" },
      { id: "ph_2", timestamp: 2000, pos: { x: 2, y: 3.2, z: -4 }, heading: 120, floor: 2, lat: null, lng: null, accuracy: null, width: 960, height: 540, dataUrl: "data:image/jpeg;base64,PHOTO2", source: "auto", note: "" }
    ];
    var origin = { lat: 37.5, lng: 127.1 };
    var parking = makeRecord(3, 10);
    var path = makeRecord(3, 10).path;

    var poses = CORE.buildPosesBundle({ photos: photos, path: path, parking: parking, origin: origin, includeImages: false, now: 1700000000000 });
    eq(poses.app, "Parking Lotation", "번들 app 이름");
    eq(poses.version, "1.0.0", "번들 버전");
    eq(poses.photoCount, 2, "번들 photoCount");
    eq(poses.photos.length, 2, "번들 photos 길이");
    eq(poses.floorHeight, 3.2, "번들 floorHeight");
    eq(poses.floors.length, 8, "번들 floors 8개");
    eq(poses.floors.find(function (f) { return f.label === "B5"; }).y, -16, "번들 floors B5 y=-16");
    eq(poses.floors.find(function (f) { return f.label === "3F"; }).y, 6.4, "번들 floors 3F y=6.4");
    eq(poses.coordinateSystem.x, "east", "좌표계 x=east");
    eq(poses.coordinateSystem.z, "south", "좌표계 z=south");
    eq(poses.origin.lat, 37.5, "origin lat");
    check(poses.exportedAt === new Date(1700000000000).toISOString(), "exportedAt ISO");

    var e0 = poses.photos[0];
    eq(e0.index, 1, "사진 index 1부터");
    eq(e0.file, "ph_1.jpg", "사진 파일명");
    eq(e0.pose.floorLabel, "1F", "사진 pose.floorLabel");
    approx(e0.pose.heading, 30, 1e-9, "사진 pose.heading");
    eq(e0.pose.lat, 37.5, "사진 pose.lat");
    approx(e0.lookDirection.x, Math.sin(30 * Math.PI / 180), 1e-5, "lookDirection x = sin(heading)");
    approx(e0.lookDirection.z, -Math.cos(30 * Math.PI / 180), 1e-5, "lookDirection z = -cos(heading)");
    approx(e0.camera.width, 960, 0, "camera.width");
    eq(e0.camera.model, "PINHOLE", "camera.model PINHOLE");
    approx(e0.camera.fx, (960 / 2) / Math.tan(65 * Math.PI / 360), 0.02, "camera.fx 계산");
    check(!("imageDataUrl" in e0), "poses 전용에는 imageDataUrl 없음");
    eq(poses.photos[1].pose.lat, null, "실내 사진 lat null");

    var bundle = CORE.buildPosesBundle({ photos: photos, path: path, parking: parking, origin: origin, includeImages: true, now: 1700000000000 });
    eq(bundle.photos[0].imageDataUrl, photos[0].dataUrl, "번들에 사진 dataUrl 포함");
    eq(bundle.photos[1].imageDataUrl, photos[1].dataUrl, "번들 두 번째 사진 포함");
    check(bundle.parking && bundle.parking.id === "pk_3", "번들 parking 포함");
    eq(bundle.path.length, 10, "번들 path 길이");
    bundle.path.push({ x: 999, y: 0, z: 999 });
    eq(path.length, 10, "번들 path 는 복사본(원본 불변)");

    var empty = CORE.buildPosesBundle({});
    eq(empty.photoCount, 0, "빈 번들 photoCount 0");
    check(empty.parking === null, "빈 번들 parking null");

    // 지도 링크
    var links = CORE.buildMapLinks(37.5665, 126.978, "내 차 위치");
    check(!!links, "지도 링크 생성");
    check(links.kakao.indexOf("https://map.kakao.com/link/map/") === 0, "카카오맵 링크");
    check(links.kakao.indexOf("37.5665,126.978") >= 0, "카카오맵 좌표 포함");
    check(links.kakao.indexOf(encodeURIComponent("내 차 위치")) >= 0, "카카오맵 라벨 인코딩");
    check(links.naver.indexOf("map.naver.com") >= 0 && links.naver.indexOf("126.978,37.5665") >= 0, "네이버지도 lng,lat 순서");
    check(links.google.indexOf("google.com/maps/search") >= 0 && links.google.indexOf("37.5665,126.978") >= 0, "구글맵 링크");
    eq(CORE.buildMapLinks(null, 127, "x"), null, "위도 없으면 null");
    eq(CORE.buildMapLinks(NaN, 127, "x"), null, "NaN 이면 null");

    check(/^\d{8}_\d{6}$/.test(CORE.fileStamp(1700000000000)), "fileStamp 형식 YYYYMMDD_HHmmss");
  }

  // ═════════════════════════ 11. 정적 파일 검증 ═════════════════════════
  function testStatics() {
    group("PWA 정적 구성 (index.html · manifest · sw.js)");
    var html = SRC["index.html"], sw = SRC["sw.js"], mfText = SRC["manifest.webmanifest"], app = SRC["app.js"];
    var mf = JSON.parse(mfText);

    check(html.indexOf("<title>Parking Lotation</title>") >= 0, "index.html <title>Parking Lotation</title>");
    check(html.indexOf("<h1>Parking Lotation</h1>") >= 0, "상단 헤더 타이틀 Parking Lotation");
    check(html.indexOf('aria-label="Parking Lotation 메뉴"') >= 0, "하단 탭바 라벨 Parking Lotation");

    eq(mf.name, "Parking Lotation", "manifest name");
    eq(mf.short_name, "Parking Lotation", "manifest short_name");
    eq(mf.display, "standalone", "manifest display");
    eq(mf.start_url, "./", "manifest start_url");
    eq(mf.scope, "./", "manifest scope");
    eq(mf.theme_color, "#0f1419", "manifest theme_color");
    eq(mf.background_color, "#0f1419", "manifest background_color");
    var icon192 = mf.icons.find(function (ic) { return ic.sizes === "192x192" && ic.src.indexOf("icon-192") >= 0; });
    var icon512 = mf.icons.find(function (ic) { return ic.sizes === "512x512" && ic.src.indexOf("icon-512") >= 0; });
    var maskable = mf.icons.find(function (ic) { return ic.purpose === "maskable"; });
    check(!!icon192, "manifest icon 192");
    check(!!icon512, "manifest icon 512");
    check(!!maskable, "manifest maskable icon");

    check(sw.indexOf('"parking-lotation-v1"') >= 0, "sw.js 캐시 이름 parking-lotation-v1");
    check(sw.indexOf("./js/core.js") >= 0, "sw.js core.js 프리캐시");
    check(sw.indexOf("./js/viewer3d.js") >= 0, "sw.js viewer3d.js 프리캐시");
    check(sw.indexOf("./app.js") >= 0 && sw.indexOf("./styles.css") >= 0 && sw.indexOf("./index.html") >= 0, "sw.js 앱 셸 프리캐시");
    check(sw.indexOf("./icons/icon-192.png") >= 0 && sw.indexOf("./icons/icon-512.png") >= 0, "sw.js 아이콘 프리캐시");

    // 외부 CDN 없음 (index.html 에 외부 script/link 없음)
    check(!/<script[^>]+src=["']https?:/i.test(html), "index.html 외부 스크립트 없음");
    check(!/<link[^>]+href=["']https?:/i.test(html), "index.html 외부 링크/폰트 없음");
    check(!/fonts\.googleapis|fonts\.gstatic|cdn\.|unpkg\.|jsdelivr/i.test(html + SRC["styles.css"] + app + SRC["js/core.js"] + SRC["js/viewer3d.js"] + sw), "앱 셸에 CDN/외부 폰트 참조 없음");
    check(!/url\(\s*["']?https?:/i.test(SRC["styles.css"]), "styles.css 외부 url() 없음");

    // 스크립트 로드 순서
    var iCore = html.indexOf('./js/core.js'), iViewer = html.indexOf('./js/viewer3d.js'), iApp = html.indexOf('./app.js');
    check(iCore > 0 && iViewer > iCore && iApp > iViewer, "스크립트 로드 순서 core → viewer3d → app");

    // app.js 가 참조하는 모든 DOM id 가 index.html 에 존재
    var ids = {}, m;
    var re = /\$\("([A-Za-z0-9_]+)"\)/g;
    while ((m = re.exec(app))) ids[m[1]] = true;
    var missing = Object.keys(ids).filter(function (id) { return html.indexOf('id="' + id + '"') === -1; });
    check(missing.length === 0, "app.js 참조 DOM id 모두 존재" + (missing.length ? " — 누락: " + missing.join(", ") : " (" + Object.keys(ids).length + "개)"));

    // 탭 버튼 ↔ pane id
    var tabs = [];
    var reTab = /class="tab-btn[^"]*"\s+data-tab="([a-z]+)"/g;
    while ((m = reTab.exec(html))) tabs.push(m[1]);
    check(tabs.length === 4, "탭 버튼 4개 (스캔/3D/내 차 찾기/주차)");
    tabs.forEach(function (t) {
      check(html.indexOf('id="pane-' + t + '"') >= 0, "탭 pane-" + t + " 존재");
    });

    // data-close 대상 모달 존재
    var closes = [], reClose = /data-close="([A-Za-z0-9_]+)"/g;
    while ((m = reClose.exec(html))) closes.push(m[1]);
    var uniqClose = [];
    closes.forEach(function (c) { if (uniqClose.indexOf(c) < 0) uniqClose.push(c); });
    check(uniqClose.length >= 2, "모달 닫기 대상 2개 이상");
    uniqClose.forEach(function (c) {
      check(html.indexOf('id="' + c + '"') >= 0, "data-close 대상 #" + c + " 존재");
    });

    // 핵심 문자열 존재 확인
    check(html.indexOf("🚗 마지막 주차 위치 저장") >= 0, "주차 저장 버튼 문구");
    check(html.indexOf('id="viewerCanvas"') >= 0, "3D 뷰어 canvas");
    check(html.indexOf("manifest.webmanifest") >= 0, "manifest 링크");
    check(html.indexOf('id="saveParkingBtnScan"') >= 0 && html.indexOf('id="saveParkingBtnBig"') >= 0, "주차 저장 버튼 2곳(스캔/주차 탭)");
    check(app.indexOf("getUserMedia") >= 0 && app.indexOf('facingMode: { ideal: "environment" }') >= 0, "후면 카메라 getUserMedia");
    check(app.indexOf("watchPosition") >= 0 && app.indexOf("clearWatch") >= 0, "GPS watchPosition/clearWatch");
    check(app.indexOf("DeviceOrientationEvent") >= 0 && app.indexOf("DeviceMotionEvent") >= 0, "나침반·가속도 센서 사용");
    check(app.indexOf("indexedDB") >= 0, "IndexedDB 사용");
    check(app.indexOf("navigator.serviceWorker.register") >= 0, "Service Worker 등록");
  }

  // ═════════════════════════ 12. 통합 시나리오 (실내 주차 → 내 차 찾기) ═════════════════════════
  async function testScenario() {
    group("통합 시나리오: B2 주차 → 이동 → 내 차 찾기");
    var local = CORE.createMemoryStorage();
    var db = CORE.createMemoryDB();
    var store = CORE.createStore({ local: local, db: db });

    // B2(level -2, y -6.4) 에서 8m 북쪽 이동 후 주차
    var pos = { x: 0, y: CORE.floorToY(-2), z: 0 };
    var heading = 0;
    var path = [];
    function step(dist, floorLevel, hdg) {
      var v = CORE.headingVector(hdg);
      pos = {
        x: CORE.round(pos.x + v.dx * dist, 3),
        y: CORE.floorToY(floorLevel),
        z: CORE.round(pos.z + v.dz * dist, 3)
      };
      path.push({ x: pos.x, y: pos.y, z: pos.z, floor: floorLevel, ts: Date.now(), source: "step" });
    }
    step(8, -2, 0); // 북쪽 8m
    eq(pos.z, -8, "B2 북쪽 8m");
    var photos = [
      { id: "ph_s1", timestamp: 100, pos: { x: pos.x, y: pos.y, z: pos.z }, heading: 90, floor: -2, floorLabel: "B2", dataUrl: "data:image/jpeg;base64,S1", lat: null, lng: null }
    ];
    var record = {
      id: "pk_sc", createdAt: new Date(1000).toISOString(), timestamp: 1000,
      pos: { x: pos.x, y: pos.y, z: pos.z }, floor: -2, floorLabel: "B2", heading: heading,
      lat: null, lng: null, accuracy: null, note: "B2 기둥 14번",
      path: path, photos: [{ id: "ph_s1", timestamp: 100, pos: photos[0].pos, heading: 90, floor: -2, note: "" }],
      photoCount: 1, distance: CORE.pathLength(path)
    };
    await store.saveParking(record);
    var saved = await store.loadLastFull();
    eq(saved.floorLabel, "B2", "저장된 주차 층 B2");
    approx(saved.pos.y, -6.4, 1e-9, "저장된 주차 y -6.4");

    // 주차 후 같은 층에서 남쪽으로 6m, 동쪽으로 2m 이동 (내 위치)
    var me = { x: 2, y: CORE.floorToY(-2), z: -2 };
    var dx = saved.pos.x - me.x;
    var dz = saved.pos.z - me.z;
    var horiz = Math.hypot(dx, dz);
    approx(horiz, Math.hypot(2, 6), 1e-6, "수평 남은 거리 √40");
    var bearing = CORE.bearingDeg(me, saved.pos);
    var relFacingNorth = CORE.relativeAngle(bearing, 0);
    // me(2,-2) → car(0,-8): dx=-2, dz=-6 → 북서쪽 (bearing ≈ -18.43° → 341.57°), relative ≈ -18.43
    approx(CORE.normalizeHeading(bearing), 341.565, 0.01, "차 방위 341.57°(북서)");
    approx(relFacingNorth, -18.435, 0.01, "북쪽을 볼 때 차는 왼쪽 18.4°");

    // 층 이동: 1F 로 올라감
    var floorDiff = saved.floor - 1; // -2 - 1 = -3
    eq(floorDiff, -3, "1F 에서 보면 차는 3개 층 아래");
    var dy = saved.pos.y - CORE.floorToY(1);
    approx(dy, -6.4, 1e-9, "높이차 -6.4m");
    approx(Math.sqrt(dx * dx + dy * dy + dz * dz), Math.sqrt(4 + 40.96 + 36), 1e-6, "3D 남은 거리");

    // 번들 내보내기: 사진 1장 + 경로 + 주차
    var b = CORE.buildPosesBundle({ photos: photos, path: path, parking: saved, origin: null, includeImages: true });
    eq(b.photoCount, 1, "통합 번들 사진 1장");
    eq(b.photos[0].pose.y, -6.4, "번들 사진 y = B2");
    eq(b.photos[0].pose.floorLabel, "B2", "번들 사진 층 라벨");
    eq(b.photos[0].imageDataUrl, photos[0].dataUrl, "번들 사진 이미지 포함");
    check(b.parking && b.parking.note === "B2 기둥 14번", "번들에 주차 메모 포함");

    // 복원 후에도 좌표·경로 유지
    var restored = await store.restoreParking("pk_sc");
    eq(restored.pos.z, -8, "복원 주차 z=-8");
    check(restored.path.length === 1, "복원 경로 1점");
  }

  // ═════════════════════════ 실행 ═════════════════════════
  async function main() {
    try {
      loadSources();
      testSyntax();
      testConstants();
      testGeo();
      testHeading();
      testPath();
      testStepDetector();
      testProjection();
      testFrustumAndPick();
      await testStore();
      testExport();
      testStatics();
      await testScenario();
    } catch (err) {
      group(currentGroup || "예외");
      check(false, "예외 발생: " + (err && err.stack ? err.stack : String(err)));
    }
    finish();
  }

  main();
})(typeof globalThis !== "undefined" ? globalThis : this);
