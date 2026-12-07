import http.cookiejar
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(os.environ.get("VERIFY_PORT", "3111"))
PY_PORT = int(os.environ.get("VERIFY_PYTHON_PORT", "8111"))
BASE = f"http://127.0.0.1:{PORT}"

results = []


def fresh_opener() -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
    )


opener = fresh_opener()


def record(name: str, ok: bool, detail: str) -> None:
    results.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")


def call(method: str, path: str, body=None, timeout: int = 30):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(
        BASE + path,
        data=data,
        method=method,
        headers={"Content-Type": "application/json"} if data else {},
    )
    try:
        with opener.open(req, timeout=timeout) as resp:
            raw = resp.read()
            return resp.status, resp.headers.get("Content-Type", ""), raw
    except urllib.error.HTTPError as exc:
        return exc.code, exc.headers.get("Content-Type", ""), exc.read()


def as_json(raw: bytes):
    return json.loads(raw.decode("utf-8"))


def run(cmd: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd, cwd=ROOT, shell=True, capture_output=True, text=True,
        encoding="utf-8", errors="replace",
    )


def wait_ready(proc: subprocess.Popen, seconds: int = 45) -> bool:
    deadline = time.time() + seconds
    while time.time() < deadline:
        if proc.poll() is not None:
            return False
        try:
            with opener.open(BASE + "/api/health", timeout=2) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.5)
    return False


def stop(proc: subprocess.Popen) -> None:
    if proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(f"taskkill /F /T /PID {proc.pid}", shell=True, capture_output=True)
    else:
        proc.terminate()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()


def main() -> int:
    global opener
    npx = shutil.which("npx") or "npx"
    tsc = run(f'"{npx}" tsc --noEmit')
    record("tsc --noEmit", tsc.returncode == 0, f"exit={tsc.returncode} {tsc.stdout[-200:]}{tsc.stderr[-200:]}")

    unit = run(f'"{sys.executable}" backend/test_core.py')
    tail = (unit.stderr or unit.stdout).strip().splitlines()[-1:] or [""]
    record("backend/test_core.py", unit.returncode == 0, f"exit={unit.returncode} {tail[0]}")

    if tsc.returncode != 0 or unit.returncode != 0:
        print("\n先修好上面失败的检查,再跑端到端验证。")
        return 1

    env = dict(os.environ)
    env.update(
        {
            "PORT": str(PORT),
            "PYTHON_BACKEND_PORT": str(PY_PORT),
            "PYTHON_BIN": sys.executable,
            "TRADING_DB_PATH": os.path.join(tempfile.mkdtemp(prefix="aurum-verify-"), "verify.db"),
            "GATE_FILE": os.path.join(tempfile.mkdtemp(prefix="aurum-gate-"), ".access.json"),
            "DISABLE_HMR": "true",
        }
    )
    env.pop("NODE_ENV", None)
    proc = subprocess.Popen(
        f'"{npx}" tsx server.ts', cwd=ROOT, shell=True, env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        encoding="utf-8", errors="replace",
    )
    try:
        if not wait_ready(proc):
            out = proc.stdout.read() if proc.stdout else ""
            record("gateway 启动", False, out[-400:])
            return 1
        record("gateway 启动", True, f"{BASE}")

        code, _, raw = call("GET", "/api/health")
        record("GET /api/health 状态码", code == 200, f"expect=200 got={code}")

        code, ctype, _ = call("GET", "/")
        record("GET / 页面入口", code == 200 and "text/html" in ctype, f"expect=200 html got={code} {ctype}")

        snapshot = as_json(call("GET", "/api/snapshot")[2])
        original_rr = snapshot["risk"]["min_risk_reward"]
        code, _, _ = call("PUT", "/api/settings/risk", {"min_risk_reward": 2.25})
        after = as_json(call("GET", "/api/snapshot")[2])["risk"]["min_risk_reward"]
        record("PUT /api/settings/risk 写入回查", code == 200 and after == 2.25, f"expect=200/2.25 got={code}/{after}")
        call("PUT", "/api/settings/risk", {"min_risk_reward": original_rr})
        restored = as_json(call("GET", "/api/snapshot")[2])["risk"]["min_risk_reward"]
        record("风控参数还原", restored == original_rr, f"expect={original_rr} got={restored}")

        code, _, raw = call("POST", "/api/engine/trigger", {}, timeout=90)
        sig_id = as_json(raw).get("signal", {}).get("id") if code == 200 else None
        signals = as_json(call("GET", "/api/snapshot")[2])["signals"]
        persisted = bool(sig_id) and any(s["id"] == sig_id for s in signals)
        record("POST /api/engine/trigger 信号落库", code == 200 and persisted, f"expect=200+persisted got={code} signal={sig_id}")

        code, _, _ = call("GET", "/api/does-not-exist")
        record("GET 未知接口 状态码", code == 404, f"expect=404 got={code}")

        code, _, raw = call("PUT", "/api/settings/gateway", {"proxy_enabled": True, "proxy_url": "ftp://bad"})
        record("PUT 非法代理 URL 状态码", code == 400, f"expect=400 got={code} {raw[:80]}")

        code, _, _ = call("POST", "/api/orders/ord-does-not-exist/close", {})
        record("POST 不存在订单平仓 状态码", code == 404, f"expect=404 got={code}")

        code, _, raw = call("GET", "/api/gate")
        record("GET /api/gate 默认关闭", code == 200 and as_json(raw)["enabled"] is False, f"expect=200/False got={code} {raw[:80]}")

        code, _, raw = call("POST", "/api/gate", {"enabled": True, "password": "verify-pass"})
        record("POST /api/gate 开启密码", code == 200 and as_json(raw)["enabled"] is True, f"expect=200/True got={code} {raw[:80]}")

        code, _, _ = call("GET", "/gate")
        record("GET /gate 登录页", code == 200, f"expect=200 got={code}")

        opener = fresh_opener()
        code, _, _ = call("GET", "/api/snapshot")
        record("未登录 GET /api/snapshot 状态码", code == 401, f"expect=401 got={code}")

        code, _, _ = call("POST", "/api/gate/login", {"password": "wrong-pass"})
        record("错误密码登录 状态码", code == 401, f"expect=401 got={code}")

        code, _, _ = call("POST", "/api/gate/login", {"password": "verify-pass"})
        record("正确密码登录 状态码", code == 200, f"expect=200 got={code}")

        code, _, _ = call("GET", "/api/snapshot")
        record("登录后 GET /api/snapshot", code == 200, f"expect=200 got={code}")

        code, _, _ = call("POST", "/api/gate", {"enabled": False})
        record("POST /api/gate 关闭密码", code == 200, f"expect=200 got={code}")

        opener = fresh_opener()
        code, _, _ = call("GET", "/api/snapshot")
        record("关闭后免密 GET /api/snapshot", code == 200, f"expect=200 got={code}")
    finally:
        stop(proc)

    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} 通过")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
