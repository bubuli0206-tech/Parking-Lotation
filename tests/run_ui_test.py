#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""tests/test_ui.js (UI 스모크 테스트)를 QuickJS 로 실행한다.

    python3 tests/run_ui_test.py
"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))


def read(path):
    with open(os.path.join(ROOT, path), "r", encoding="utf-8") as f:
        return f.read()


def main():
    try:
        import quickjs  # type: ignore
    except Exception:
        print("[run_ui_test] python quickjs 패키지가 없어 Node 로 실행합니다.")
        sys.exit(subprocess.call(["node", os.path.join(HERE, "test_ui.js")]))

    sources = {
        "index.html": read("index.html"),
        "styles.css": read("styles.css"),
        "app.js": read("app.js"),
        "js/core.js": read("js/core.js"),
        "js/viewer3d.js": read("js/viewer3d.js"),
        "sw.js": read("sw.js"),
        "manifest.webmanifest": read("manifest.webmanifest"),
    }
    test_src = read("tests/test_ui.js")

    ctx = quickjs.Context()
    ctx.set_memory_limit(256 * 1024 * 1024)
    ctx.set_max_stack_size(8 * 1024 * 1024)
    ctx.eval(
        """
        globalThis.__logs = [];
        globalThis.console = {
          log: function () {
            var a = [];
            for (var i = 0; i < arguments.length; i++) a.push(String(arguments[i]));
            globalThis.__logs.push(a.join(' '));
          },
          warn: function () {},
          error: function () { globalThis.log.apply(null, arguments); }
        };
        """
    )
    ctx.eval("globalThis.__SOURCES__ = " + json.dumps(sources))
    ctx.eval(test_src)

    steps = 0
    while steps < 200000:
        steps += 1
        try:
            job = ctx.execute_pending_job()
        except Exception as e:  # noqa: BLE001
            print("[run_ui_test] 비동기 작업 오류:", e)
            break
        if not job:
            break

    logs = json.loads(ctx.eval("JSON.stringify(globalThis.__logs || [])"))
    for line in logs:
        print(line)

    try:
        result = json.loads(ctx.eval("JSON.stringify(globalThis.__UI_TEST_RESULT__ || null)"))
    except Exception as e:  # noqa: BLE001
        print("[run_ui_test] 결과를 읽지 못했습니다:", e)
        sys.exit(1)
    if not result or not result.get("ok"):
        sys.exit(1)
    sys.exit(0)


if __name__ == "__main__":
    main()
