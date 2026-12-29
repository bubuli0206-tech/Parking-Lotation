/*!
 * app.js — Parking Lotation UI / 카메라·GPS·센서 추적·3D 뷰어·주차 저장·내 차 찾기
 *
 *  의존: js/core.js (window.ParkingCore), js/viewer3d.js (window.Viewer3D)
 */
(function () {
  "use strict";

  var Core = window.ParkingCore;
  if (!Core) { console.error("ParkingCore 를 찾을 수 없습니다."); return; }
  if (typeof document === "undefined") return; // 구문 검사 환경 보호

  // ───────────────────────────── 유틸 ─────────────────────────────
  function $(id) { return document.getElementById(id); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function timeStr(ts) { var d = new Date(ts); return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds()); }
  function dateTimeStr(ts) { var d = new Date(ts); return (d.getMonth() + 1) + "/" + d.getDate() + " " + timeStr(ts); }
  function num(v, d) { return Core.isNum(v) ? v : d; }
  function setText(el, text) { if (el && el.textContent !== text) el.textContent = text; }
  function setHTML(el, html) { if (!el) return; if (el._plHTML === html) return; el._plHTML = html; el.innerHTML = html; }

  function isFloorLevel(l) {
    for (var i = 0; i < Core.FLOORS.length; i++) if (Core.FLOORS[i].level === l) return true;
    return false;
  }

  // ───────────────────────────── IndexedDB 래퍼 ─────────────────────────────
  function openAppDB() {
    return new Promise(function (resolve, reject) {
      if (!("indexedDB" in window)) return reject(new Error("IndexedDB 사용 불가"));
      var req;
      try { req = window.indexedDB.open("parking-lotation", 1); } catch (e) { return reject(e); }
      req.onupgradeneeded = function (ev) {
        var db = ev.target.result;
        if (!db.objectStoreNames.contains("photos")) db.createObjectStore("photos", { keyPath: "id" });
        if (!db.objectStoreNames.contains("parkings")) db.createObjectStore("parkings", { keyPath: "id" });
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv", { keyPath: "k" });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("IndexedDB 열기 실패")); };
      req.onblocked = function () { reject(new Error("IndexedDB 차단됨")); };
    });
  }
  function wrapIDB(db) {
    function store(name, mode) { return db.transaction(name, mode).objectStore(name); }
    function reqP(request) {
      return new Promise(function (res, rej) {
        request.onsuccess = function () { res(request.result); };
        request.onerror = function () { rej(request.error); };
      });
    }
    return {
      putPhoto: function (p) { return reqP(store("photos", "readwrite").put(p)); },
      getPhoto: function (id) { return reqP(store("photos", "readonly").get(id)); },
      deletePhoto: function (id) { return reqP(store("photos", "readwrite").delete(id)); },
      getAllPhotos: function () { return reqP(store("photos", "readonly").getAll()); },
      putParking: function (r) { return reqP(store("parkings", "readwrite").put(r)); },
      getParking: function (id) { return reqP(store("parkings", "readonly").get(id)); },
      deleteParking: function (id) { return reqP(store("parkings", "readwrite").delete(id)); },
      getAllParkings: function () { return reqP(store("parkings", "readonly").getAll()); },
      putKV: function (k, v) { return reqP(store("kv", "readwrite").put({ k: k, v: v })); },
      getKV: function (k) { return reqP(store("kv", "readonly").get(k)).then(function (r) { return r ? r.v : null; }); }
    };
  }
  function makeLocal() {
    try {
      var t = "__pl_test__";
      window.localStorage.setItem(t, "1");
      window.localStorage.removeItem(t);
      return window.localStorage;
    } catch (e) { return Core.createMemoryStorage(); }
  }

  // ───────────────────────────── 상태 ─────────────────────────────
  var store = Core.createStore({ local: makeLocal(), db: Core.createMemoryDB() });
  var state = {
    tab: "scan",
    floor: 1,
    pos: { x: 0, y: 0, z: 0 },
    heading: 0,
    headingSource: "manual", // gps | compass | manual
    lat: null, lng: null, accuracy: null,
    lastGpsTs: 0,
    origin: null,
    path: [],
    photos: [],
    lastParking: null,
    history: [],
    gpsOn: false,
    walkOn: false,
    sensorsAttached: false,
    compassSeen: false,
    motionSeen: false,
    camOn: false,
    autoMode: "off",
    autoBusy: false,
    lastAutoTs: 0,
    lastAutoPos: null,
    selectedPhotoId: null,
    viewerDirty: true,
    dutySession: false
  };
  var gpsWatchId = null;
  var camStream = null;
  var stepDetector = new Core.StepDetector();
  var viewer = null;
  var viewerFitted = false;
  var currentPhotoIndex = -1;
  var installPromptEvent = null;
  var tickTimer = null;
  var sessionSaveTimer = null;
  var toastTimer = null;
  var captureCanvas = null;

  // ───────────────────────────── 초기화 ─────────────────────────────
  async function init() {
    try {
      var db = await openAppDB();
      store = Core.createStore({ local: makeLocal(), db: wrapIDB(db) });
    } catch (e) {
      console.warn("IndexedDB 대신 메모리 DB 사용:", e);
      store = Core.createStore({ local: makeLocal(), db: Core.createMemoryDB() });
    }

    // 세션 복원
    var s = store.loadSession();
    if (s && typeof s === "object") {
      state.origin = s.origin && Core.isNum(s.origin.lat) && Core.isNum(s.origin.lng) ? { lat: s.origin.lat, lng: s.origin.lng } : null;
      var lv = Core.isNum(s.floor) ? s.floor : Core.parseFloor(s.floorLabel);
      state.floor = isFloorLevel(lv) ? lv : 1;
      state.pos = {
        x: num(s.pos && s.pos.x, 0),
        y: Core.floorToY(state.floor),
        z: num(s.pos && s.pos.z, 0)
      };
      state.heading = Core.normalizeHeading(num(s.heading, 0));
      state.path = Array.isArray(s.path) ? s.path : [];
      state.lat = Core.isNum(s.lat) ? s.lat : null;
      state.lng = Core.isNum(s.lng) ? s.lng : null;
      state.accuracy = Core.isNum(s.accuracy) ? s.accuracy : null;
    } else {
      state.pos = { x: 0, y: Core.floorToY(state.floor), z: 0 };
    }

    try { state.photos = await store.listPhotos(); } catch (e) { state.photos = []; }
    try {
      state.lastParking = await store.loadLastFull();
      state.history = store.loadHistoryLocal();
    } catch (e) {
      state.lastParking = store.loadLastLocal();
      state.history = store.loadHistoryLocal();
    }

    buildFloorButtons();
    setupViewer();
    bindEvents();
    renderThumbs();
    updateFloorButtons();
    refreshAll();

    var hash = (location.hash || "").replace("#", "");
    if (["scan", "viewer", "find", "park"].indexOf(hash) >= 0) switchTab(hash);

    registerServiceWorker();
    tickTimer = setInterval(tick, 500);
  }

  function setupViewer() {
    if (typeof window.Viewer3D !== "function") { console.warn("Viewer3D 없음"); return; }
    viewer = new window.Viewer3D($("viewerCanvas"), {
      onPhotoPick: function (photo, index) { openPhotoModal(index); },
      onParkingPick: function () { switchTab("park"); }
    });
    viewer.setScene({ path: state.path, photos: state.photos, parking: state.lastParking, floorLevel: state.floor });
  }

  // ───────────────────────────── 탭 / 모달 / 토스트 ─────────────────────────────
  function switchTab(tab) {
    state.tab = tab;
    $all(".pane").forEach(function (p) { p.classList.toggle("on", p.id === "pane-" + tab); });
    $all(".tab-btn").forEach(function (b) {
      var on = b.getAttribute("data-tab") === tab;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    try { if (location.hash !== "#" + tab) history.replaceState(null, "", "#" + tab); } catch (e) { /* file:// 등 */ }

    if (tab === "viewer") {
      syncViewerScene();
      if (viewer && state.photos.length + state.path.length + (state.lastParking ? 1 : 0) > 0 && !viewerFitted) {
        viewer.fit("iso"); viewerFitted = true;
      }
      if (viewer) viewer.start();
    } else if (viewer) {
      viewer.stop();
    }

    if (tab !== "scan") stopCamera();
    if (tab === "find") updateFind();
    if (tab === "park") renderParkTab();
  }

  function showModal(id) {
    var el = $(id);
    if (!el) return;
    el.hidden = false;
    document.body.style.overflow = "hidden";
  }
  function closeModal(id) {
    var el = $(id);
    if (!el) return;
    el.hidden = true;
    var anyOpen = $all(".modal").some(function (m) { return !m.hidden; });
    if (!anyOpen) document.body.style.overflow = "";
  }
  function toast(msg) {
    var el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2600);
  }

  // ───────────────────────────── 층수 버튼 ─────────────────────────────
  function buildFloorButtons() {
    $all(".floor-row[data-floor-select]").forEach(function (row) {
      row.innerHTML = Core.FLOORS.map(function (f) {
        return '<button type="button" class="floor-btn" data-level="' + f.level + '">' + f.label + "</button>";
      }).join("");
      row.addEventListener("click", function (e) {
        var b = e.target && e.target.closest ? e.target.closest(".floor-btn") : null;
        if (!b) return;
        setFloor(parseInt(b.getAttribute("data-level"), 10));
      });
    });
  }
  function updateFloorButtons() {
    $all(".floor-btn").forEach(function (b) {
      b.classList.toggle("on", parseInt(b.getAttribute("data-level"), 10) === state.floor);
    });
  }
  function setFloor(level) {
    if (!isFloorLevel(level) || level === state.floor) { updateFloorButtons(); return; }
    state.floor = level;
    state.pos.y = Core.floorToY(level);
    addPathPoint("floor", true);
    updateFloorButtons();
    updateHud();
    updateFind();
    state.viewerDirty = true;
    toast("층수: " + Core.floorLabel(level) + " (y " + state.pos.y.toFixed(1) + "m)");
  }

  // ───────────────────────────── 경로 기록 ─────────────────────────────
  function addPathPoint(source, force) {
    var p = {
      x: Core.round(state.pos.x, 3), y: Core.round(state.pos.y, 3), z: Core.round(state.pos.z, 3),
      lat: state.lat, lng: state.lng, accuracy: state.accuracy,
      floor: state.floor, ts: Date.now(), source: source || "manual"
    };
    var last = state.path[state.path.length - 1];
    if (!force && last && Core.distance3D(last, p) < 0.05 && last.floor === p.floor) return false;
    state.path.push(p);
    if (state.path.length > Core.MAX_PATH_POINTS) state.path.splice(0, state.path.length - Core.MAX_PATH_POINTS);
    state.dirtySession = true;
    state.viewerDirty = true;
    scheduleSessionSave();
    return true;
  }
  function markDirty() { state.dirtySession = true; scheduleSessionSave(); }

  function scheduleSessionSave() {
    if (sessionSaveTimer) return;
    sessionSaveTimer = setTimeout(function () { sessionSaveTimer = null; saveSession(); }, 700);
  }
  function saveSession() {
    store.saveSession({
      v: 1,
      origin: state.origin,
      floor: state.floor,
      floorLabel: Core.floorLabel(state.floor),
      pos: { x: Core.round(state.pos.x, 3), y: Core.round(state.pos.y, 3), z: Core.round(state.pos.z, 3) },
      heading: Core.round(state.heading, 1),
      lat: state.lat, lng: state.lng, accuracy: state.accuracy,
      path: Core.downsamplePath(state.path, 1200)
    });
    state.dirtySession = false;
  }

  function moveRelative(distance, lateralDeg) {
    var h = Core.normalizeHeading(state.heading + (lateralDeg || 0));
    var v = Core.headingVector(h);
    state.pos.x = Core.round(state.pos.x + v.dx * distance, 3);
    state.pos.z = Core.round(state.pos.z + v.dz * distance, 3);
    state.pos.y = Core.floorToY(state.floor);
    addPathPoint("manual", false);
    updateHud();
    updateFind();
  }
  function moveByHeading(dist, source) {
    var v = Core.headingVector(state.heading);
    state.pos.x = Core.round(state.pos.x + v.dx * dist, 3);
    state.pos.z = Core.round(state.pos.z + v.dz * dist, 3);
    state.pos.y = Core.floorToY(state.floor);
    addPathPoint(source || "step", false);
    updateHud();
    updateFind();
  }
  function turnBy(delta) {
    state.heading = Core.normalizeHeading(state.heading + delta);
    state.headingSource = "manual";
    updateHud();
    updateFind();
    markDirty();
  }

  // ───────────────────────────── GPS 추적 ─────────────────────────────
  function startGps() {
    if (!navigator.geolocation) { toast("이 브라우저는 GPS를 지원하지 않습니다"); return; }
    if (state.gpsOn) return;
    state.gpsOn = true;
    updateHud();
    updateTrackingUI();
    try {
      gpsWatchId = navigator.geolocation.watchPosition(onGeoSuccess, onGeoError, {
        enableHighAccuracy: true, maximumAge: 1000, timeout: 15000
      });
      toast("📡 GPS 추적 시작 — 최초 수신 위치가 원점이 됩니다");
    } catch (e) {
      state.gpsOn = false;
      updateHud();
      updateTrackingUI();
      toast("GPS 추적을 시작하지 못했습니다");
    }
  }
  function stopGps(showToast) {
    var wasOn = state.gpsOn;
    state.gpsOn = false;
    if (gpsWatchId != null && navigator.geolocation) {
      try { navigator.geolocation.clearWatch(gpsWatchId); } catch (e) {}
    }
    gpsWatchId = null;
    updateHud();
    updateTrackingUI();
    if (wasOn && showToast !== false) toast("GPS 추적을 멈췄습니다");
  }
  function toggleGps() { if (state.gpsOn) stopGps(); else startGps(); }

  function onGeoSuccess(geo) {
    var c = geo.coords;
    if (!c || !Core.isNum(c.latitude) || !Core.isNum(c.longitude)) return;
    var ts = geo.timestamp || Date.now();
    state.lat = c.latitude;
    state.lng = c.longitude;
    state.accuracy = Core.round(c.accuracy || 0, 1);
    state.lastGpsTs = ts;

    if (!state.origin) {
      state.origin = { lat: c.latitude, lng: c.longitude };
      state.pos.x = 0;
      state.pos.z = 0;
      state.pos.y = Core.floorToY(state.floor);
      if (Core.isNum(c.heading) && c.heading >= 0) {
        state.heading = Core.normalizeHeading(c.heading);
        state.headingSource = "gps";
      }
      addPathPoint("gps", true);
      state.viewerDirty = true;
    } else {
      var loc = Core.geoToLocal(c.latitude, c.longitude, state.origin);
      var moved = Core.distance2D(state.pos, { x: loc.x, z: loc.z });
      state.pos.x = loc.x;
      state.pos.z = loc.z;
      state.pos.y = Core.floorToY(state.floor);
      if (Core.isNum(c.heading) && c.heading >= 0 && (moved > 0.4 || (Core.isNum(c.speed) && c.speed > 0.6))) {
        state.heading = Core.normalizeHeading(c.heading);
        state.headingSource = "gps";
      }
      var good = state.accuracy == null || state.accuracy <= 60;
      if (moved >= 0.6 && good) addPathPoint("gps", false);
      else { state.dirtySession = true; scheduleSessionSave(); }
    }
    updateHud();
    updateFind();
    updateTrackingUI();
  }
  function onGeoError(err) {
    var msg = "GPS 오류가 발생했습니다";
    if (err && err.code === 1) msg = "위치 권한이 거부되었습니다. 크롬 주소창 자물쇠 → 권한에서 위치를 허용하세요.";
    else if (err && err.code === 2) msg = "GPS 위치를 확인할 수 없습니다 (실외로 나가 보세요).";
    else if (err && err.code === 3) msg = "GPS 응답 시간 초과 — 다시 시도합니다.";
    var st = $("trackStatus");
    if (st) st.textContent = msg;
    if (err && err.code === 1) {
      stopGps(false);
      toast(msg);
    }
  }

  // ───────────────────────────── 실내 센서 ─────────────────────────────
  function hasPermissionApi(Ctor) {
    return typeof Ctor !== "undefined" && Ctor && typeof Ctor.requestPermission === "function";
  }
  function requestSensorPermission() {
    var tasks = [];
    if (hasPermissionApi(window.DeviceOrientationEvent)) {
      tasks.push(window.DeviceOrientationEvent.requestPermission()
        .then(function (r) { return "orientation:" + r; })
        .catch(function () { return "orientation:error"; }));
    }
    if (hasPermissionApi(window.DeviceMotionEvent)) {
      tasks.push(window.DeviceMotionEvent.requestPermission()
        .then(function (r) { return "motion:" + r; })
        .catch(function () { return "motion:error"; }));
    }
    if (!tasks.length) {
      attachSensors();
      toast("센서를 연결합니다 — 나침반·가속도계 신호를 기다립니다");
      return;
    }
    Promise.all(tasks).then(function (res) {
      attachSensors();
      var denied = res.some(function (r) { return r.indexOf("denied") >= 0; });
      toast(denied ? "센서 권한이 일부 거부되었습니다" : "센서 권한 허용 — 나침반·가속도계를 사용합니다");
    });
  }
  function attachSensors() {
    if (state.sensorsAttached) return;
    state.sensorsAttached = true;
    if ("DeviceOrientationEvent" in window) {
      window.addEventListener("deviceorientationabsolute", onOrientation, true);
      window.addEventListener("deviceorientation", onOrientation, true);
    }
    if ("DeviceMotionEvent" in window) {
      window.addEventListener("devicemotion", onMotion, true);
    }
    setTimeout(function () {
      if (!state.compassSeen && !state.motionSeen) {
        toast("센서 신호가 없습니다. HTTPS 접속과 센서 권한을 확인하세요.");
      }
      updateTrackingUI();
    }, 1800);
  }
  function onOrientation(e) {
    var h = null;
    var isAbsolute = e.type === "deviceorientationabsolute" || e.absolute === true;
    if (Core.isNum(e.webkitCompassHeading) && e.webkitCompassHeading >= 0) h = e.webkitCompassHeading;
    else if (Core.isNum(e.alpha) && isAbsolute) h = 360 - e.alpha;
    if (h == null) return;
    state.compassSeen = true;
    var gpsFresh = state.gpsOn && state.headingSource === "gps" && (Date.now() - state.lastGpsTs < 3000);
    if (!gpsFresh) {
      state.heading = Core.normalizeHeading(h);
      state.headingSource = "compass";
    }
    updateHud();
    updateFind();
  }
  function onMotion(e) {
    var acc = e.accelerationIncludingGravity || e.acceleration;
    if (!acc || acc.x == null) return;
    state.motionSeen = true;
    if (!state.walkOn) return;
    var t = (window.performance && performance.now) ? performance.now() : Date.now();
    if (stepDetector.push(acc.x || 0, acc.y || 0, acc.z || 0, t)) {
      moveByHeading(stepDetector.stepLength, "step");
    }
  }
  function toggleWalk() {
    state.walkOn = !state.walkOn;
    if (state.walkOn) {
      attachSensors();
      stepDetector.reset();
      toast("걸음 추적 시작 — 현재 방향으로 걸음을 세어 3D 경로를 기록합니다");
    } else {
      toast("걸음 추적을 멈췄습니다");
    }
    updateTrackingUI();
  }

  // ───────────────────────────── 카메라 / 촬영 ─────────────────────────────
  function setCamPlaceholder(text) {
    var ph = $("camPlaceholder");
    if (!ph) return;
    ph.hidden = false;
    $("camPlaceholderText").innerHTML = esc(text).replace(/\n/g, "<br>");
    $("camToggleBtn").textContent = "📷 카메라 켜기";
    $("camToggleBtn").hidden = false;
    $("camHud").hidden = true;
    $("camStopBtn").hidden = true;
    $("cam").classList.remove("live");
  }
  async function startCamera() {
    if (state.camOn) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCamPlaceholder("이 브라우저/환경에서는 카메라를 쓸 수 없습니다.\nHTTPS 또는 localhost 주소로 열어 주세요.");
      return;
    }
    $("camPlaceholderText").innerHTML = "카메라 권한을 확인하는 중…";
    $("camToggleBtn").hidden = true;
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });
      var video = $("cam");
      video.srcObject = camStream;
      try { await video.play(); } catch (e) { /* autoplay muted */ }
      state.camOn = true;
      video.classList.add("live");
      $("camPlaceholder").hidden = true;
      $("camHud").hidden = false;
      $("camStopBtn").hidden = false;
      updateHud();
    } catch (err) {
      state.camOn = false;
      var msg = "카메라를 시작하지 못했습니다.";
      if (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) msg = "카메라 권한이 거부되었습니다.\n크롬 주소창 자물쇠 → 권한에서 카메라를 허용하세요.";
      else if (err && err.name === "NotFoundError") msg = "이 기기에서 카메라를 찾지 못했습니다.";
      else if (err && err.name === "NotReadableError") msg = "다른 앱이 카메라를 사용 중입니다.";
      setCamPlaceholder(msg);
      toast(msg.split("\n")[0]);
    }
  }
  function stopCamera() {
    if (!state.camOn && !camStream) return;
    try { if (camStream) camStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    camStream = null;
    state.camOn = false;
    var v = $("cam");
    try { v.pause(); } catch (e) {}
    try { v.srcObject = null; } catch (e) {}
    setCamPlaceholder("후면 카메라로 현장을 비추며 촬영하세요.\n아래 버튼으로 카메라를 켭니다.");
    setText($("autoStatus"), "대기");
  }
  function toggleCamera() { if (state.camOn) stopCamera(); else startCamera(); }

  function getCaptureCanvas() {
    if (!captureCanvas) captureCanvas = document.createElement("canvas");
    return captureCanvas;
  }
  function raiseFlash() {
    var el = $("shutterFlash");
    if (!el) return;
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
  }

  async function capturePhoto(isAuto) {
    if (!state.camOn) { if (isAuto !== true) toast("카메라를 먼저 켜 주세요"); return null; }
    var video = $("cam");
    var vw = video.videoWidth || 0, vh = video.videoHeight || 0;
    if (!vw || !vh) { if (isAuto !== true) toast("카메라 영상이 아직 준비되지 않았습니다"); return null; }

    var maxW = 960;
    var scale = Math.min(1, maxW / vw);
    var w = Math.max(1, Math.round(vw * scale));
    var h = Math.max(1, Math.round(vh * scale));
    var cv = getCaptureCanvas();
    cv.width = w; cv.height = h;
    var ctx = cv.getContext("2d");
    ctx.drawImage(video, 0, 0, w, h);
    var dataUrl;
    try { dataUrl = cv.toDataURL("image/jpeg", 0.72); }
    catch (e) { toast("사진을 만들지 못했습니다"); return null; }

    var ts = Date.now();
    var photo = {
      id: "ph_" + ts + "_" + Math.random().toString(36).slice(2, 7),
      timestamp: ts,
      dataUrl: dataUrl,
      width: w, height: h,
      pos: { x: Core.round(state.pos.x, 3), y: Core.round(state.pos.y, 3), z: Core.round(state.pos.z, 3) },
      heading: Core.round(state.heading, 1),
      lat: state.lat, lng: state.lng, accuracy: state.accuracy,
      floor: state.floor, floorLabel: Core.floorLabel(state.floor),
      note: "",
      source: isAuto === true ? "auto" : "manual"
    };
    state.photos.push(photo);
    raiseFlash();
    try { await store.addPhoto(photo); }
    catch (e) { console.warn("사진 저장 실패:", e); toast("사진을 저장하지 못했습니다 (저장 공간 부족?)"); }

    state.lastAutoTs = ts;
    state.lastAutoPos = { x: state.pos.x, z: state.pos.z };
    state.viewerDirty = true;
    renderThumbs();
    updateHud();
    updateExportInfo();
    if (isAuto !== true) {
      toast("📸 촬영 #" + state.photos.length + " · " + Core.floorLabel(state.floor) + " · " + Core.headingText(state.heading));
    }
    return photo;
  }

  function renderThumbs() {
    var strip = $("thumbStrip");
    if (!strip) return;
    if (!state.photos.length) {
      setHTML(strip, '<div class="thumb-empty">촬영한 사진이 여기에 쌓입니다.</div>');
      return;
    }
    var start = Math.max(0, state.photos.length - 12);
    var html = "";
    for (var i = start; i < state.photos.length; i++) {
      var p = state.photos[i];
      html += '<button type="button" class="thumb" data-photo-index="' + i + '" aria-label="촬영 #' + (i + 1) + '">' +
        (p.dataUrl ? '<img src="' + p.dataUrl + '" alt="">' : "") +
        "<span>" + (i + 1) + "</span></button>";
    }
    setHTML(strip, html);
  }

  function autoCaptureCheck() {
    var mode = state.autoMode;
    var st = $("autoStatus");
    if (!st) return;
    if (mode === "off") { setText(st, "꺼짐"); return; }
    if (!state.camOn) { setText(st, "카메라를 켜면 자동 촬영 시작"); return; }
    if (state.autoBusy) return;
    var now = Date.now();
    var elapsed = now - (state.lastAutoTs || 0);
    var moved = state.lastAutoPos ? Core.distance2D(state.pos, state.lastAutoPos) : 999;
    var byTime = (mode === "2s" || mode === "both") && elapsed >= 2000;
    var byDist = (mode === "1.5m" || mode === "both") && moved >= 1.5;
    if ((byTime || byDist) && elapsed >= 900) {
      state.autoBusy = true;
      capturePhoto(true).then(function (photo) {
        state.autoBusy = false;
        if (photo) setText(st, "자동 촬영 " + timeStr(photo.timestamp) + " · 총 " + state.photos.length + "장");
      });
    } else if (!state.lastAutoTs) {
      setText(st, mode === "1.5m" ? "1.5m 이동 시 촬영 대기" : "자동 촬영 대기 중");
    } else {
      setText(st, "다음 자동 촬영 대기 · 최근 " + timeStr(state.lastAutoTs));
    }
  }

  // ───────────────────────────── 사진 상세 모달 ─────────────────────────────
  function openPhotoModal(index) {
    var p = state.photos[index];
    if (!p) return;
    currentPhotoIndex = index;
    state.selectedPhotoId = p.id;
    if (viewer) viewer.setSelectedPhoto(p.id);
    $("photoModalTitle").textContent = "촬영 #" + (index + 1) + " · " + Core.floorLabel(p.floor);
    $("pmImg").src = p.dataUrl || "";
    $("pmNote").value = p.note || "";
    var meta = [
      ["촬영 시각", dateTimeStr(p.timestamp) + " (" + (p.source === "auto" ? "자동" : "수동") + ")"],
      ["층수", Core.floorLabel(p.floor) + " · y " + Core.round(p.pos.y, 1).toFixed(1) + "m"],
      ["3D 위치", "x " + p.pos.x.toFixed(2) + "m · z " + p.pos.z.toFixed(2) + "m"],
      ["바라보는 방향", Core.headingText(p.heading)],
      ["위경도", (p.lat != null && p.lng != null) ? (p.lat.toFixed(6) + ", " + p.lng.toFixed(6) + (p.accuracy != null ? " (±" + Math.round(p.accuracy) + "m)" : "")) : "없음 (실내)"],
      ["해상도", (p.width || "?") + " × " + (p.height || "?") + " px"]
    ];
    $("pmMeta").innerHTML = meta.map(function (m) {
      return '<div class="meta-item"><label>' + esc(m[0]) + "</label><span>" + esc(m[1]) + "</span></div>";
    }).join("");
    showModal("photoModal");
  }
  async function savePhotoNote() {
    var p = state.photos[currentPhotoIndex];
    if (!p) return;
    p.note = ($("pmNote").value || "").trim().slice(0, 120);
    try { await store.addPhoto(p); } catch (e) {}
    closeModal("photoModal");
    toast("메모를 저장했습니다");
  }
  async function deleteCurrentPhoto() {
    var p = state.photos[currentPhotoIndex];
    if (!p) return;
    if (!window.confirm("이 촬영 사진과 위치 기록을 삭제할까요?")) return;
    state.photos.splice(currentPhotoIndex, 1);
    try { await store.deletePhoto(p.id); } catch (e) {}
    state.selectedPhotoId = null;
    if (viewer) viewer.setSelectedPhoto(null);
    closeModal("photoModal");
    renderThumbs();
    updateHud();
    updateExportInfo();
    updateFind();
    state.viewerDirty = true;
    toast("사진을 삭제했습니다");
  }

  // ───────────────────────────── 주차 저장 ─────────────────────────────
  function openParkModal() {
    var dist = Core.pathLength(state.path);
    var preview = [
      ["현재 층수", Core.floorLabel(state.floor) + " · y " + state.pos.y.toFixed(1) + "m"],
      ["현재 좌표", "x " + state.pos.x.toFixed(1) + "m · z " + state.pos.z.toFixed(1) + "m"],
      ["이동 거리", dist.toFixed(1) + "m (" + state.path.length + "점)"],
      ["촬영 사진", state.photos.length + "장"],
      ["GPS", (state.lat != null && state.lng != null) ? (state.lat.toFixed(6) + ", " + state.lng.toFixed(6)) : "없음 (실내)"],
      ["방향", Core.headingText(state.heading)]
    ];
    $("parkPreview").innerHTML = preview.map(function (m) {
      return '<div class="meta-item"><label>' + esc(m[0]) + "</label><span>" + esc(m[1]) + "</span></div>";
    }).join("");
    $("parkNote").value = "";
    showModal("parkModal");
  }

  function buildParkingRecord(ts, note) {
    return {
      id: "pk_" + ts,
      createdAt: new Date(ts).toISOString(),
      timestamp: ts,
      pos: { x: Core.round(state.pos.x, 3), y: Core.round(Core.floorToY(state.floor), 3), z: Core.round(state.pos.z, 3) },
      floor: state.floor,
      floorLabel: Core.floorLabel(state.floor),
      heading: Core.round(state.heading, 1),
      lat: state.lat, lng: state.lng, accuracy: state.accuracy,
      note: note || "",
      path: state.path.map(Core.clonePoint),
      photos: state.photos.map(function (p) {
        return {
          id: p.id, timestamp: p.timestamp,
          pos: { x: p.pos.x, y: p.pos.y, z: p.pos.z },
          heading: p.heading, floor: p.floor, note: p.note || "", source: p.source || "manual"
        };
      }),
      photoCount: state.photos.length,
      distance: Core.round(Core.pathLength(state.path), 1)
    };
  }

  async function confirmParking() {
    var note = ($("parkNote").value || "").trim().slice(0, 120);
    var ts = Date.now();
    addPathPoint("park", true);
    var record = buildParkingRecord(ts, note);
    try {
      var res = await store.saveParking(record);
      state.lastParking = record;
      state.history = res.history;
    } catch (e) {
      console.error("주차 저장 실패:", e);
      toast("주차 위치를 저장하지 못했습니다");
      return;
    }
    closeModal("parkModal");
    renderParkTab();
    updateFind();
    updateExportInfo();
    state.viewerDirty = true;
    if (state.tab === "viewer" && viewer) syncViewerScene();
    toast("🚗 마지막 주차 위치를 저장했습니다 · " + Core.floorLabel(record.floor) + (note ? " · " + note : ""));
    if (navigator.vibrate) { try { navigator.vibrate([30, 40, 60]); } catch (e) {} }
  }

  // ───────────────────────────── 주차 탭 렌더 ─────────────────────────────
  function metaItem(label, value, cls) {
    var classes = (cls || "").split(/\s+/).filter(Boolean);
    var wide = classes.indexOf("wide") >= 0;
    var tone = classes.filter(function (c) { return c !== "wide"; })[0] || "";
    return '<div class="meta-item' + (wide ? " wide" : "") + '"><label>' + esc(label) + "</label><span" +
      (tone ? ' class="' + esc(tone) + '"' : "") + ">" + esc(value) + "</span></div>";
  }

  function renderParkTab() {
    var body = $("lastParkingBody");
    var lp = state.lastParking;
    if (!lp) {
      setHTML(body, '<p class="hint">아직 저장된 주차 위치가 없습니다. 위 <b>🚗 마지막 주차 위치 저장</b> 버튼을 누르면 현재 지점이 주차 위치로 확정됩니다.</p>');
    } else {
      var dist = lp.distance != null ? lp.distance : Core.pathLength(lp.path || []);
      setHTML(body, '<div class="last-parking-box">' +
        '<div class="last-parking-head"><span class="floor-badge">' + esc(lp.floorLabel || Core.floorLabel(lp.floor)) + "</span>" +
        '<span class="last-note">' + esc(lp.note || "메모 없음") + "</span></div>" +
        '<div class="meta-grid">' +
        metaItem("저장 시각", dateTimeStr(lp.timestamp)) +
        metaItem("3D 위치", "x " + Core.round(lp.pos.x, 1).toFixed(1) + " · y " + Core.round(lp.pos.y, 1).toFixed(1) + " · z " + Core.round(lp.pos.z, 1).toFixed(1) + " m") +
        metaItem("이동 거리", Core.round(dist, 1).toFixed(1) + " m") +
        metaItem("촬영 사진", (lp.photoCount != null ? lp.photoCount : (lp.photos || []).length) + "장") +
        metaItem("GPS", (lp.lat != null && lp.lng != null) ? (lp.lat.toFixed(6) + ", " + lp.lng.toFixed(6)) : "없음 (실내)", "wide") +
        "</div></div>");
    }

    var list = $("historyList");
    var hist = state.history || [];
    if (!hist.length) {
      setHTML(list, '<p class="hint">저장한 주차 기록이 없습니다.</p>');
    } else {
      setHTML(list, hist.map(function (h) {
        var isCur = lp && lp.id === h.id;
        return '<div class="history-item' + (isCur ? " current" : "") + '">' +
          '<div class="history-head"><span class="floor-badge">' + esc(h.floorLabel || Core.floorLabel(h.floor)) + "</span>" +
          "<b>" + esc(dateTimeStr(h.timestamp)) + "</b>" + (isCur ? '<span class="history-time">현재 마지막 주차</span>' : "") + "</div>" +
          (h.note ? '<div class="history-note">📌 ' + esc(h.note) + "</div>" : "") +
          '<div class="history-meta">x ' + Core.round(h.pos.x, 1).toFixed(1) + " · z " + Core.round(h.pos.z, 1).toFixed(1) +
          " m · " + Core.round(h.distance || 0, 1).toFixed(1) + " m 이동 · 사진 " + (h.photoCount || 0) + "장</div>" +
          '<div class="history-actions">' +
          (isCur ? '<span class="mini-btn current-tag">✔ 사용 중</span>' : '<button type="button" class="mini-btn cyan" data-restore="' + esc(h.id) + '">↩ 마지막 주차로 복원</button>') +
          '<button type="button" class="mini-btn danger" data-delete-park="' + esc(h.id) + '">삭제</button>' +
          "</div></div>";
      }).join(""));
    }

    var sdist = Core.pathLength(state.path);
    setHTML($("sessionMeta"),
      metaItem("현재 층수", Core.floorLabel(state.floor)) +
      metaItem("현재 위치", "x " + state.pos.x.toFixed(1) + " · z " + state.pos.z.toFixed(1) + " m") +
      metaItem("경로", state.path.length + "점 · " + sdist.toFixed(1) + " m") +
      metaItem("촬영 사진", state.photos.length + "장") +
      metaItem("GPS 원점", state.origin ? (state.origin.lat.toFixed(5) + ", " + state.origin.lng.toFixed(5)) : "아직 없음 (GPS 추적 시작 시 설정)", "wide"));
    updateExportInfo();
  }

  async function restoreParkingById(id) {
    var full = await store.restoreParking(id);
    if (!full) { toast("기록을 불러오지 못했습니다"); return; }
    state.lastParking = full;
    state.history = store.loadHistoryLocal();
    renderParkTab();
    updateFind();
    state.viewerDirty = true;
    if (state.tab === "viewer" && viewer) syncViewerScene();
    toast("↩ 주차 위치를 복원했습니다 · " + Core.floorLabel(full.floor) + (full.note ? " · " + full.note : ""));
  }
  async function deleteParkingById(id) {
    if (!window.confirm("이 주차 기록을 삭제할까요?")) return;
    var res = await store.deleteParking(id);
    state.history = res.history;
    state.lastParking = res.last ? await store.loadLastFull() : null;
    renderParkTab();
    updateFind();
    state.viewerDirty = true;
    if (state.tab === "viewer" && viewer) syncViewerScene();
    toast("주차 기록을 삭제했습니다");
  }
  function resetPath() {
    if (!state.path.length) { toast("비울 경로가 없습니다"); return; }
    if (!window.confirm("현재 이동 경로 " + state.path.length + "점을 비웁니다. 사진과 주차 기록은 유지됩니다. 계속할까요?")) return;
    state.path = [];
    state.dirtySession = true;
    state.viewerDirty = true;
    saveSession();
    renderParkTab();
    updateHud();
    toast("현재 경로를 비웠습니다");
  }

  // ───────────────────────────── 내 차 찾기 ─────────────────────────────
  function updateFind() {
    var lp = state.lastParking;
    var noP = $("findNoParking"), content = $("findContent");
    if (noP) noP.hidden = !!lp;
    if (content) content.hidden = !lp;
    if (!lp) { updateExportInfo(); return; }

    var dx = lp.pos.x - state.pos.x;
    var dz = lp.pos.z - state.pos.z;
    var dy = lp.pos.y - state.pos.y;
    var horiz = Math.hypot(dx, dz);
    var dist3 = Math.sqrt(dx * dx + dy * dy + dz * dz);
    var bearing = Core.bearingDeg(state.pos, lp.pos);
    var rel = Core.relativeAngle(bearing, state.heading);

    var arrow = $("findArrow");
    if (arrow) arrow.style.transform = "rotate(" + rel.toFixed(1) + "deg)";
    var mainDist = Math.abs(dy) > 0.5 ? dist3 : horiz;
    setText($("findDist"), mainDist.toFixed(1));

    var floorDiff = lp.floor - state.floor;
    var fEl = $("findFloorDiff");
    if (floorDiff === 0) setText(fEl, "🚗 같은 층 (" + (lp.floorLabel || Core.floorLabel(lp.floor)) + ")에 주차");
    else if (floorDiff > 0) setText(fEl, "🚗 차는 " + floorDiff + "개 층 위 · " + (lp.floorLabel || Core.floorLabel(lp.floor)) + " (" + (dy >= 0 ? "+" : "") + dy.toFixed(1) + "m)");
    else setText(fEl, "🚗 차는 " + Math.abs(floorDiff) + "개 층 아래 · " + (lp.floorLabel || Core.floorLabel(lp.floor)) + " (" + dy.toFixed(1) + "m)");

    var near = dist3 <= 3 && floorDiff === 0;
    var wrap = $("arrowWrap");
    if (wrap) wrap.classList.toggle("near", near);
    setText($("findSub"), (near ? "✅ 거의 다 왔습니다! · " : "") +
      "화살표를 차 쪽으로 유지 · 방위 " + Math.round(bearing) + "° " + Core.cardinal(bearing) +
      " · 상대 " + (rel >= 0 ? "+" : "") + rel.toFixed(0) + "° · 수평 " + horiz.toFixed(1) + "m · 높이차 " + (dy >= 0 ? "+" : "") + dy.toFixed(1) + "m");

    setHTML($("findMyMeta"),
      metaItem("내 층수", Core.floorLabel(state.floor), "cyan") +
      metaItem("내 방향", Core.headingText(state.heading) + (state.headingSource === "compass" ? " (나침반)" : state.headingSource === "gps" ? " (GPS)" : "")) +
      metaItem("내 위치", "x " + state.pos.x.toFixed(1) + " · z " + state.pos.z.toFixed(1) + " m") +
      metaItem("위치 소스", state.lat != null ? ("GPS ±" + Math.round(state.accuracy || 0) + "m") : (state.walkOn || state.compassSeen ? "실내 센서/수동 보정" : "수동 보정")));

    setHTML($("findParkingMeta"),
      metaItem("주차 층수", lp.floorLabel || Core.floorLabel(lp.floor), "amber") +
      metaItem("저장 시각", dateTimeStr(lp.timestamp)) +
      metaItem("주차 위치", "x " + lp.pos.x.toFixed(1) + " · z " + lp.pos.z.toFixed(1) + " m") +
      metaItem("방향", Core.headingText(lp.heading || 0)) +
      (lp.note ? metaItem("메모", lp.note, "amber wide") : "") +
      metaItem("GPS", (lp.lat != null && lp.lng != null) ? (lp.lat.toFixed(6) + ", " + lp.lng.toFixed(6)) : "없음 (실내)", "wide"));

    renderMapLinks(lp);
    updateExportInfo();
  }

  function renderMapLinks(lp) {
    var box = $("mapLinks"), hint = $("mapHint");
    if (!box) return;
    var links = Core.buildMapLinks(lp.lat, lp.lng, "Parking Lotation " + (lp.note || ""));
    if (!links) {
      setHTML(box, "");
      setText(hint, "GPS 좌표가 저장되지 않아 지도 앱 연결을 쓸 수 없습니다 (실내 주차는 위 화살표와 거리를 따라가세요).");
      return;
    }
    setHTML(box, '<a class="map-btn kakao" href="' + links.kakao + '" target="_blank" rel="noopener noreferrer">🗺 카카오맵</a>' +
      '<a class="map-btn naver" href="' + links.naver + '" target="_blank" rel="noopener noreferrer">🟢 네이버지도</a>' +
      '<a class="map-btn google" href="' + links.google + '" target="_blank" rel="noopener noreferrer">📍 구글맵</a>');
    setText(hint, "야외 주차 시 지도 앱에서 주차 좌표로 바로 이동합니다.");
  }

  // ───────────────────────────── 내보내기 ─────────────────────────────
  function updateExportInfo() {
    var el = $("exportInfo");
    if (!el) return;
    var approx = state.photos.reduce(function (s, p) { return s + (p.dataUrl ? p.dataUrl.length : 0); }, 0);
    setText(el, "현재 세션: 사진 " + state.photos.length + "장 · 경로 " + state.path.length + "점 · 마지막 주차 " +
      (state.lastParking ? (state.lastParking.floorLabel || Core.floorLabel(state.lastParking.floor)) : "없음") +
      " · 사진 용량 약 " + (approx / 1024 / 1024).toFixed(1) + "MB");
  }

  function doExport(includeImages) {
    if (!state.photos.length && !state.path.length && !state.lastParking) {
      toast("내보낼 데이터가 없습니다");
      return;
    }
    var bundle = Core.buildPosesBundle({
      photos: state.photos,
      path: state.path,
      parking: state.lastParking,
      origin: state.origin,
      includeImages: includeImages
    });
    var stamp = Core.fileStamp(Date.now());
    var name = includeImages ? ("parking_lotation_bundle_" + stamp + ".json") : ("poses_" + stamp + ".json");
    var text = JSON.stringify(bundle, null, 2);
    var blob = new Blob([text], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      try { URL.revokeObjectURL(url); a.remove(); } catch (e) {}
    }, 2000);
    toast((includeImages ? "사진+poses 번들" : "poses.json") + " 내보내기 시작 · 사진 " + state.photos.length + "장");
  }

  // ───────────────────────────── HUD / 상태 표시 ─────────────────────────────
  function updateHud() {
    var gps = $("pillGps");
    if (gps) {
      if (state.gpsOn && state.lastGpsTs && Date.now() - state.lastGpsTs < 15000) {
        gps.textContent = "📡 GPS ±" + Math.round(state.accuracy || 0) + "m";
        gps.className = "hud-pill live";
      } else if (state.gpsOn) {
        gps.textContent = "📡 GPS 연결 중…";
        gps.className = "hud-pill warn";
      } else {
        gps.textContent = "📡 GPS 꺼짐";
        gps.className = "hud-pill";
      }
    }
    var ph = $("pillHeading");
    if (ph) {
      ph.textContent = "🧭 " + (state.headingSource === "compass" ? "나침반 " : state.headingSource === "gps" ? "GPS " : "") + Math.round(state.heading) + "°";
      ph.className = "hud-pill" + (state.headingSource !== "manual" ? " on" : "");
    }
    var pf = $("pillFloor");
    if (pf) pf.textContent = "🏢 " + Core.floorLabel(state.floor);
    var pp = $("pillPhotos");
    if (pp) {
      pp.textContent = "📸 " + state.photos.length;
      pp.className = "hud-pill" + (state.photos.length ? " on" : "");
    }

    setText($("padHeading"), Math.round(state.heading) + "° " + Core.cardinal(state.heading));
    setText($("camFloor"), Core.floorLabel(state.floor));
    setText($("camCoords"), "x " + state.pos.x.toFixed(1) + " · z " + state.pos.z.toFixed(1) + " · y " + state.pos.y.toFixed(1));
    setText($("camHeading"), Core.headingText(state.heading));
    setText($("camAcc"), state.lat != null ? ("GPS ±" + Math.round(state.accuracy || 0) + "m") : "");

    updateTrackingUI();
  }

  function updateTrackingUI() {
    var gb = $("gpsBtn"), fb = $("findGpsBtn");
    if (gb) { setText(gb, state.gpsOn ? "⏹ GPS 추적 중지" : "📡 GPS 추적 시작"); gb.classList.toggle("on", state.gpsOn); }
    if (fb) { setText(fb, state.gpsOn ? "⏹ GPS 추적 중지" : "📡 GPS 추적 시작"); fb.classList.toggle("on", state.gpsOn); }
    var wb = $("walkBtn"), fwb = $("findWalkBtn");
    if (wb) { setText(wb, state.walkOn ? "🏃 걸음 추적 중" : "🏃 걸음 추적"); wb.classList.toggle("on", state.walkOn); }
    if (fwb) { setText(fwb, state.walkOn ? "🏃 걸음 추적 중" : "🏃 걸음 추적"); fwb.classList.toggle("on", state.walkOn); }
    var sb = $("sensorPermBtn"), fsb = $("findSensorBtn");
    var sensOn = state.compassSeen || state.motionSeen;
    if (sb) sb.classList.toggle("on", sensOn);
    if (fsb) fsb.classList.toggle("on", sensOn);

    var st = $("trackStatus");
    if (st) {
      var lines = [];
      if (state.origin) lines.push("원점 " + state.origin.lat.toFixed(5) + ", " + state.origin.lng.toFixed(5));
      if (state.gpsOn) lines.push("GPS 추적 중" + (state.lastGpsTs ? " · 마지막 수신 " + timeStr(state.lastGpsTs) : " · 수신 대기"));
      if (state.compassSeen) lines.push("나침반 연결됨");
      if (state.motionSeen) lines.push("가속도계 연결됨");
      if (state.walkOn) lines.push("걸음 추적 ON (걸음 " + stepDetector.stepCount + "회)");
      if (!lines.length) lines.push("GPS 추적을 시작하면 최초 위치가 원점(x0, z0)이 되고, 이후 이동을 미터 단위 3D 좌표로 기록합니다.");
      setText(st, lines.join(" · "));
    }
  }

  function refreshAll() {
    updateFloorButtons();
    updateHud();
    updateFind();
    renderParkTab();
    renderThumbs();
  }

  function syncViewerScene() {
    if (!viewer) return;
    viewer.setScene({ path: state.path, photos: state.photos, parking: state.lastParking, floorLevel: state.floor });
    var has = state.path.length > 0 || state.photos.length > 0 || !!state.lastParking;
    var empty = $("viewerEmpty");
    if (empty) empty.hidden = has;
    if (has && !viewerFitted) { viewer.fit("iso"); viewerFitted = true; }
    var dist = Core.pathLength(state.path);
    setText($("viewerInfo"), "경로 " + state.path.length + "점 · " + dist.toFixed(1) + "m · 사진 " + state.photos.length + "장" +
      (state.lastParking ? " · 주차 " + (state.lastParking.floorLabel || Core.floorLabel(state.lastParking.floor)) : "") +
      " — 드래그 회전 · 핀치/버튼 줌 · 사진 핀 탭 → 사진");
  }

  function tick() {
    updateHud();
    if (state.tab === "viewer" && state.viewerDirty) {
      syncViewerScene();
      state.viewerDirty = false;
    }
    if (state.tab === "find" && state.lastParking) updateFind();
    autoCaptureCheck();
    if (state.dirtySession) scheduleSessionSave();
  }

  // ───────────────────────────── 이벤트 연결 ─────────────────────────────
  function attachHold(id, fn) {
    var btn = $(id);
    if (!btn) return;
    var holdTimer = null, holdInterval = null;
    function stop() {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (holdInterval) { clearInterval(holdInterval); holdInterval = null; }
      btn.classList.remove("pressed");
    }
    btn.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      btn.classList.add("pressed");
      fn();
      holdTimer = setTimeout(function () {
        holdInterval = setInterval(fn, 140);
      }, 420);
    });
    ["pointerup", "pointercancel", "pointerleave", "lostpointercapture"].forEach(function (ev) {
      btn.addEventListener(ev, stop);
    });
    btn.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  }

  function bindEvents() {
    $all(".tab-btn").forEach(function (b) {
      b.addEventListener("click", function () { switchTab(b.getAttribute("data-tab")); });
    });

    // 카메라
    $("camToggleBtn").addEventListener("click", toggleCamera);
    $("camStopBtn").addEventListener("click", stopCamera);
    $("shutterBtn").addEventListener("click", function () {
      capturePhoto(false).then(function (photo) { if (photo) updateFind(); });
    });
    $("autoMode").addEventListener("change", function () {
      state.autoMode = $("autoMode").value;
      state.lastAutoTs = Date.now();
      state.lastAutoPos = { x: state.pos.x, z: state.pos.z };
      toast("자동 연속 캡처: " + ($("autoMode").selectedOptions && $("autoMode").selectedOptions[0] ? $("autoMode").selectedOptions[0].textContent : state.autoMode));
    });
    $("thumbStrip").addEventListener("click", function (e) {
      var b = e.target && e.target.closest ? e.target.closest("[data-photo-index]") : null;
      if (!b) return;
      openPhotoModal(parseInt(b.getAttribute("data-photo-index"), 10));
    });

    // 추적 버튼
    $("gpsBtn").addEventListener("click", toggleGps);
    $("findGpsBtn").addEventListener("click", toggleGps);
    $("sensorPermBtn").addEventListener("click", requestSensorPermission);
    $("findSensorBtn").addEventListener("click", requestSensorPermission);
    $("walkBtn").addEventListener("click", toggleWalk);
    $("findWalkBtn").addEventListener("click", toggleWalk);

    // 실내 이동 패드
    attachHold("padFwd", function () { moveRelative(0.8, 0); });
    attachHold("padBack", function () { moveRelative(-0.8, 0); });
    attachHold("padLeft", function () { moveRelative(0.8, -90); });
    attachHold("padRight", function () { moveRelative(0.8, 90); });
    attachHold("padTurnL", function () { turnBy(-15); });
    attachHold("padTurnR", function () { turnBy(15); });

    // 주차 저장
    $("saveParkingBtnScan").addEventListener("click", openParkModal);
    $("saveParkingBtnBig").addEventListener("click", openParkModal);
    $("confirmParkBtn").addEventListener("click", confirmParking);
    $("historyList").addEventListener("click", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var r = t.closest("[data-restore]");
      if (r) { restoreParkingById(r.getAttribute("data-restore")); return; }
      var d = t.closest("[data-delete-park]");
      if (d) { deleteParkingById(d.getAttribute("data-delete-park")); }
    });
    $("resetPathBtn").addEventListener("click", resetPath);

    // 모달 닫기
    $all("[data-close]").forEach(function (el) {
      el.addEventListener("click", function () { closeModal(el.getAttribute("data-close")); });
    });
    $("pmSaveNote").addEventListener("click", savePhotoNote);
    $("pmDelete").addEventListener("click", deleteCurrentPhoto);

    // 3D 뷰어 도구
    $("viewTop").addEventListener("click", function () { if (viewer) viewer.fit("top"); });
    $("viewIso").addEventListener("click", function () { if (viewer) viewer.fit("iso"); });
    $("viewFit").addEventListener("click", function () { if (viewer) viewer.fit("iso"); });
    $("zoomIn").addEventListener("click", function () { if (viewer) viewer.zoomBy(0.86); });
    $("zoomOut").addEventListener("click", function () { if (viewer) viewer.zoomBy(1.16); });

    // 내보내기
    $("exportPosesBtn").addEventListener("click", function () { doExport(false); });
    $("exportBundleBtn").addEventListener("click", function () { doExport(true); });

    // 설치 배너
    $("installBtn").addEventListener("click", function () {
      if (!installPromptEvent) return;
      installPromptEvent.prompt();
      var choice = installPromptEvent.userChoice;
      if (choice && choice.then) {
        choice.then(function () {
          installPromptEvent = null;
          $("installBtn").hidden = true;
        }).catch(function () {});
      } else {
        installPromptEvent = null;
        $("installBtn").hidden = true;
      }
    });

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) { saveSession(); }
      else { tick(); }
    });
    window.addEventListener("pagehide", function () { saveSession(); });
  }

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    installPromptEvent = e;
    var btn = $("installBtn");
    if (btn) btn.hidden = false;
  });
  window.addEventListener("appinstalled", function () {
    installPromptEvent = null;
    var btn = $("installBtn");
    if (btn) btn.hidden = true;
    toast("Parking Lotation 이 홈 화면에 설치되었습니다");
  });

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    try {
      if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") return;
    } catch (e) { return; }
    navigator.serviceWorker.register("./sw.js").catch(function (err) {
      console.warn("Service Worker 등록 실패:", err);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
