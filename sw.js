/*!
 * sw.js — Parking Lotation PWA Service Worker (오프라인 캐시)
 *
 *  - 앱 셸(HTML/CSS/JS/아이콘)을 모두 로컬 캐시에 저장 → 외부 CDN 없이 오프라인 동작
 *  - 탐색(navigate): 네트워크 우선 → 실패 시 캐시된 index.html
 *  - 같은 출처 정적 파일: 캐시 우선 + 백그라운드 갱신(stale-while-revalidate)
 *  - GitHub Pages /<repo>/ 서브패스에서도 동작하도록 상대 경로(./) 사용
 */
"use strict";

var CACHE_NAME = "parking-lotation-v1";

var CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./js/core.js",
  "./js/viewer3d.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function (cache) { return cache.addAll(CORE_ASSETS); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.map(function (key) {
          if (key !== CACHE_NAME) return caches.delete(key);
          return Promise.resolve();
        }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("message", function (event) {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;

  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  // 1) 페이지 탐색: 네트워크 우선 → 오프라인 시 캐시 index.html
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            caches.open(CACHE_NAME).then(function (cache) { cache.put("./index.html", copy); });
          }
          return res;
        })
        .catch(function () {
          return caches.match("./index.html", { ignoreSearch: true }).then(function (cached) {
            return cached || caches.match("./");
          });
        })
    );
    return;
  }

  // 2) 같은 출처 정적 자원: 캐시 우선 + 백그라운드 갱신
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then(function (cached) {
        var network = fetch(req).then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); });
          }
          return res;
        }).catch(function () { return cached; });
        return cached || network;
      })
    );
  }
  // 3) 외부 요청(지도 앱 링크 등)은 브라우저 기본 동작에 맡긴다.
});
