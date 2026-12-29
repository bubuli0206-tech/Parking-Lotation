/*!
 * viewer3d.js — Parking Lotation 3D 공간 뷰어 (순수 Canvas 2D 3D 투영 엔진)
 *
 *  - 외부 라이브러리/WebGL 없이 Canvas 2D + 원근 투영으로 60fps 렌더
 *  - 드래그 궤도 회전, 핀치/휠/버튼 줌, 탑뷰/입체뷰 전환
 *  - 층별 바닥 그리드, 차로 이동 경로 3D 라인, 사진 위치 + 카메라 프러스텀,
 *    마지막 주차 위치 자동차 마커 + 맥동 링
 *  - 사진 핀 탭 픽킹 → onPhotoPick(photo, index)
 */
(function (global) {
  "use strict";

  var Core = global.ParkingCore;
  if (!Core && typeof require === "function") {
    try { Core = require("./core.js"); } catch (e) { /* noop */ }
  }

  var COLORS = {
    grid: "64, 196, 180",
    gridActive: "45, 212, 191",
    path: "34, 211, 238",
    photo: "16, 185, 129",
    photoSel: "34, 211, 238",
    parking: "251, 191, 36",
    current: "56, 189, 248",
    text: "148, 197, 204"
  };

  function roundRect(ctx, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function Viewer3D(canvas, opts) {
    opts = opts || {};
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.camera = {
      yaw: -0.72, pitch: 0.58, dist: 42,
      target: { x: 0, y: 0, z: 0 },
      fov: Core ? Core.DEFAULT_FOV : (50 * Math.PI / 180)
    };
    this.scene = { path: [], photos: [], parking: null, floorLevel: 1 };
    this.active = false;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.selectedPhotoId = null;
    this.onPhotoPick = opts.onPhotoPick || function () {};
    this.onParkingPick = opts.onParkingPick || function () {};
    this.raf = null;
    this._pointers = {};
    this._drag = null;
    this._pinch = null;
    this._bindEvents();
  }

  Viewer3D.prototype.setScene = function (scene) {
    this.scene = {
      path: (scene && scene.path) || [],
      photos: (scene && scene.photos) || [],
      parking: (scene && scene.parking) || null,
      floorLevel: scene && scene.floorLevel != null ? scene.floorLevel : 1
    };
  };

  Viewer3D.prototype.setSelectedPhoto = function (id) {
    this.selectedPhotoId = id || null;
  };

  Viewer3D.prototype._collectPoints = function () {
    var pts = [];
    var p = this.scene.path || [], i;
    for (i = 0; i < p.length; i++) pts.push(p[i]);
    var ph = this.scene.photos || [];
    for (i = 0; i < ph.length; i++) pts.push(ph[i].pos);
    if (this.scene.parking && this.scene.parking.pos) pts.push(this.scene.parking.pos);
    if (!pts.length) pts.push({ x: 0, y: 0, z: 0 });
    return pts;
  };

  Viewer3D.prototype._sceneExtent = function () {
    var b = Core.computeBounds(this._collectPoints());
    var half = Math.max(b.radius + 8, 20);
    return Math.ceil(half / 8) * 8;
  };

  /** 탑뷰 / 입체뷰 / 맞춤 */
  Viewer3D.prototype.fit = function (mode) {
    if (!Core) return;
    var pts = this._collectPoints();
    var b = Core.computeBounds(pts);
    this.camera.target = { x: b.center.x, y: b.center.y, z: b.center.z };
    var halfTan = Math.tan(this.camera.fov / 2);
    var base = (b.radius * 1.45) / halfTan;
    if (mode === "top") {
      this.camera.yaw = 0;
      this.camera.pitch = 1.545;
      this.camera.dist = Core.clamp(base * 1.1, 10, 320);
    } else {
      this.camera.yaw = -0.72;
      this.camera.pitch = 0.58;
      this.camera.dist = Core.clamp(base * 1.05, 14, 320);
    }
  };

  Viewer3D.prototype.orbitBy = function (dx, dy) {
    this.camera.yaw += dx * 0.0055;
    this.camera.pitch = Core.clamp(this.camera.pitch + dy * 0.005, 0.04, 1.545);
  };

  Viewer3D.prototype.zoomBy = function (factor) {
    this.camera.dist = Core.clamp(this.camera.dist * factor, 2, 360);
  };

  // ───────────────────────────── 입력 이벤트 ─────────────────────────────
  Viewer3D.prototype._bindEvents = function () {
    var self = this;
    var c = this.canvas;

    function localPos(e) {
      var r = c.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    function pointerCount() { return Object.keys(self._pointers).length; }
    function pinchDistance() {
      var ids = Object.keys(self._pointers);
      if (ids.length < 2) return 0;
      var a = self._pointers[ids[0]], b = self._pointers[ids[1]];
      return Math.hypot(a.x - b.x, a.y - b.y);
    }

    c.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      try { c.setPointerCapture(e.pointerId); } catch (err) {}
      var pt = localPos(e);
      self._pointers[e.pointerId] = pt;
      if (pointerCount() === 1) {
        self._drag = { x: pt.x, y: pt.y, startX: pt.x, startY: pt.y, moved: 0, t: Date.now() };
      } else if (pointerCount() === 2) {
        self._pinch = pinchDistance();
        if (self._drag) self._drag.moved = 999;
      }
    });

    c.addEventListener("pointermove", function (e) {
      if (!self._pointers[e.pointerId]) return;
      var pt = localPos(e);
      var prev = self._pointers[e.pointerId];
      self._pointers[e.pointerId] = pt;

      if (pointerCount() >= 2) {
        var d = pinchDistance();
        if (self._pinch > 0 && d > 0) self.zoomBy(self._pinch / d);
        self._pinch = d;
        // 두 손가락 가운데 이동은 회전
        self.orbitBy((pt.x - prev.x) * 0.5, (pt.y - prev.y) * 0.5);
        return;
      }
      if (self._drag) {
        var dx = pt.x - self._drag.x;
        var dy = pt.y - self._drag.y;
        self._drag.x = pt.x; self._drag.y = pt.y;
        self._drag.moved += Math.abs(dx) + Math.abs(dy);
        self.orbitBy(dx, dy * -1); // 아래로 끌면 시점이 올라감
      }
    });

    function endPointer(e) {
      var pt = self._pointers[e.pointerId];
      delete self._pointers[e.pointerId];
      if (pointerCount() < 2) self._pinch = null;
      if (pointerCount() === 0 && self._drag) {
        var drag = self._drag;
        self._drag = null;
        var dt = Date.now() - drag.t;
        if (drag.moved < 9 && dt < 600 && pt) self._handleTap(pt.x, pt.y);
      }
    }
    c.addEventListener("pointerup", endPointer);
    c.addEventListener("pointercancel", endPointer);

    c.addEventListener("wheel", function (e) {
      e.preventDefault();
      self.zoomBy(e.deltaY > 0 ? 1.12 : 0.89);
    }, { passive: false });

    c.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  };

  Viewer3D.prototype._handleTap = function (x, y) {
    if (!Core) return;
    var vp = { width: this.width || this.canvas.clientWidth, height: this.height || this.canvas.clientHeight };
    var photos = this.scene.photos || [];
    var hit = Core.pickPhoto(photos, { x: x, y: y }, this.camera, vp, 30);
    if (hit) {
      this.setSelectedPhoto(hit.id);
      this.onPhotoPick(photos[hit.index], hit.index);
      return;
    }
    var parking = this.scene.parking;
    if (parking) {
      var pr = Core.projectPoint(parking.pos, this.camera, vp);
      if (pr.visible && Math.hypot(pr.sx - x, pr.sy - y) <= 38) {
        this.onParkingPick(parking);
      }
    }
  };

  // ───────────────────────────── 렌더 루프 ─────────────────────────────
  Viewer3D.prototype.start = function () {
    if (this.active) return;
    this.active = true;
    var self = this;
    var step = function (ts) {
      if (!self.active) return;
      self.render(ts);
      self.raf = global.requestAnimationFrame(step);
    };
    this.raf = global.requestAnimationFrame(step);
  };

  Viewer3D.prototype.stop = function () {
    this.active = false;
    if (this.raf != null) {
      try { global.cancelAnimationFrame(this.raf); } catch (e) {}
    }
    this.raf = null;
  };

  Viewer3D.prototype.resize = function () {
    var w = Math.round(this.canvas.clientWidth || this.canvas.getBoundingClientRect().width || 0);
    var h = Math.round(this.canvas.clientHeight || this.canvas.getBoundingClientRect().height || 0);
    if (!w || !h) return false;
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    if (this.width !== w || this.height !== h || this.dpr !== dpr) {
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    return true;
  };

  Viewer3D.prototype.render = function (now) {
    if (!Core || !this.ctx) return;
    if (!this.resize()) return;
    var ctx = this.ctx;
    var w = this.width, h = this.height;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // 배경: 어두운 HUD 그라데이션
    var bg = ctx.createRadialGradient(w * 0.5, h * 0.42, 10, w * 0.5, h * 0.55, Math.max(w, h) * 0.8);
    bg.addColorStop(0, "#122029");
    bg.addColorStop(0.55, "#0c141a");
    bg.addColorStop(1, "#070b0f");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    var cam = this.camera;
    var vp = { width: w, height: h };
    var t = now || 0;

    this._drawFloors(ctx, cam, vp);
    this._drawPath(ctx, cam, vp);
    this._drawItems(ctx, cam, vp, t);
  };

  Viewer3D.prototype._drawFloors = function (ctx, cam, vp) {
    var extent = this._sceneExtent();
    var cx = cam.target.x, cz = cam.target.z;
    // 4m 격자를 타깃 중심에 맞춰 정렬
    var minX = Math.floor((cx - extent) / 4) * 4;
    var maxX = Math.ceil((cx + extent) / 4) * 4;
    var minZ = Math.floor((cz - extent) / 4) * 4;
    var maxZ = Math.ceil((cz + extent) / 4) * 4;
    var step = 4;

    // 데이터가 있는 층 집합
    var used = {};
    used[this.scene.floorLevel] = true;
    var i, p;
    var path = this.scene.path || [];
    for (i = 0; i < path.length; i++) if (path[i].floor != null) used[path[i].floor] = true;
    var photos = this.scene.photos || [];
    for (i = 0; i < photos.length; i++) if (photos[i].floor != null) used[photos[i].floor] = true;
    if (this.scene.parking && this.scene.parking.floor != null) used[this.scene.parking.floor] = true;

    var ctx2 = ctx;
    for (var f = 0; f < Core.FLOORS.length; f++) {
      var fl = Core.FLOORS[f];
      var y = Core.floorToY(fl.level);
      var isActive = fl.level === this.scene.floorLevel;
      var alpha = isActive ? 0.26 : (used[fl.level] ? 0.15 : 0.055);
      var majorAlpha = alpha * 1.7;
      // 데이터가 없고 활성 층도 아닌 층은 8m 간격으로 성기게 그려 모바일 60fps 부담을 줄인다
      var floorStep = (isActive || used[fl.level]) ? step : step * 2;

      ctx2.lineWidth = 1;
      // z 방향 선 (x 고정)
      for (var x = minX; x <= maxX; x += floorStep) {
        var isMajor = (Math.round(x) % 20 === 0);
        ctx2.strokeStyle = "rgba(" + (isActive ? COLORS.gridActive : COLORS.grid) + "," + (isMajor ? majorAlpha : alpha) + ")";
        var a = Core.projectPoint({ x: x, y: y, z: minZ }, cam, vp);
        var b = Core.projectPoint({ x: x, y: y, z: maxZ }, cam, vp);
        if (!a.visible || !b.visible) continue;
        ctx2.beginPath(); ctx2.moveTo(a.sx, a.sy); ctx2.lineTo(b.sx, b.sy); ctx2.stroke();
      }
      // x 방향 선 (z 고정)
      for (var z = minZ; z <= maxZ; z += floorStep) {
        var majorZ = (Math.round(z) % 20 === 0);
        ctx2.strokeStyle = "rgba(" + (isActive ? COLORS.gridActive : COLORS.grid) + "," + (majorZ ? majorAlpha : alpha) + ")";
        var a2 = Core.projectPoint({ x: minX, y: y, z: z }, cam, vp);
        var b2 = Core.projectPoint({ x: maxX, y: y, z: z }, cam, vp);
        if (!a2.visible || !b2.visible) continue;
        ctx2.beginPath(); ctx2.moveTo(a2.sx, a2.sy); ctx2.lineTo(b2.sx, b2.sy); ctx2.stroke();
      }

      // 층 라벨 (그리드 모서리)
      var lp = Core.projectPoint({ x: minX, y: y, z: maxZ }, cam, vp);
      if (lp.visible) {
        ctx2.font = (isActive ? "700 " : "500 ") + "11px system-ui, -apple-system, sans-serif";
        ctx2.fillStyle = isActive ? "rgba(94, 234, 212, 0.95)" : ("rgba(" + COLORS.text + "," + (used[fl.level] ? 0.72 : 0.38) + ")");
        ctx2.textAlign = "left";
        ctx2.textBaseline = "bottom";
        ctx2.fillText(fl.label, lp.sx + 5, lp.sy - 3);
      }
    }
  };

  Viewer3D.prototype._drawPath = function (ctx, cam, vp) {
    var path = this.scene.path || [];
    if (path.length < 2) return;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.shadowColor = "rgba(34, 211, 238, 0.65)";
    ctx.shadowBlur = 8;
    ctx.strokeStyle = "rgba(" + COLORS.path + ", 0.92)";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    var started = false;
    var prev = null;
    for (var i = 0; i < path.length; i++) {
      var pr = Core.projectPoint(path[i], cam, vp);
      if (!pr.visible) { started = false; prev = null; continue; }
      if (!started) { ctx.moveTo(pr.sx, pr.sy); started = true; }
      else {
        // 너무 먼 거리 점프는 선으로 잇기
        if (prev && Math.hypot(pr.sx - prev.sx, pr.sy - prev.sy) < 4000) ctx.lineTo(pr.sx, pr.sy);
        else ctx.moveTo(pr.sx, pr.sy);
      }
      prev = pr;
    }
    ctx.stroke();
    ctx.restore();

    // 현재 위치(경로 끝) 점
    var last = path[path.length - 1];
    var lp = Core.projectPoint(last, cam, vp);
    if (lp.visible) {
      ctx.beginPath();
      ctx.arc(lp.sx, lp.sy, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(" + COLORS.current + ", 0.95)";
      ctx.shadowColor = "rgba(56, 189, 248, 0.9)";
      ctx.shadowBlur = 10;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "#0b141a";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  };

  Viewer3D.prototype._drawItems = function (ctx, cam, vp, t) {
    var items = [];
    var photos = this.scene.photos || [];
    var i, pr;
    for (i = 0; i < photos.length; i++) {
      pr = Core.projectPoint(photos[i].pos, cam, vp);
      if (pr.visible) items.push({ type: "photo", index: i, photo: photos[i], pr: pr });
    }
    var parking = this.scene.parking;
    if (parking && parking.pos) {
      pr = Core.projectPoint(parking.pos, cam, vp);
      if (pr.visible) items.push({ type: "parking", parking: parking, pr: pr });
    }
    items.sort(function (a, b) { return b.pr.depth - a.pr.depth; });

    for (i = 0; i < items.length; i++) {
      if (items[i].type === "parking") this._drawParking(ctx, cam, vp, items[i].parking, items[i].pr, t);
      else this._drawPhoto(ctx, cam, vp, items[i].photo, items[i].pr, items[i].index);
    }
  };

  Viewer3D.prototype._drawPhoto = function (ctx, cam, vp, photo, pr, index) {
    var selected = photo.id === this.selectedPhotoId;
    var color = selected ? COLORS.photoSel : COLORS.photo;
    var rays = Core.frustumRays(photo, { length: 1.7 });

    var apex = pr;
    var corners = [];
    var c, k;
    for (k = 0; k < rays.corners.length; k++) {
      corners.push(Core.projectPoint(rays.corners[k], cam, vp));
    }

    ctx.save();
    // 프러스텀 광선
    ctx.strokeStyle = "rgba(" + color + "," + (selected ? 0.95 : 0.55) + ")";
    ctx.lineWidth = selected ? 1.5 : 1.1;
    for (k = 0; k < corners.length; k++) {
      c = corners[k];
      if (!c.visible) continue;
      ctx.beginPath(); ctx.moveTo(apex.sx, apex.sy); ctx.lineTo(c.sx, c.sy); ctx.stroke();
    }
    // 정면 사각형
    ctx.beginPath();
    var started = false;
    for (k = 0; k < 4; k++) {
      c = corners[k];
      if (!c.visible) { started = false; continue; }
      if (!started) { ctx.moveTo(c.sx, c.sy); started = true; }
      else ctx.lineTo(c.sx, c.sy);
    }
    if (started && corners[0] && corners[0].visible) ctx.closePath();
    ctx.strokeStyle = "rgba(" + color + "," + (selected ? 0.85 : 0.42) + ")";
    ctx.lineWidth = 1;
    ctx.stroke();

    // 시선 방향 중심선 (점선)
    var fEnd = Core.projectPoint(rays.forwardEnd, cam, vp);
    if (fEnd.visible) {
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(apex.sx, apex.sy); ctx.lineTo(fEnd.sx, fEnd.sy); ctx.stroke();
      ctx.setLineDash([]);
    }

    // 핀
    if (selected) {
      ctx.beginPath();
      ctx.arc(pr.sx, pr.sy, 13, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(" + COLORS.photoSel + ", 0.9)";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(pr.sx, pr.sy, 8, 0, Math.PI * 2);
    ctx.fillStyle = "#0b141a";
    ctx.fill();
    ctx.strokeStyle = "rgba(" + color + ", 0.95)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "rgba(209, 250, 229, 0.95)";
    ctx.font = "700 9px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(index + 1), pr.sx, pr.sy + 0.5);
    ctx.restore();
  };

  Viewer3D.prototype._drawParking = function (ctx, cam, vp, parking, pr, t) {
    var y = parking.pos.y;
    var pulse = (Math.sin((t || 0) / 320) + 1) / 2; // 0..1
    var i, p;

    ctx.save();
    // 바닥 맥동 링 (두 겹)
    for (var ring = 0; ring < 2; ring++) {
      var phase = (pulse + ring * 0.5) % 1;
      var radius = 1.2 + phase * 2.4;
      ctx.beginPath();
      var started = false;
      for (i = 0; i <= 36; i++) {
        var ang = i / 36 * Math.PI * 2;
        p = Core.projectPoint({ x: parking.pos.x + Math.cos(ang) * radius, y: y, z: parking.pos.z + Math.sin(ang) * radius }, cam, vp);
        if (!p.visible) { started = false; continue; }
        if (!started) { ctx.moveTo(p.sx, p.sy); started = true; }
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.strokeStyle = "rgba(" + COLORS.parking + "," + (0.65 * (1 - phase) + 0.15) + ")";
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // 수직 빔
    var top = Core.projectPoint({ x: parking.pos.x, y: y + 4.2, z: parking.pos.z }, cam, vp);
    if (top.visible) {
      var grad = ctx.createLinearGradient(pr.sx, pr.sy, top.sx, top.sy);
      grad.addColorStop(0, "rgba(251, 191, 36, 0.85)");
      grad.addColorStop(1, "rgba(251, 191, 36, 0)");
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(pr.sx, pr.sy); ctx.lineTo(top.sx, top.sy); ctx.stroke();
      ctx.setLineDash([]);
    }

    // 자동차 아이콘 (탑뷰)
    var scale = Core.clamp(pr.scale, 0.6, 2.2);
    var carW = 13 * scale, carH = 22 * scale;
    var x = pr.sx - carW / 2, yTop = pr.sy - carH / 2;

    // 그림자
    ctx.beginPath();
    ctx.ellipse(pr.sx, pr.sy + carH * 0.36, carW * 0.72, carH * 0.26, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fill();

    // 바퀴 4개
    ctx.fillStyle = "#0a0f14";
    var wheelW = carW * 0.18, wheelH = carH * 0.2;
    roundRect(ctx, x - wheelW * 0.55, yTop + carH * 0.16, wheelW, wheelH, 2); ctx.fill();
    roundRect(ctx, x + carW - wheelW * 0.45, yTop + carH * 0.16, wheelW, wheelH, 2); ctx.fill();
    roundRect(ctx, x - wheelW * 0.55, yTop + carH * 0.64, wheelW, wheelH, 2); ctx.fill();
    roundRect(ctx, x + carW - wheelW * 0.45, yTop + carH * 0.64, wheelW, wheelH, 2); ctx.fill();

    // 차체
    ctx.shadowColor = "rgba(251, 191, 36, 0.8)";
    ctx.shadowBlur = 14;
    roundRect(ctx, x, yTop, carW, carH, Math.max(3, carW * 0.3));
    var bodyGrad = ctx.createLinearGradient(x, yTop, x + carW, yTop + carH);
    bodyGrad.addColorStop(0, "#fde68a");
    bodyGrad.addColorStop(0.5, "#fbbf24");
    bodyGrad.addColorStop(1, "#f59e0b");
    ctx.fillStyle = bodyGrad;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(120, 53, 15, 0.9)";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 앞유리 / 뒷유리
    ctx.fillStyle = "rgba(15, 23, 30, 0.8)";
    roundRect(ctx, x + carW * 0.14, yTop + carH * 0.15, carW * 0.72, carH * 0.18, 2); ctx.fill();
    roundRect(ctx, x + carW * 0.14, yTop + carH * 0.68, carW * 0.72, carH * 0.15, 2); ctx.fill();
    // 지붕
    ctx.fillStyle = "rgba(255, 251, 235, 0.35)";
    roundRect(ctx, x + carW * 0.2, yTop + carH * 0.36, carW * 0.6, carH * 0.3, 2); ctx.fill();

    // P 배지
    var badgeY = yTop - 16 * Math.max(0.85, scale);
    ctx.beginPath();
    ctx.arc(pr.sx, badgeY, 10 * Math.max(0.85, Math.min(scale, 1.3)), 0, Math.PI * 2);
    ctx.fillStyle = "#fbbf24";
    ctx.fill();
    ctx.strokeStyle = "#0b141a";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "#1c1206";
    ctx.font = "800 11px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("P", pr.sx, badgeY + 0.5);

    // 라벨
    ctx.font = "700 10px system-ui, -apple-system, sans-serif";
    var label = "주차 위치";
    var tw = ctx.measureText(label).width;
    roundRect(ctx, pr.sx - tw / 2 - 6, badgeY - 28, tw + 12, 15, 7);
    ctx.fillStyle = "rgba(15, 23, 30, 0.82)";
    ctx.fill();
    ctx.fillStyle = "#fde68a";
    ctx.fillText(label, pr.sx, badgeY - 20);
    ctx.restore();
  };

  global.Viewer3D = Viewer3D;
  if (typeof module !== "undefined" && module.exports) module.exports = Viewer3D;
})(typeof globalThis !== "undefined" ? globalThis : this);
