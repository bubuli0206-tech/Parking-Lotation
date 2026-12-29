/*!
 * tests/test_ui.js — Parking Lotation UI 스모크 테스트 (가짜 DOM + QuickJS/Node)
 *
 * 실제 브라우저 없이 index.html 의 모든 id 를 가진 가짜 DOM 을 만들고 app.js 를 실행해
 * 초기화 → 층 선택 → 이동 패드 → GPS → 나침반 → 걸음 → 카메라 촬영 → 자동 촬영
 * → 사진 모달 → 주차 저장/이력/복원/삭제 → 내 차 찾기 → 3D 뷰어 렌더 → 내보내기
 * → 경로 초기화 까지의 UI 흐름과 Canvas 렌더 코드가 예외 없이 동작하는지 검증한다.
 */
(function (global) {
  "use strict";

  var RESULT = { checks: 0, passed: 0, failed: 0, failures: [] };
  function check(cond, msg) {
    RESULT.checks++;
    if (cond) { RESULT.passed++; console.log("  ✓ " + msg); }
    else { RESULT.failed++; RESULT.failures.push(msg); console.log("  ✗ " + msg); }
  }
  function finish() {
    RESULT.ok = RESULT.failed === 0;
    console.log("\n[UI] 총 " + RESULT.checks + "개 · 통과 " + RESULT.passed + " · 실패 " + RESULT.failed);
    if (RESULT.failed) RESULT.failures.forEach(function (f) { console.log("  - " + f); });
    console.log(RESULT.ok ? "✅ UI 스모크 전체 통과" : "❌ UI 스모크 실패");
    global.__UI_TEST_RESULT__ = RESULT;
    if (typeof process !== "undefined" && process.exitCode !== undefined) process.exitCode = RESULT.ok ? 0 : 1;
  }

  var SRC = null;

  // ───────────── 시계 · 타이머 모크 ─────────────
  var clock = { now: 1767000000000, perf: 0 };
  var timeouts = [];
  var intervals = [];
  var timerSeq = 1;

  function installEnvironment() {
    // globalThis = window
    global.window = global;
    global.globalThis = global;

    Date.now = function () { return clock.now; };
    global.performance = { now: function () { return clock.perf; } };

    global.setTimeout = function (fn, ms) {
      var id = timerSeq++;
      timeouts.push({ id: id, fn: fn, at: clock.now + (ms || 0) });
      return id;
    };
    global.setInterval = function (fn, ms) {
      var id = timerSeq++;
      intervals.push({ id: id, fn: fn, ms: ms || 500, next: clock.now + (ms || 500) });
      return id;
    };
    global.clearTimeout = function (id) { timeouts = timeouts.filter(function (t) { return t.id !== id; }); };
    global.clearInterval = function (id) { intervals = intervals.filter(function (t) { return t.id !== id; }); };

    function runTimeouts() {
      var due = timeouts.filter(function (t) { return t.at <= clock.now; });
      timeouts = timeouts.filter(function (t) { return t.at > clock.now; });
      due.forEach(function (t) { t.fn(); });
    }
    function runIntervals() {
      intervals.forEach(function (t) {
        if (t.next <= clock.now) { t.next = clock.now + t.ms; t.fn(); }
      });
    }
    global.__advance = function (ms) {
      clock.now += ms; clock.perf += ms;
      runTimeouts(); runIntervals();
    };

    // rAF
    var rafQueue = [];
    var rafSeq = 1;
    global.requestAnimationFrame = function (cb) {
      var id = rafSeq++;
      rafQueue.push({ id: id, cb: cb });
      return id;
    };
    global.cancelAnimationFrame = function (id) { rafQueue = rafQueue.filter(function (r) { return r.id !== id; }); };
    global.__flushRaf = function () {
      var q = rafQueue; rafQueue = [];
      q.forEach(function (r) { r.cb(clock.now); });
      rafQueue = [];
    };

    // window/document 이벤트
    var winListeners = {};
    global.addEventListener = function (t, fn) { (winListeners[t] = winListeners[t] || []).push(fn); };
    global.removeEventListener = function () {};
    global.__fireWindow = function (type, ev) { (winListeners[type] || []).forEach(function (fn) { fn(ev); }); };

    var docListeners = {};
    global.document = {
      readyState: "complete",
      hidden: false,
      _listeners: docListeners,
      addEventListener: function (t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); }
    };

    // 위치 · 기록
    global.location = { hash: "", protocol: "https:", hostname: "localhost" };
    global.history = {
      replaceState: function (a, b, url) { if (url && url.charAt(0) === "#") global.location.hash = url; }
    };

    // 저장소
    var lsData = {};
    global.localStorage = {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(lsData, k) ? lsData[k] : null; },
      setItem: function (k, v) { lsData[k] = String(v); },
      removeItem: function (k) { delete lsData[k]; }
    };
    global.__localDump = function () { return lsData; };

    // 센서 생성자 존재(권한 API 없음)
    global.DeviceOrientationEvent = function () {};
    global.DeviceMotionEvent = function () {};

    // GPS 모크
    var geo = { success: null, error: null };
    global.navigator = {
      geolocation: {
        watchPosition: function (s, e) { geo.success = s; geo.error = e; return 1; },
        clearWatch: function () { geo.success = null; }
      },
      mediaDevices: {
        getUserMedia: function () {
          return Promise.resolve({ getTracks: function () { return [{ stop: function () {} }]; } });
        }
      }
    };
    global.__geoTrigger = function (lat, lng, accuracy, heading, speed) {
      if (!geo.success) throw new Error("GPS watch 없음");
      geo.success({
        coords: { latitude: lat, longitude: lng, accuracy: accuracy, heading: heading == null ? null : heading, speed: speed == null ? null : speed },
        timestamp: Date.now()
      });
    };
    global.__geoActive = function () { return !!geo.success; };

    // Blob / URL / 다운로드 모크
    global.Blob = function (parts, opts) { this.parts = parts || []; this.type = (opts && opts.type) || ""; };
    var blobSeq = 1;
    var blobStore = {};
    global.URL = {
      createObjectURL: function (blob) { var u = "blob:mock/" + (blobSeq++); blobStore[u] = blob; return u; },
      revokeObjectURL: function () {}
    };
    global.__downloads = [];
    global.__blobStore = blobStore;
    global.confirm = function () { return true; };

    // DOM 만들기
    var html = SRC["index.html"];
    buildDom(html);

    // navigator.serviceWorker 없음 → SW 등록 생략
  }

  // ───────────── 가짜 DOM ─────────────
  var allEls = [];
  var byId = {};

  function makeCanvasApi(el) {
    var grad = { addColorStop: function () {} };
    var ctx = {
      createRadialGradient: function () { return grad; },
      createLinearGradient: function () { return grad; },
      measureText: function (t) { return { width: String(t || "").length * 6 }; }
    };
    ["setTransform", "clearRect", "fillRect", "beginPath", "moveTo", "lineTo", "stroke", "fill",
      "arc", "ellipse", "arcTo", "closePath", "fillText", "save", "restore", "setLineDash", "rect",
      "strokeRect", "translate", "rotate", "scale", "drawImage"].forEach(function (f) { ctx[f] = function () {}; });
    el.getContext = function () { return ctx; };
    el.toDataURL = function () { return "data:image/jpeg;base64," + "QUFB".repeat(60); };
    el.width = 0; el.height = 0;
    el.clientWidth = 360; el.clientHeight = 420;
    el.getBoundingClientRect = function () { return { left: 0, top: 0, width: 360, height: 420, right: 360, bottom: 420 }; };
  }

  function matches(el, sel) {
    sel = sel.trim();
    if (sel.charAt(0) === "[") {
      var name0 = sel.slice(1, -1).split("=")[0];
      return Object.prototype.hasOwnProperty.call(el._attrs, name0);
    }
    if (sel.indexOf("[") > 0) {
      var i = sel.indexOf("[");
      var cls = sel.slice(0, i);
      var attr = sel.slice(i + 1, -1);
      var clsOk = cls.charAt(0) === "." ? el._classes.indexOf(cls.slice(1)) >= 0 : el.tagName === cls.toUpperCase();
      return clsOk && Object.prototype.hasOwnProperty.call(el._attrs, attr);
    }
    if (sel.charAt(0) === ".") return el._classes.indexOf(sel.slice(1)) >= 0;
    if (sel.charAt(0) === "#") return el.id === sel.slice(1);
    return el.tagName === sel.toUpperCase();
  }

  function parseAttrs(attrStr) {
    var attrs = {};
    var re = /([a-zA-Z0-9_:\-]+)(?:\s*=\s*["']([^"']*)["'])?/g, m;
    while ((m = re.exec(attrStr || ""))) attrs[m[1]] = m[2] !== undefined ? m[2] : "";
    return attrs;
  }

  function makeEl(tag, attrs, parent) {
    var el = {
      tagName: tag.toUpperCase(),
      id: attrs.id || null,
      _attrs: attrs,
      _classes: (attrs.class || "").split(/\s+/).filter(Boolean),
      _listeners: {},
      _html: "",
      textContent: "",
      value: attrs.value || "",
      hidden: Object.prototype.hasOwnProperty.call(attrs, "hidden"),
      style: {},
      dataset: attrs,
      parentNode: parent || null,
      clientWidth: 0,
      clientHeight: 0,
      offsetWidth: 0,
      scrollWidth: 0
    };
    el.getAttribute = function (name) {
      return Object.prototype.hasOwnProperty.call(el._attrs, name) ? String(el._attrs[name]) : null;
    };
    el.setAttribute = function (name, val) {
      el._attrs[name] = String(val);
      if (name === "class") el._classes = String(val).split(/\s+/).filter(Boolean);
    };
    el.addEventListener = function (type, fn) { (el._listeners[type] = el._listeners[type] || []).push(fn); };
    el.removeEventListener = function (type, fn) {
      if (!el._listeners[type]) return;
      el._listeners[type] = el._listeners[type].filter(function (f) { return f !== fn; });
    };
    el.dispatch = function (type, ev) {
      ev = ev || {};
      ev.target = ev.target || el;
      ev.preventDefault = ev.preventDefault || function () {};
      ev.stopPropagation = ev.stopPropagation || function () {};
      (el._listeners[type] || []).forEach(function (fn) { fn(ev); });
    };
    el.click = function () {
      if (el.tagName === "A") {
        global.__downloads.push({ download: el.download, href: el.href, blob: global.__blobStore[el.href] });
        return;
      }
      el.dispatch("click", {});
    };
    el.closest = function (sel) {
      var cur = el;
      while (cur) { if (matches(cur, sel)) return cur; cur = cur.parentNode; }
      return null;
    };
    el.querySelectorAll = function (sel) {
      var out = [];
      (function walk(node) {
        node.children.forEach(function (c) {
          if (matches(c, sel)) out.push(c);
          walk(c);
        });
      })(el);
      return out;
    };
    el.children = [];
    el.appendChild = function (c) { c.parentNode = el; el.children.push(c); return c; };
    el.remove = function () {
      if (el.parentNode) el.parentNode.children = el.parentNode.children.filter(function (c) { return c !== el; });
    };
    Object.defineProperty(el, "className", {
      get: function () { return el._classes.join(" "); },
      set: function (v) { el._classes = String(v || "").split(/\s+/).filter(Boolean); }
    });
    Object.defineProperty(el, "innerHTML", {
      get: function () { return el._html; },
      set: function (v) { el._html = String(v); }
    });
    Object.defineProperty(el, "src", {
      get: function () { return el._attrs.src || ""; },
      set: function (v) { el._attrs.src = String(v); }
    });
    Object.defineProperty(el, "href", {
      get: function () { return el._attrs.href || ""; },
      set: function (v) { el._attrs.href = String(v); }
    });
    Object.defineProperty(el, "download", {
      get: function () { return el._attrs.download || ""; },
      set: function (v) { el._attrs.download = String(v); }
    });
    el.classList = {
      add: function (c) { if (el._classes.indexOf(c) < 0) el._classes.push(c); },
      remove: function (c) { el._classes = el._classes.filter(function (x) { return x !== c; }); },
      contains: function (c) { return el._classes.indexOf(c) >= 0; },
      toggle: function (c, force) {
        var has = el._classes.indexOf(c) >= 0;
        var on = force === undefined ? !has : !!force;
        if (on && !has) el._classes.push(c);
        if (!on && has) el._classes = el._classes.filter(function (x) { return x !== c; });
        return on;
      }
    };
    if (el.tagName === "CANVAS") makeCanvasApi(el);
    if (el.tagName === "VIDEO") {
      el.videoWidth = 1280; el.videoHeight = 720;
      el.play = function () { return Promise.resolve(); };
      el.pause = function () {};
    }
    if (el.tagName === "SELECT") el.selectedOptions = [];
    allEls.push(el);
    if (el.id) byId[el.id] = el;
    return el;
  }

  function buildDom(html) {
    var re = /<([a-zA-Z0-9]+)((?:\s+[^<>]*?)?)\/?>/g, m;
    while ((m = re.exec(html))) {
      var tag = m[1];
      var attrs = parseAttrs(m[2] || "");
      var interesting = attrs.id || attrs.class || attrs["data-tab"] || attrs["data-close"] || attrs["data-floor-select"];
      if (!interesting) continue;
      makeEl(tag, attrs, null);
    }
    global.document.getElementById = function (id) { return byId[id] || null; };
    global.document.querySelectorAll = function (sel) {
      return allEls.filter(function (e) { return matches(e, sel); });
    };
    global.document.querySelector = function (sel) {
      var r = global.document.querySelectorAll(sel);
      return r.length ? r[0] : null;
    };
    global.document.createElement = function (tag) {
      var el = makeEl(tag, {}, null);
      // document.createElement 로 만든 요소는 id 가 없어도 allEls 에 들어가지만 문제없음
      return el;
    };
    global.document.body = makeEl("body", {}, null);
  }

  // ───────────── 헬퍼 ─────────────
  function el(id) { return global.document.getElementById(id); }
  function fire(id, type, ev) { el(id).dispatch(type, ev); }
  async function flush(n) { for (var i = 0; i < (n || 20); i++) await Promise.resolve(); }

  function parseCoords() {
    var t = el("camCoords").textContent || "";
    var m = /x\s+(-?[\d.]+)\s+·\s+z\s+(-?[\d.]+)\s+·\s+y\s+(-?[\d.]+)/.exec(t);
    if (!m) return null;
    return { x: parseFloat(m[1]), z: parseFloat(m[2]), y: parseFloat(m[3]) };
  }

  // ───────────── 테스트 본문 ─────────────
  async function main() {
    try {
      SRC = global.__SOURCES__;
      if (!SRC) throw new Error("__SOURCES__ 없음");
      installEnvironment();

      // 앱 스크립트 실행 (core → viewer3d → app)
      (0, eval)(SRC["js/core.js"]);
      (0, eval)(SRC["js/viewer3d.js"]);
      (0, eval)(SRC["app.js"]);
      await flush(40);

      console.log("\n■ 초기화");
      check(typeof global.ParkingCore === "object", "ParkingCore 로드");
      check(typeof global.Viewer3D === "function", "Viewer3D 로드");
      check((el("pillFloor").textContent || "").indexOf("1F") >= 0, "초기 층 표시 1F: " + el("pillFloor").textContent);
      check((el("pillPhotos").textContent || "").indexOf("0") >= 0, "초기 사진 0장");
            check(/data-level="-5"/.test(el("pane-scan").innerHTML + allFloorRowsHtml()), "층 버튼 HTML 생성(B5)");
      check((el("viewerEmpty").hidden) === true, "초기 3D 뷰어 빈 오버레이 숨김(탭 미진입)");
      check((el("findNoParking").hidden) === false && (el("findContent").hidden) === true, "초기 내 차 찾기 빈 상태");

      console.log("\n■ 층수 선택 · 실내 수동 이동");
      var floorRow = global.document.querySelectorAll(".floor-row")[0];
      check(!!floorRow, "층 선택 컨테이너 존재");
      floorRow.dispatch("click", { target: { closest: function () { return { getAttribute: function () { return "-2"; } }; } } });
      check((el("pillFloor").textContent || "").indexOf("B2") >= 0, "층 선택 → B2: " + el("pillFloor").textContent);
      var c0 = parseCoords();
      check(!!c0 && Math.abs(c0.y - (-6.4)) < 0.001, "B2 높이 y=-6.4: " + (c0 && c0.y));

      fire("padFwd", "pointerdown");
      fire("padFwd", "pointerup");
      var c1 = parseCoords();
      check(!!c1 && Math.abs(c1.z - (-0.8)) < 0.01 && Math.abs(c1.x) < 0.01, "전진 0.8m → z -0.8: " + JSON.stringify(c1));
      fire("padTurnR", "pointerdown");
      fire("padTurnR", "pointerup");
      check((el("padHeading").textContent || "").indexOf("15°") === 0, "오른쪽 15° 회전: " + el("padHeading").textContent);
      fire("padFwd", "pointerdown");
      fire("padFwd", "pointerup");
      var c2 = parseCoords();
      check(!!c2 && Math.abs(c2.x - 0.207) < 0.01, "15° 방향 전진 → x +0.207: " + (c2 && c2.x));
      fire("padRight", "pointerdown");
      fire("padRight", "pointerup");
      var c3 = parseCoords();
      check(!!c3 && Math.abs(c3.x - c2.x) > 0.7, "우측 이동 → x 증가: " + (c3 && c3.x));
      fire("padTurnL", "pointerdown"); fire("padTurnL", "pointerup"); fire("padTurnL", "pointerdown"); fire("padTurnL", "pointerup");
      check((el("padHeading").textContent || "").indexOf("345°") === 0, "왼쪽 30° → 345°: " + el("padHeading").textContent);

      console.log("\n■ GPS 추적");
      fire("gpsBtn", "click");
      check(global.__geoActive(), "GPS watchPosition 시작");
      check((el("pillGps").textContent || "").indexOf("연결 중") >= 0, "GPS 연결 중 표시");
      global.__geoTrigger(37.5, 127.0, 8, 90, 5);
      check((el("pillGps").textContent || "").indexOf("±8m") >= 0, "GPS 수신 ±8m: " + el("pillGps").textContent);
      check((el("pillHeading").textContent || "").indexOf("GPS 90°") >= 0, "GPS heading 90° 반영: " + el("pillHeading").textContent);
      global.__geoTrigger(37.5, 127.0001, 7, 90, 6); // 약 8.84m 동쪽
      var cg = parseCoords();
      check(!!cg && cg.x > 8 && cg.x < 10, "GPS 동쪽 이동 → x ≈ 8.8m: " + (cg && cg.x));
      global.__geoTrigger(37.5, 127.0002, 7, 90, 6);
      var cg2 = parseCoords();
      check(!!cg2 && cg2.x > 17, "GPS 추가 이동 경로 반영 x > 17: " + (cg2 && cg2.x));
      fire("gpsBtn", "click");
      check(!global.__geoActive(), "GPS 중지");
      check((el("pillGps").textContent || "").indexOf("꺼짐") >= 0, "GPS 꺼짐 표시");

      console.log("\n■ 나침반 · 걸음 추적");
      fire("sensorPermBtn", "click");
      global.__fireWindow("deviceorientationabsolute", { type: "deviceorientationabsolute", alpha: 300, absolute: true });
      check((el("pillHeading").textContent || "").indexOf("나침반 60°") >= 0, "나침반 heading 60°: " + el("pillHeading").textContent);
      fire("walkBtn", "click");
      check(el("walkBtn").classList.contains("on"), "걸음 추적 토글 ON");
      var before = parseCoords();
      var t = 0;
      for (var s = 0; s < 5; s++) {
        clock.perf += 500;
        global.__fireWindow("devicemotion", { accelerationIncludingGravity: { x: 0, y: 12.8, z: 0 } });
        clock.perf += 150;
        global.__fireWindow("devicemotion", { accelerationIncludingGravity: { x: 0, y: 9.0, z: 0 } });
      }
      var after = parseCoords();
      // 5걸음 × 0.72m = 3.6m, heading 60° → x +3.12, z -1.8
      check(!!after && Math.abs((after.x - before.x) - 3.12) < 0.25, "걸음 5회 → x +3.12m: " + (after && (after.x - before.x)));
      check(!!after && Math.abs((after.z - before.z) - (-1.8)) < 0.25, "걸음 5회 → z -1.8m: " + (after && (after.z - before.z)));
      fire("walkBtn", "click");
      check(!el("walkBtn").classList.contains("on"), "걸음 추적 OFF");

      console.log("\n■ 카메라 · 수동 촬영 · 자동 연속 촬영");
      fire("camToggleBtn", "click");
      await flush(25);
      check(el("camHud").hidden === false, "카메라 시작 → HUD 표시");
      check(el("cam").classList.contains("live"), "비디오 live 클래스");
      fire("shutterBtn", "click");
      await flush(30);
      check((el("pillPhotos").textContent || "").indexOf("1") >= 0, "수동 촬영 → 사진 1장: " + el("pillPhotos").textContent);
      check(/data-photo-index="0"/.test(el("thumbStrip").innerHTML), "썸네일 스트립에 첫 사진");
      check(/사진 1장/.test(el("exportInfo").textContent), "내보내기 정보 사진 1장: " + el("exportInfo").textContent);

      el("autoMode").value = "2s";
      fire("autoMode", "change");
      global.__advance(2100);
      await flush(40);
      check((el("pillPhotos").textContent || "").indexOf("2") >= 0, "2초 자동 촬영 → 사진 2장: " + el("pillPhotos").textContent);
      check(/자동 촬영/.test(el("autoStatus").textContent), "자동 촬영 상태 표시: " + el("autoStatus").textContent);
      el("autoMode").value = "off";
      fire("autoMode", "change");

      console.log("\n■ 사진 상세 모달 (뷰어 핀 탭과 동일 경로)");
      fire("thumbStrip", "click", { target: { closest: function (sel) { return sel === "[data-photo-index]" ? { getAttribute: function () { return "0"; } } : null; } } });
      check(el("photoModal").hidden === false, "사진 모달 열림");
      check((el("photoModalTitle").textContent || "").indexOf("촬영 #1 · B2") >= 0, "사진 모달 제목: " + el("photoModalTitle").textContent);
      check((el("pmImg").src || "").indexOf("data:image/jpeg") === 0, "사진 이미지 dataUrl 표시");
      check(/3D 위치/.test(el("pmMeta").innerHTML) && /바라보는 방향/.test(el("pmMeta").innerHTML), "사진 메타(위치·방향) 표시");
      el("pmNote").value = "기둥 14번 옆";
      fire("pmSaveNote", "click");
      await flush(25);
      check(el("photoModal").hidden === true, "메모 저장 후 모달 닫힘");

      console.log("\n■ 마지막 주차 위치 저장");
      fire("saveParkingBtnScan", "click");
      check(el("parkModal").hidden === false, "주차 저장 모달 열림");
      check(/촬영 사진/.test(el("parkPreview").innerHTML) && /2장/.test(el("parkPreview").innerHTML), "미리보기에 사진 2장");
      el("parkNote").value = "B2 기둥 14번 / 엘리베이터 옆";
      fire("confirmParkBtn", "click");
      await flush(40);
      check(el("parkModal").hidden === true, "저장 후 모달 닫힘");
      check(/마지막 주차 위치를 저장했습니다/.test(el("toast").textContent), "저장 토스트: " + el("toast").textContent);
      var saved = JSON.parse(global.__localDump()["pl.lastParking"] || "null");
      check(!!saved && /B2 기둥 14번/.test(saved.note), "localStorage 마지막 주차 메모 저장");
      check(!!saved && saved.path.length > 3, "localStorage 경로 저장 (" + (saved && saved.path.length) + "점)");
      check(!!saved && saved.photoCount === 2, "주차 기록 photoCount 2");
      check(!!saved && saved.lat === 37.5, "주차 기록 GPS lat 저장");
      var hist = JSON.parse(global.__localDump()["pl.history"] || "[]");
      check(hist.length === 1, "주차 이력 1건");

      console.log("\n■ 내 차 찾기");
      fireTab("find");
      check(el("findContent").hidden === false && el("findNoParking").hidden === true, "내 차 찾기 내용 표시");
      check(/^\d+\.\d$/.test(el("findDist").textContent), "남은 거리 숫자 표시: " + el("findDist").textContent);
      check(/같은 층 \(B2\)/.test(el("findFloorDiff").textContent), "같은 층 안내: " + el("findFloorDiff").textContent);
      check(/rotate\(-?[\d.]+deg\)/.test(el("findArrow").style.transform || ""), "화살표 회전각: " + el("findArrow").style.transform);
      check(/map\.kakao\.com/.test(el("mapLinks").innerHTML) && /map\.naver\.com/.test(el("mapLinks").innerHTML) && /google\.com\/maps/.test(el("mapLinks").innerHTML), "지도 앱 링크 3종");
      // 층을 1F 로 바꾸면 층수 차이 표시
      var findRow = global.document.querySelectorAll(".floor-row")[1];
      findRow.dispatch("click", { target: { closest: function () { return { getAttribute: function () { return "1"; } }; } } });
      global.__advance(600);
      check(/3개 층 아래/.test(el("findFloorDiff").textContent), "1F에서 보면 3개 층 아래: " + el("findFloorDiff").textContent);
      findRow.dispatch("click", { target: { closest: function () { return { getAttribute: function () { return "-2"; } }; } } });

      console.log("\n■ 주차 탭 · 이력 · 복원 · 삭제");
      fireTab("park");
      check(/B2 기둥 14번/.test(el("lastParkingBody").innerHTML), "주차 탭 마지막 주차 카드");
      check(/data-delete-park/.test(el("historyList").innerHTML), "이력 카드에 삭제 버튼");
      // 두 번째 주차 저장
      fire("saveParkingBtnBig", "click");
      el("parkNote").value = "B2 기둥 20번";
      fire("confirmParkBtn", "click");
      await flush(40);
      hist = JSON.parse(global.__localDump()["pl.history"] || "[]");
      check(hist.length === 2, "두 번째 주차 저장 → 이력 2건");
      check(/data-restore/.test(el("historyList").innerHTML), "이전 기록에 복원 버튼 표시");
      // 첫 번째 기록 복원
      var olderId = hist[1].id;
      fire("historyList", "click", { target: { closest: function (sel) { return sel === "[data-restore]" ? { getAttribute: function () { return olderId; } } : null; } } });
      await flush(40);
      var restored = JSON.parse(global.__localDump()["pl.lastParking"] || "null");
      check(!!restored && restored.id === olderId && /기둥 14번/.test(restored.note), "이전 기록 복원 → 마지막 주차 변경: " + (restored && restored.note));
      // 두 번째 기록 삭제
      var newerId = hist[0].id;
      fire("historyList", "click", { target: { closest: function (sel) { return sel === "[data-delete-park]" ? { getAttribute: function () { return newerId; } } : null; } } });
      await flush(40);
      hist = JSON.parse(global.__localDump()["pl.history"] || "[]");
      check(hist.length === 1, "기록 삭제 후 이력 1건");
      check(hist[0].id === olderId, "삭제 후 남은 기록은 복원한 기록");

      console.log("\n■ 3D 뷰어 (Canvas 렌더 · 탭 · 도구)");
      fireTab("viewer");
      global.__flushRaf();
      check(el("viewerEmpty").hidden === true, "데이터 있음 → 빈 오버레이 숨김");
      check(/경로 \d+점/.test(el("viewerInfo").textContent) && /사진 2장/.test(el("viewerInfo").textContent) && /주차 B2/.test(el("viewerInfo").textContent), "뷰어 정보: " + el("viewerInfo").textContent);
      // 카메라 도구: 탑뷰/입체뷰/맞춤/줌
      fire("viewTop", "click"); global.__flushRaf();
      fire("viewIso", "click"); global.__flushRaf();
      fire("viewFit", "click"); global.__flushRaf();
      fire("zoomIn", "click"); fire("zoomOut", "click"); global.__flushRaf();
      check(true, "탑뷰·입체뷰·맞춤·줌 렌더 예외 없음");
      // 뷰어 전환 시 카메라 정지
      check(el("camHud").hidden === true, "다른 탭 전환 시 카메라 자동 정지");

      console.log("\n■ 내보내기 (poses.json · 사진+poses 번들)");
      fireTab("find");
      global.__downloads.length = 0;
      fire("exportPosesBtn", "click");
      check(global.__downloads.length === 1, "poses.json 다운로드 1건");
      if (global.__downloads.length) {
        var d0 = global.__downloads[0];
        check(/^poses_\d{8}_\d{6}\.json$/.test(d0.download), "파일명 poses_YYYYMMDD_HHmmss.json: " + d0.download);
        var text0 = d0.blob.parts.join("");
        var obj0 = null; try { obj0 = JSON.parse(text0); } catch (e) {}
        check(!!obj0 && obj0.app === "Parking Lotation", "poses.json app 이름 Parking Lotation");
        check(!!obj0 && obj0.photoCount === 2, "poses.json photos 2");
        check(!!obj0 && !("imageDataUrl" in obj0.photos[0]), "poses.json 에 이미지 데이터 없음");
        check(!!obj0 && obj0.parking && /기둥 14번/.test(obj0.parking.note), "poses.json 에 마지막 주차 포함");
      }
      fire("exportBundleBtn", "click");
      check(global.__downloads.length === 2, "번들 다운로드 1건 추가");
      if (global.__downloads.length === 2) {
        var d1 = global.__downloads[1];
        check(/^parking_lotation_bundle_\d{8}_\d{6}\.json$/.test(d1.download), "번들 파일명: " + d1.download);
        var obj1 = null; try { obj1 = JSON.parse(d1.blob.parts.join("")); } catch (e) {}
        check(!!obj1 && typeof obj1.photos[0].imageDataUrl === "string" && obj1.photos[0].imageDataUrl.indexOf("data:image/jpeg") === 0, "번들에 사진 dataUrl 포함");
      }

      console.log("\n■ 경로 초기화 · 세션 저장");
      fireTab("park");
      fire("resetPathBtn", "click");
      global.__advance(800);
      check(el("sessionMeta").innerHTML.indexOf("0점 · 0.0 m") >= 0, "경로 초기화 후 0점");
      check((el("pillPhotos").textContent || "").indexOf("2") >= 0, "경로 초기화 후 사진은 유지 2장");
      var sess = JSON.parse(global.__localDump()["pl.session"] || "null");
      check(!!sess && sess.floor === -2 && Array.isArray(sess.path) && sess.path.length === 0, "세션 localStorage 저장(층 -2, 경로 0)");
      // 마지막 주차 기록은 유지
      var stillLast = JSON.parse(global.__localDump()["pl.lastParking"] || "null");
      check(!!stillLast && /기둥 14번/.test(stillLast.note), "경로 초기화 후에도 주차 기록 유지");

    } catch (err) {
      check(false, "예외: " + (err && err.stack ? err.stack : String(err)));
    }
    finish();
  }

  function allFloorRowsHtml() {
    var rows = global.document.querySelectorAll(".floor-row");
    return rows.map(function (r) { return r.innerHTML; }).join("");
  }
  function fireTab(tab) {
    var btns = global.document.querySelectorAll(".tab-btn");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].getAttribute("data-tab") === tab) { btns[i].dispatch("click", {}); return; }
    }
    throw new Error("탭 버튼 없음: " + tab);
  }

  main();
})(typeof globalThis !== "undefined" ? globalThis : this);
