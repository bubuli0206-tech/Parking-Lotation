#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PWA 정적 자산 검증: 아이콘 크기·manifest·Service Worker 캐시 목록·외부 CDN 부재.

    python3 tests/test_assets.py
"""
import json
import os
import re
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))

checked = 0
failed = []


def check(cond, msg):
    global checked
    checked += 1
    if cond:
        print("  ✓ " + msg)
    else:
        print("  ✗ " + msg)
        failed.append(msg)


def read(path):
    with open(os.path.join(ROOT, path), "r", encoding="utf-8") as f:
        return f.read()


def main():
    print("■ 파일 존재")
    required = [
        "index.html", "styles.css", "app.js", "js/core.js", "js/viewer3d.js",
        "manifest.webmanifest", "sw.js", "README.md", ".nojekyll",
        "icons/icon-192.png", "icons/icon-512.png",
        "icons/icon-maskable-512.png", "icons/apple-touch-icon.png",
        "tests/test_app.js", "tests/run_tests.py", "tests/test_ui.js", "tests/run_ui_test.py",
        "tests/test_assets.py", "tools/make_icons.py",
    ]
    for f in required:
        check(os.path.isfile(os.path.join(ROOT, f)), f + " 존재")

    print("\n■ 아이콘 이미지 크기 (Pillow)")
    sizes = {
        "icons/icon-192.png": (192, 192),
        "icons/icon-512.png": (512, 512),
        "icons/icon-maskable-512.png": (512, 512),
        "icons/apple-touch-icon.png": (180, 180),
    }
    for path, expect in sizes.items():
        try:
            im = Image.open(os.path.join(ROOT, path))
            check(im.size == expect, "%s 크기 %s (실제 %s)" % (path, expect, im.size))
            check(im.format == "PNG", "%s PNG 형식" % path)
        except Exception as e:  # noqa: BLE001
            check(False, "%s 를 열 수 없음: %s" % (path, e))

    print("\n■ manifest.webmanifest")
    mf = json.loads(read("manifest.webmanifest"))
    check(mf.get("name") == "Parking Lotation", "name = Parking Lotation")
    check(mf.get("short_name") == "Parking Lotation", "short_name = Parking Lotation")
    check(mf.get("display") == "standalone", "display = standalone")
    check(mf.get("start_url") == "./", "start_url = ./")
    check(mf.get("theme_color") == "#0f1419", "theme_color = #0f1419")
    check(mf.get("background_color") == "#0f1419", "background_color = #0f1419")
    for ic in mf.get("icons", []):
        src = ic["src"].lstrip("./")
        target = os.path.join(ROOT, src)
        check(os.path.isfile(target), "manifest 아이콘 파일 존재: " + ic["src"])
        if os.path.isfile(target):
            w, h = Image.open(target).size
            check("%dx%d" % (w, h) == ic["sizes"], "%s 크기 선언(%s)과 실제(%dx%d) 일치" % (ic["src"], ic["sizes"], w, h))
    check(any(ic.get("purpose") == "maskable" for ic in mf.get("icons", [])), "maskable 아이콘 포함")

    print("\n■ sw.js 캐시")
    sw = read("sw.js")
    check('CACHE_NAME = "parking-lotation-v1"' in sw, "CACHE_NAME = parking-lotation-v1")
    m = re.search(r"CORE_ASSETS\s*=\s*\[(.*?)\]", sw, re.S)
    check(m is not None, "CORE_ASSETS 배열 존재")
    if m:
        assets = re.findall(r'"([^"]+)"', m.group(1))
        check(len(assets) >= 10, "프리캐시 자산 %d개" % len(assets))
        for a in assets:
            rel = a.lstrip("./")
            if rel == "":
                # "./" → index.html 과 동일
                check(os.path.isfile(os.path.join(ROOT, "index.html")), '프리캐시 "./" → index.html 존재')
            else:
                check(os.path.isfile(os.path.join(ROOT, rel)), "프리캐시 " + a + " 파일 존재")

    print("\n■ index.html")
    html = read("index.html")
    check("<title>Parking Lotation</title>" in html, "<title>Parking Lotation</title>")
    check("<h1>Parking Lotation</h1>" in html, "헤더 h1 Parking Lotation")
    check('rel="manifest" href="./manifest.webmanifest"' in html, "manifest 링크")
    check('href="./styles.css"' in html, "styles.css 링크")
    for js in ["./js/core.js", "./js/viewer3d.js", "./app.js"]:
        check('src="%s"' % js in html, "스크립트 " + js)
    for ref in ["./styles.css", "./js/core.js", "./js/viewer3d.js", "./app.js", "./manifest.webmanifest"]:
        check(os.path.isfile(os.path.join(ROOT, ref.lstrip("./"))), "참조 파일 존재 " + ref)
    check(not re.search(r"<script[^>]+src=[\"']https?:", html, re.I), "외부 스크립트(CDN) 없음")
    check(not re.search(r"<link[^>]+href=[\"']https?:", html, re.I), "외부 링크/폰트 없음")
    check(not re.search(r"fonts\.googleapis|fonts\.gstatic|cdn\.|unpkg\.|jsdelivr", html + read("styles.css"), re.I), "CDN·외부 폰트 참조 없음")

    print("\n■ 오프라인 동작 관련")
    core = read("js/core.js")
    viewer = read("js/viewer3d.js")
    check("fetch(" not in core and "XMLHttpRequest" not in core, "core.js 네트워크 요청 없음")
    check("http" not in viewer, "viewer3d.js 외부 URL 없음")
    app = read("app.js")
    check("https://" not in app, "app.js 외부 URL 없음 (지도 링크는 core.js 에서 문자열로 생성)")
    # 지도 링크는 사용자가 누를 때만 열리는 외부 링크
    check("https://map.kakao.com" in core and "https://map.naver.com" in core and "https://www.google.com/maps" in core, "지도 앱 링크 3종 포함")

    print("\n══════════════════════════════════")
    print("총 %d개 검사 · 실패 %d" % (checked, len(failed)))
    if failed:
        for f in failed:
            print("  - " + f)
        print("❌ 자산 검사 실패")
        sys.exit(1)
    print("✅ 자산 검사 전체 통과")


if __name__ == "__main__":
    main()
