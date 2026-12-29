/*!
 * core.js — Parking Lotation 순수 로직 (DOM/Canvas 의존 없음)
 *
 *  - 층수 ↔ 높이(y) 변환 (1층당 3.2m, B5~3F)
 *  - 위경도 ↔ 로컬 미터 좌표 (x=동쪽, y=위, z=남쪽)
 *  - 방향(heading)·방위각·상대각 계산
 *  - 걸음 감지기(StepDetector)
 *  - 순수 HTML5 Canvas 용 3D 원근 투영 (projectPoint / computeCamera)
 *  - 카메라 프러스텀 광선 계산 (frustumRays)
 *  - 주차 기록 저장소 (localStorage + IndexedDB 추상화, 최대 10건)
 *  - poses.json / 사진+poses 번들 생성, 지도 링크
 *
 * 브라우저에서는 window.ParkingCore, Node/QuickJS 테스트에서는 module.exports 로 노출된다.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ParkingCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var APP_NAME = "Parking Lotation";
  var APP_VERSION = "1.0.0";
  var FLOOR_HEIGHT = 3.2; // 1개 층 높이 (m)
  var MAX_HISTORY = 10;
  var MAX_PATH_POINTS = 4000;

  var FLOORS = [
    { level: -5, label: "B5" },
    { level: -4, label: "B4" },
    { level: -3, label: "B3" },
    { level: -2, label: "B2" },
    { level: -1, label: "B1" },
    { level: 1, label: "1F" },
    { level: 2, label: "2F" },
    { level: 3, label: "3F" }
  ];

  var STORAGE_KEYS = {
    last: "pl.lastParking",
    history: "pl.history",
    session: "pl.session"
  };

  // ───────────────────────────── 숫자 유틸 ─────────────────────────────
  function round(n, digits) {
    var p = Math.pow(10, digits == null ? 3 : digits);
    return Math.round(n * p) / p;
  }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function isNum(v) { return typeof v === "number" && isFinite(v); }

  // ───────────────────────────── 층수 ↔ 높이 ─────────────────────────────
  /** 층 level(1=1F, -1=B1) → y(m). 1F=0, 2F=3.2, B1=-3.2, B5=-16 */
  function floorToY(level) {
    level = Number(level);
    if (!isNum(level) || level === 0) return 0;
    if (level > 0) return round((level - 1) * FLOOR_HEIGHT, 3);
    return round(level * FLOOR_HEIGHT, 3);
  }

  /** level → "B2" / "3F" */
  function floorLabel(level) {
    level = Number(level);
    if (!isNum(level) || level === 0) return "1F";
    return level > 0 ? level + "F" : "B" + Math.abs(level);
  }

  /** "B2" / "3F" / "b2" → level. 알 수 없으면 null */
  function parseFloor(label) {
    if (label == null) return null;
    var s = String(label).trim().toUpperCase();
    var m = /^B(\d+)$/.exec(s);
    if (m) {
      var b = parseInt(m[1], 10);
      return (b >= 1 && b <= 5) ? -b : null;
    }
    m = /^(\d+)F?$/.exec(s);
    if (m) {
      var f = parseInt(m[1], 10);
      return (f >= 1 && f <= 3) ? f : null;
    }
    return null;
  }

  function floorByLabel(label) {
    var lv = parseFloor(label);
    for (var i = 0; i < FLOORS.length; i++) if (FLOORS[i].level === lv) return FLOORS[i];
    return null;
  }

  // ───────────────────────────── 좌표 변환 ─────────────────────────────
  var M_PER_DEG_LAT = 110540;   // 위도 1도 ≈ 110.54 km
  var M_PER_DEG_LNG_EQ = 111320; // 적도 경도 1도 ≈ 111.32 km

  /**
   * 위경도 → 로컬 미터 좌표 {x, z}
   *   x = 동쪽(+), z = 남쪽(+), 즉 북쪽은 -z.
   *   origin 은 최초 GPS 기준점 {lat, lng}.
   */
  function geoToLocal(lat, lng, origin) {
    var lat0 = origin.lat, lng0 = origin.lng;
    var x = (lng - lng0) * M_PER_DEG_LNG_EQ * Math.cos(lat0 * Math.PI / 180);
    var z = -(lat - lat0) * M_PER_DEG_LAT;
    return { x: round(x, 4), z: round(z, 4) };
  }

  /** 로컬 미터 좌표 → 위경도 (geoToLocal 의 역변환) */
  function localToGeo(x, z, origin) {
    var lat = origin.lat - z / M_PER_DEG_LAT;
    var lng = origin.lng + x / (M_PER_DEG_LNG_EQ * Math.cos(origin.lat * Math.PI / 180));
    return { lat: lat, lng: lng };
  }

  // ───────────────────────────── 방향 계산 ─────────────────────────────
  /** 각도 0~360 정규화 */
  function normalizeHeading(h) {
    if (!isNum(h)) return 0;
    var r = h % 360;
    if (r < 0) r += 360;
    return r;
  }

  /** heading(도, 0=북, 90=동) → 로컬 단위벡터 {dx, dz} (북 = -z) */
  function headingVector(deg) {
    var r = normalizeHeading(deg) * Math.PI / 180;
    return { dx: Math.sin(r), dz: -Math.cos(r) };
  }

  /** 로컬 벡터 → heading(도, 0~360) */
  function vectorHeading(dx, dz) {
    if (dx === 0 && dz === 0) return 0;
    var deg = Math.atan2(dx, -dz) * 180 / Math.PI;
    return normalizeHeading(deg);
  }

  /** from → to 방위각(도, 0=북, 시계방향) */
  function bearingDeg(from, to) {
    return vectorHeading(to.x - from.x, to.z - from.z);
  }

  /** targetBearing - heading 를 -180~+180 상대각으로 (양수=오른쪽) */
  function relativeAngle(targetBearing, heading) {
    var d = normalizeHeading(targetBearing) - normalizeHeading(heading);
    while (d > 180) d -= 360;
    while (d <= -180) d += 360;
    return d;
  }

  /** 8방위 한국어 (북, 북동, 동, …) */
  var CARDINALS = ["북", "북동", "동", "남동", "남", "남서", "서", "북서"];
  function cardinal(deg) {
    var idx = Math.round(normalizeHeading(deg) / 45) % 8;
    return CARDINALS[idx];
  }

  /** "127° 남동" 형태 */
  function headingText(deg) {
    if (!isNum(deg)) return "—";
    return Math.round(normalizeHeading(deg)) + "° " + cardinal(deg);
  }

  // ───────────────────────────── 거리 계산 ─────────────────────────────
  function distance2D(a, b) {
    var dx = (a.x || 0) - (b.x || 0);
    var dz = (a.z || 0) - (b.z || 0);
    return Math.sqrt(dx * dx + dz * dz);
  }
  function distance3D(a, b) {
    var dx = (a.x || 0) - (b.x || 0);
    var dy = (a.y || 0) - (b.y || 0);
    var dz = (a.z || 0) - (b.z || 0);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  /** 경로 총 이동 거리(3D, m) */
  function pathLength(points) {
    if (!points || points.length < 2) return 0;
    var sum = 0;
    for (var i = 1; i < points.length; i++) sum += distance3D(points[i - 1], points[i]);
    return sum;
  }

  // ───────────────────────────── 걸음 감지 ─────────────────────────────
  /**
   * 가속도계(중력 포함, m/s²) 크기로 걸음을 감지.
   *  - 크기가 high(≈11.6) 이상으로 올라가면 1걸음 후보, armed 해제
   *  - 크기가 low(≈9.3) 이하로 내려오면 다시 armed
   *  - 걸음 간 최소 간격(minIntervalMs)으로 중복 방지
   */
  function StepDetector(opts) {
    opts = opts || {};
    this.high = opts.high != null ? opts.high : 11.6;
    this.low = opts.low != null ? opts.low : 9.3;
    this.minIntervalMs = opts.minIntervalMs != null ? opts.minIntervalMs : 280;
    this.stepLength = opts.stepLength != null ? opts.stepLength : 0.72;
    this.lastStepTs = -Infinity;
    this.armed = true;
    this.stepCount = 0;
  }
  StepDetector.prototype.push = function (ax, ay, az, t) {
    if (t == null) t = Date.now();
    var mag = Math.sqrt((ax || 0) * (ax || 0) + (ay || 0) * (ay || 0) + (az || 0) * (az || 0));
    if (mag >= this.high) {
      if (this.armed && (t - this.lastStepTs) >= this.minIntervalMs) {
        this.armed = false;
        this.lastStepTs = t;
        this.stepCount++;
        return true;
      }
    } else if (mag <= this.low) {
      this.armed = true;
    }
    return false;
  };
  StepDetector.prototype.reset = function () {
    this.lastStepTs = -Infinity;
    this.armed = true;
    this.stepCount = 0;
  };

  // ───────────────────────────── 3D 수학 ─────────────────────────────
  function vSub(a, b) { return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }; }
  function vAdd(a, b) { return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }; }
  function vScale(a, s) { return { x: a.x * s, y: a.y * s, z: a.z * s }; }
  function vDot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
  function vCross(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x
    };
  }
  function vLength(a) { return Math.sqrt(vDot(a, a)); }
  function vNormalize(a) {
    var l = vLength(a);
    if (l < 1e-9) return { x: 0, y: 0, z: 1 };
    return { x: a.x / l, y: a.y / l, z: a.z / l };
  }

  /** 기본 시야각(라디안) */
  var DEFAULT_FOV = 50 * Math.PI / 180;
  var NEAR_PLANE = 0.05;

  /**
   * 구면 궤도 카메라 계산.
   * camera = { yaw(라디안, 0이면 +z 에서 -z 를 바라봄), pitch(라디안, 위에서 내려다보는 각),
   *            dist(카메라→타깃 거리 m), target:{x,y,z}, fov(라디안, 기본 50°) }
   */
  function computeCamera(camera) {
    camera = camera || {};
    var target = camera.target || { x: 0, y: 0, z: 0 };
    var dist = Math.max(0.5, isNum(camera.dist) ? camera.dist : 30);
    var yaw = isNum(camera.yaw) ? camera.yaw : 0;
    var pitch = clamp(isNum(camera.pitch) ? camera.pitch : 0.6, -1.2, 1.5533);
    var cp = Math.cos(pitch), sp = Math.sin(pitch);
    var eye = {
      x: target.x + dist * Math.sin(yaw) * cp,
      y: target.y + dist * sp,
      z: target.z + dist * Math.cos(yaw) * cp
    };
    var forward = vNormalize(vSub(target, eye));
    var right = vNormalize(vCross(forward, { x: 0, y: 1, z: 0 }));
    var up = vCross(right, forward);
    return {
      eye: eye,
      target: target,
      forward: forward,
      right: right,
      up: up,
      dist: dist,
      yaw: yaw,
      pitch: pitch,
      fov: isNum(camera.fov) ? camera.fov : DEFAULT_FOV
    };
  }

  /**
   * 3D 점을 2D 화면 좌표로 원근 투영.
   * 반환: { sx, sy, depth(시선방향 거리), scale(px/m), visible }
   */
  function projectPoint(point, camera, viewport) {
    var cam = computeCamera(camera);
    var w = viewport.width, h = viewport.height;
    var focal = (h / 2) / Math.tan(cam.fov / 2);
    var v = vSub(point, cam.eye);
    var cx = vDot(v, cam.right);
    var cy = vDot(v, cam.up);
    var cz = vDot(v, cam.forward);
    var depth = Math.max(cz, NEAR_PLANE);
    return {
      sx: w / 2 + (cx / depth) * focal,
      sy: h / 2 - (cy / depth) * focal,
      depth: cz,
      scale: focal / depth,
      visible: cz > NEAR_PLANE
    };
  }

  /** 시선 방향·상대각으로 3D 점들의 바운딩 박스 */
  function computeBounds(points) {
    var b = {
      min: { x: Infinity, y: Infinity, z: Infinity },
      max: { x: -Infinity, y: -Infinity, z: -Infinity }
    };
    var n = 0;
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (!p || !isNum(p.x) || !isNum(p.z)) continue;
      var y = isNum(p.y) ? p.y : 0;
      b.min.x = Math.min(b.min.x, p.x); b.max.x = Math.max(b.max.x, p.x);
      b.min.y = Math.min(b.min.y, y);   b.max.y = Math.max(b.max.y, y);
      b.min.z = Math.min(b.min.z, p.z); b.max.z = Math.max(b.max.z, p.z);
      n++;
    }
    if (!n) {
      b.min = { x: -8, y: 0, z: -8 };
      b.max = { x: 8, y: 0, z: 8 };
    }
    var center = {
      x: (b.min.x + b.max.x) / 2,
      y: (b.min.y + b.max.y) / 2,
      z: (b.min.z + b.max.z) / 2
    };
    var radius = 0;
    for (var j = 0; j < points.length; j++) {
      var q = points[j];
      if (!q || !isNum(q.x) || !isNum(q.z)) continue;
      radius = Math.max(radius, Math.sqrt(
        Math.pow(q.x - center.x, 2) + Math.pow((q.y || 0) - center.y, 2) + Math.pow(q.z - center.z, 2)
      ));
    }
    return { min: b.min, max: b.max, center: center, radius: Math.max(radius, 4) };
  }

  /**
   * 사진의 카메라 프러스텀(시야 피라미드) 광선.
   *  apex: 카메라 위치, corners: [좌상, 우상, 우하, 좌하] 끝점, forwardEnd: 정면 중심 끝점
   */
  function frustumRays(photo, opts) {
    opts = opts || {};
    var len = opts.length != null ? opts.length : 1.6;
    var hHalf = (opts.hfov != null ? opts.hfov : 60) * Math.PI / 360; // 반시야각
    var vHalf = (opts.vfov != null ? opts.vfov : 38) * Math.PI / 360;
    var pos = photo.pos || { x: 0, y: 0, z: 0 };
    var hv = headingVector(photo.heading || 0);
    var f = { x: hv.dx, y: 0, z: hv.dz };
    var r = { x: Math.cos((photo.heading || 0) * Math.PI / 180), y: 0, z: Math.sin((photo.heading || 0) * Math.PI / 180) };
    var u = { x: 0, y: 1, z: 0 };
    var th = Math.tan(hHalf), tv = Math.tan(vHalf);
    var signs = [[-1, 1], [1, 1], [1, -1], [-1, -1]]; // 좌상, 우상, 우하, 좌하
    var corners = [];
    for (var i = 0; i < signs.length; i++) {
      var d = vAdd(f, vAdd(vScale(r, th * signs[i][0]), vScale(u, tv * signs[i][1])));
      d = vNormalize(d);
      corners.push({ x: pos.x + d.x * len, y: (pos.y || 0) + d.y * len, z: pos.z + d.z * len });
    }
    var fEnd = { x: pos.x + f.x * len, y: (pos.y || 0), z: pos.z + f.z * len };
    return { apex: { x: pos.x, y: pos.y || 0, z: pos.z }, corners: corners, forwardEnd: fEnd };
  }

  /** 사진 핀 픽킹: 화면 좌표(pointer)에서 maxPx 이내의 가장 가까운 사진 */
  function pickPhoto(photos, pointer, camera, viewport, maxPx) {
    var best = null;
    var bestD = maxPx != null ? maxPx : 34;
    for (var i = 0; i < photos.length; i++) {
      var pr = projectPoint(photos[i].pos, camera, viewport);
      if (!pr.visible) continue;
      var d = Math.hypot(pr.sx - pointer.x, pr.sy - pointer.y);
      if (d <= bestD) {
        bestD = d;
        best = { index: i, id: photos[i].id, distance: d, sx: pr.sx, sy: pr.sy, depth: pr.depth };
      }
    }
    return best;
  }

  // ───────────────────────────── 경로 압축 / 기록 ─────────────────────────────
  /** 경로를 최대 maxPoints 개로 균등 샘플링 (시작·끝 보존) */
  function downsamplePath(path, maxPoints) {
    if (!path || path.length <= maxPoints || maxPoints < 2) return (path || []).slice();
    var out = [];
    var n = path.length;
    for (var i = 0; i < maxPoints; i++) {
      var idx = Math.round(i * (n - 1) / (maxPoints - 1));
      out.push(path[idx]);
    }
    return out;
  }

  function clonePoint(p) {
    return {
      x: p.x, y: p.y, z: p.z, lat: p.lat == null ? null : p.lat, lng: p.lng == null ? null : p.lng,
      accuracy: p.accuracy == null ? null : p.accuracy, floor: p.floor,
      ts: p.ts, source: p.source || "manual"
    };
  }

  /** localStorage 저장용 축약 기록 (경로 샘플링, 사진 dataUrl 제외) */
  function compactRecord(rec, maxPathPoints) {
    if (!rec) return null;
    var mp = maxPathPoints || 120;
    return {
      id: rec.id,
      createdAt: rec.createdAt,
      timestamp: rec.timestamp,
      pos: { x: rec.pos.x, y: rec.pos.y, z: rec.pos.z },
      floor: rec.floor,
      floorLabel: rec.floorLabel || floorLabel(rec.floor),
      heading: rec.heading,
      lat: rec.lat == null ? null : rec.lat,
      lng: rec.lng == null ? null : rec.lng,
      accuracy: rec.accuracy == null ? null : rec.accuracy,
      note: rec.note || "",
      photoCount: rec.photoCount != null ? rec.photoCount : (rec.photos ? rec.photos.length : 0),
      distance: rec.distance != null ? rec.distance : round(pathLength(rec.path || []), 1),
      path: downsamplePath(rec.path || [], mp).map(clonePoint),
      photos: (rec.photos || []).map(function (p) {
        return {
          id: p.id, timestamp: p.timestamp, pos: p.pos, heading: p.heading,
          floor: p.floor, note: p.note || "", source: p.source || "manual"
        };
      })
    };
  }

  // ───────────────────────────── 저장소 ─────────────────────────────
  function createMemoryStorage() {
    var m = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); },
      removeItem: function (k) { delete m[k]; },
      _dump: function () { return m; }
    };
  }

  function cloneJSON(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

  /** 테스트/폴백용 메모리 DB (IndexedDB 와 같은 메서드, 모두 Promise 반환) */
  function createMemoryDB() {
    var photos = {}, parkings = {}, kv = {};
    return {
      putPhoto: function (p) { photos[p.id] = cloneJSON(p); return Promise.resolve(p); },
      getPhoto: function (id) { return Promise.resolve(photos[id] ? cloneJSON(photos[id]) : null); },
      deletePhoto: function (id) { delete photos[id]; return Promise.resolve(); },
      getAllPhotos: function () {
        var list = Object.keys(photos).map(function (k) { return cloneJSON(photos[k]); });
        list.sort(function (a, b) { return a.timestamp - b.timestamp; });
        return Promise.resolve(list);
      },
      putParking: function (r) { parkings[r.id] = cloneJSON(r); return Promise.resolve(r); },
      getParking: function (id) { return Promise.resolve(parkings[id] ? cloneJSON(parkings[id]) : null); },
      deleteParking: function (id) { delete parkings[id]; return Promise.resolve(); },
      getAllParkings: function () { return Promise.resolve(Object.keys(parkings).map(function (k) { return cloneJSON(parkings[k]); })); },
      putKV: function (k, v) { kv[k] = cloneJSON(v); return Promise.resolve(); },
      getKV: function (k) { return Promise.resolve(kv[k] !== undefined ? cloneJSON(kv[k]) : null); }
    };
  }

  /**
   * 주차 기록 저장소.
   *  opts.local : localStorage 호환 객체 (getItem / setItem / removeItem)
   *  opts.db    : IndexedDB 래퍼 또는 createMemoryDB()
   */
  function createStore(opts) {
    opts = opts || {};
    var local = opts.local || createMemoryStorage();
    var db = opts.db || createMemoryDB();

    function readJSON(key, fallback) {
      try {
        var raw = local.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (e) { return fallback; }
    }
    function writeJSON(key, val) {
      try { local.setItem(key, JSON.stringify(val)); return true; }
      catch (e) { return false; }
    }
    function safeDb(fn) {
      try { return Promise.resolve(fn()); }
      catch (e) { return Promise.resolve(null); }
    }

    var store = {
      KEYS: STORAGE_KEYS,
      MAX_HISTORY: MAX_HISTORY,

      loadLastLocal: function () { return readJSON(STORAGE_KEYS.last, null); },
      loadHistoryLocal: function () {
        var h = readJSON(STORAGE_KEYS.history, []);
        return Array.isArray(h) ? h : [];
      },
      loadSession: function () { return readJSON(STORAGE_KEYS.session, null); },
      saveSession: function (session) {
        try { return writeJSON(STORAGE_KEYS.session, session); } catch (e) { return false; }
      },

      /** 주차 기록 저장: IndexedDB(전체) + localStorage(축약) + 이력 최대 10건 */
      saveParking: function (record) {
        return Promise.resolve()
          .then(function () { return safeDb(function () { return db.putParking(record); }); })
          .then(function () {
            var hist = store.loadHistoryLocal().filter(function (h) { return h.id !== record.id; });
            hist.push(compactRecord(record, 120));
            hist.sort(function (a, b) { return b.timestamp - a.timestamp; });
            if (hist.length > MAX_HISTORY) hist = hist.slice(0, MAX_HISTORY);
            writeJSON(STORAGE_KEYS.history, hist);
            writeJSON(STORAGE_KEYS.last, compactRecord(record, 120));
            return safeDb(function () { return db.getAllParkings(); });
          })
          .then(function (all) {
            if (!Array.isArray(all)) all = [];
            all.sort(function (a, b) { return b.timestamp - a.timestamp; });
            var chain = Promise.resolve();
            for (var i = MAX_HISTORY; i < all.length; i++) {
              (function (id) {
                chain = chain.then(function () { return safeDb(function () { return db.deleteParking(id); }); });
              })(all[i].id);
            }
            return chain;
          })
          .then(function () {
            return { last: store.loadLastLocal(), history: store.loadHistoryLocal() };
          });
      },

      /** 마지막 주차 기록 전체(IDB 우선, 없으면 localStorage 축약본) */
      loadLastFull: function () {
        var last = store.loadLastLocal();
        if (!last) return Promise.resolve(null);
        return safeDb(function () { return db.getParking(last.id); }).then(function (full) {
          return full || last;
        });
      },

      loadFullParking: function (id) {
        return safeDb(function () { return db.getParking(id); }).then(function (full) {
          if (full) return full;
          var last = store.loadLastLocal();
          if (last && last.id === id) return last;
          var hist = store.loadHistoryLocal();
          for (var i = 0; i < hist.length; i++) if (hist[i].id === id) return hist[i];
          return null;
        });
      },

      /** 이전 주차 기록을 마지막 주차 위치로 복원 */
      restoreParking: function (id) {
        return store.loadFullParking(id).then(function (full) {
          if (!full) return null;
          writeJSON(STORAGE_KEYS.last, compactRecord(full, 120));
          return full;
        });
      },

      /** 기록 삭제. 마지막 기록을 지우면 다음 최신 기록이 마지막이 된다 */
      deleteParking: function (id) {
        var hist = store.loadHistoryLocal().filter(function (h) { return h.id !== id; });
        writeJSON(STORAGE_KEYS.history, hist);
        var last = store.loadLastLocal();
        if (last && last.id === id) {
          if (hist.length) writeJSON(STORAGE_KEYS.last, hist[0]);
          else { try { local.removeItem(STORAGE_KEYS.last); } catch (e) {} }
        }
        return safeDb(function () { return db.deleteParking(id); }).then(function () {
          return { last: store.loadLastLocal(), history: store.loadHistoryLocal() };
        });
      },

      addPhoto: function (photo) {
        return Promise.resolve(db.putPhoto(photo)).then(function () { return photo; });
      },
      listPhotos: function () {
        return safeDb(function () { return db.getAllPhotos(); }).then(function (list) {
          return Array.isArray(list) ? list : [];
        });
      },
      deletePhoto: function (id) {
        return safeDb(function () { return db.deletePhoto(id); });
      }
    };
    return store;
  }

  // ───────────────────────────── 내보내기 / 지도 ─────────────────────────────
  /** heading(도) → 쿼터니언 (기본 카메라 전방 (0,0,-1)을 해당 방향으로 회전, y-up) */
  function quaternionFromHeading(deg) {
    var r = normalizeHeading(deg) * Math.PI / 180;
    return { x: 0, y: round(-Math.sin(r / 2), 6), z: 0, w: round(Math.cos(r / 2), 6) };
  }

  /**
   * PC 3D 복원(COLMAP 등)용 poses 번들.
   *  opts = { photos, path, parking, origin, includeImages, now, hfovDeg }
   */
  function buildPosesBundle(opts) {
    opts = opts || {};
    var photos = opts.photos || [];
    var includeImages = !!opts.includeImages;
    var now = opts.now != null ? opts.now : Date.now();
    var hfovDeg = opts.hfovDeg || 65;

    var entries = [];
    for (var i = 0; i < photos.length; i++) {
      var p = photos[i];
      var w = p.width || 960;
      var h = p.height || Math.round(w * 9 / 16);
      var focalPx = (w / 2) / Math.tan(hfovDeg * Math.PI / 360);
      var dir = headingVector(p.heading || 0);
      var q = quaternionFromHeading(p.heading || 0);
      var e = {
        index: i + 1,
        id: p.id,
        file: p.id + ".jpg",
        timestamp: p.timestamp,
        isoTime: new Date(p.timestamp).toISOString(),
        source: p.source || "manual",
        note: p.note || "",
        pose: {
          x: round(p.pos.x, 4), y: round(p.pos.y || 0, 4), z: round(p.pos.z, 4),
          floor: p.floor,
          floorLabel: p.floorLabel || floorLabel(p.floor),
          heading: round(p.heading || 0, 2),
          lat: p.lat == null ? null : p.lat,
          lng: p.lng == null ? null : p.lng,
          accuracy: p.accuracy == null ? null : p.accuracy
        },
        lookDirection: { x: round(dir.dx, 6), y: 0, z: round(dir.dz, 6) },
        quaternion: q,
        camera: {
          model: "PINHOLE", width: w, height: h,
          fx: round(focalPx, 2), fy: round(focalPx, 2), cx: w / 2, cy: h / 2,
          hfovDeg: hfovDeg
        }
      };
      if (includeImages) e.imageDataUrl = p.dataUrl || null;
      entries.push(e);
    }

    var bundle = {
      app: APP_NAME,
      version: APP_VERSION,
      exportedAt: new Date(now).toISOString(),
      exportedAtMs: now,
      coordinateSystem: {
        units: "meters",
        x: "east",
        y: "up",
        z: "south",
        note: "북쪽은 -z. y는 층 높이(1F=0, 1개 층=" + FLOOR_HEIGHT + "m). x/z 원점은 최초 GPS 기준점(origin)."
      },
      origin: opts.origin ? { lat: opts.origin.lat, lng: opts.origin.lng } : null,
      floorHeight: FLOOR_HEIGHT,
      floors: FLOORS.map(function (f) { return { level: f.level, label: f.label, y: floorToY(f.level) }; }),
      parking: opts.parking ? compactRecord(opts.parking, 4000) : null,
      path: (opts.path || []).map(clonePoint),
      photoCount: entries.length,
      photos: entries
    };
    return bundle;
  }

  /** 야외 주차 시 지도 앱 바로 연결 링크 */
  function buildMapLinks(lat, lng, label) {
    if (!isNum(lat) || !isNum(lng)) return null;
    var name = encodeURIComponent(label || APP_NAME);
    return {
      kakao: "https://map.kakao.com/link/map/" + name + "," + lat + "," + lng,
      naver: "https://map.naver.com/p/?c=" + lng + "," + lat + ",18,0,0,0,dh",
      google: "https://www.google.com/maps/search/?api=1&query=" + lat + "," + lng
    };
  }

  /** 파일명용 타임스탬프 YYYYMMDD_HHmmss (로컬 시각) */
  function fileStamp(ms) {
    var d = new Date(ms || Date.now());
    function p2(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + "_" +
      p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
  }

  return {
    APP_NAME: APP_NAME,
    APP_VERSION: APP_VERSION,
    FLOOR_HEIGHT: FLOOR_HEIGHT,
    FLOORS: FLOORS,
    MAX_HISTORY: MAX_HISTORY,
    MAX_PATH_POINTS: MAX_PATH_POINTS,
    STORAGE_KEYS: STORAGE_KEYS,
    DEFAULT_FOV: DEFAULT_FOV,
    round: round,
    clamp: clamp,
    isNum: isNum,
    floorToY: floorToY,
    floorLabel: floorLabel,
    parseFloor: parseFloor,
    floorByLabel: floorByLabel,
    geoToLocal: geoToLocal,
    localToGeo: localToGeo,
    normalizeHeading: normalizeHeading,
    headingVector: headingVector,
    vectorHeading: vectorHeading,
    bearingDeg: bearingDeg,
    relativeAngle: relativeAngle,
    cardinal: cardinal,
    headingText: headingText,
    distance2D: distance2D,
    distance3D: distance3D,
    pathLength: pathLength,
    StepDetector: StepDetector,
    computeCamera: computeCamera,
    projectPoint: projectPoint,
    computeBounds: computeBounds,
    frustumRays: frustumRays,
    pickPhoto: pickPhoto,
    downsamplePath: downsamplePath,
    compactRecord: compactRecord,
    createMemoryStorage: createMemoryStorage,
    createMemoryDB: createMemoryDB,
    createStore: createStore,
    quaternionFromHeading: quaternionFromHeading,
    buildPosesBundle: buildPosesBundle,
    buildMapLinks: buildMapLinks,
    fileStamp: fileStamp,
    cloneJSON: cloneJSON,
    clonePoint: clonePoint
  };
});
