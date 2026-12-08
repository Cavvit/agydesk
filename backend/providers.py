"""Sağlayıcı adaptörleri: Bulut modelleri doğrudan gömülü Antigravity CLI (agy) üzerinden,
yerel modeller Ollama üzerinden çalıştırılır. API anahtarı gerekmez."""
import asyncio
import base64
import json
import re
import shutil
import subprocess
import threading
from pathlib import Path
from typing import Callable

import httpx

from . import store
from .config import AGY_BIN, MODELS, OLLAMA_URL, PROVIDERS, VAULT_DIR, WORKSPACE, effective_effort, model_for
from .router import CLOUD_CHAIN

_procs: dict[str, subprocess.Popen] = {}
_RESET_RE = re.compile(r"Resets in (?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?", re.I)


def _parse_reset_s(err: str) -> int:
    m = _RESET_RE.search(err)
    if not m:
        return 3600
    h, mn, s = (int(x or 0) for x in m.groups())
    return max(60, h * 3600 + mn * 60 + s)


def agy_available() -> bool:
    return Path(AGY_BIN).exists() or shutil.which(AGY_BIN) is not None


async def ollama_alive() -> bool:
    try:
        async with httpx.AsyncClient(timeout=1.5) as c:
            return (await c.get(f"{OLLAMA_URL}/api/tags")).status_code == 200
    except Exception:
        return False


def kill_session_proc(session: str) -> bool:
    p = _procs.pop(session, None)
    if p and p.poll() is None:
        try:
            p.kill()
            return True
        except Exception:
            pass
    return False


async def _mock(provider: str, prompt: str, why: str) -> tuple[str, int, bool, str | None]:
    await asyncio.sleep(1.0)
    return (f"[DEMO · {provider}] {why}. İstek: {prompt[:160]}", 0, False, None)


async def _local(prompt: str, image_paths: list[Path] | None = None) -> tuple[str, int, bool, str | None]:
    payload: dict = {"model": MODELS["local"], "prompt": prompt, "think": False, "stream": False}
    if image_paths:
        b64s: list[str] = []
        for p in image_paths:
            try:
                raw = p.read_bytes()
                if 0 < len(raw) <= 20 * 1024 * 1024:
                    b64s.append(base64.b64encode(raw).decode("ascii"))
            except Exception:
                pass
        if b64s:
            payload["images"] = b64s
    try:
        async with httpx.AsyncClient(timeout=120) as c:
            r = await c.post(f"{OLLAMA_URL}/api/generate", json=payload)
            r.raise_for_status()
            j = r.json()
            return j.get("response", ""), j.get("eval_count", 0), True, None
    except Exception:
        return await _mock("local", prompt, "Ollama çalışmıyor (yerel model kapalı)")


_AUTH_ERROR_MARKERS = (
    "authentication failed",
    "auth_required",
    "unauthenticated",
    "unauthorized",
    "login required",
    "not logged in",
    "invalid_grant",
    "token expired",
)
_AUTH_HINT_MARKERS = (
    "accounts.google.com",
    "oauth",
    "open your browser",
    "sign in",
    "authenticate",
    "authentication",
    "login",
)
_URL_RE = re.compile(r"https://[^\s)\]'\",]+")


def detect_auth_hint(line: str) -> str | None:
    """Satırda tarayıcı girişi/OAuth ipucu varsa kullanıcıya anlaşılır adım mesajı döndürür."""
    low = line.lower()
    if not any(m in low for m in _AUTH_HINT_MARKERS):
        return None
    m = _URL_RE.search(line)
    if m:
        return f"🔑 Tarayıcıda oturum açılması bekleniyor: {m.group(0)} (girişi tamamla veya ■ Dur ile iptal et)"
    return "🔑 Tarayıcıda Google oturumu açılması bekleniyor (Chrome penceresini tamamla veya ■ Dur ile iptal et)…"


def is_auth_error(msg: str) -> bool:
    """Hata metninin kimlik doğrulama / oturum hatası olup olmadığını döndürür."""
    low = msg.lower()
    return any(m in low for m in _AUTH_ERROR_MARKERS)


def run_agy_login_sync() -> None:
    """agy CLI için Chrome OAuth oturum açma akışını tetikler ve sonucunu bekler."""
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    res = subprocess.run(
        [
            AGY_BIN,
            "-p",
            "ok",
            "--output-format",
            "json",
            "--model",
            "gemini-4-hydrogen-low",
            "--effort",
            "low",
            "--print-timeout",
            "150s",
            "--mode",
            "accept-edits",
        ],
        cwd=str(WORKSPACE),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=flags,
    )
    for line in (res.stdout or "").splitlines():
        t = line.strip()
        if t.startswith("{"):
            try:
                v = json.loads(t)
                err = (v.get("error") or (v.get("result") or {}).get("error") or "").strip()
                if err:
                    raise RuntimeError(err)
            except ValueError:
                pass
    if res.returncode == 0:
        return
    msg = (res.stderr or "").strip()
    raise RuntimeError(msg or f"agy giriş çıkış kodu: {res.returncode}")


def _mode_flags(mode: str) -> list[str]:
    if mode == "r":
        return ["--dangerously-skip-permissions"]
    if mode == "y":
        return ["--mode", "auto"]
    return ["--mode", "accept-edits"]


def _is_restricted_session(session: str) -> bool:
    return session == "side_ai" or session == "src_ai" or session.startswith("src_ai__")


def _drive_dir() -> Path | None:
    env_d = os.environ.get("AIWS_DRIVE_DIR", "").strip()
    if env_d and Path(env_d).exists():
        return Path(env_d)
    for cand in (r"G:\Drive'ım", r"G:\My Drive"):
        p = Path(cand)
        if p.exists():
            return p
    return None


def _cli_workspace() -> Path:
    env_w = os.environ.get("AIWS_CLI_WORKSPACE", "").strip()
    if env_w and Path(env_w).exists():
        return Path(env_w)
    up = os.environ.get("USERPROFILE", "").strip()
    if up and Path(up).exists():
        return Path(up)
    return WORKSPACE


def _run_agy_sync(
    session: str,
    model: str,
    effort: str,
    prompt: str,
    mode: str,
    conv_id: str | None,
    on_step: Callable[[str], None] | None,
    on_delta: Callable[[str], None] | None = None,
) -> tuple[str, int, bool, str | None]:
    restricted = _is_restricted_session(session)
    drive = _drive_dir()
    cmd = [
        AGY_BIN,
        "-p", prompt,
        "--output-format", "stream-json",
        "--model", model,
        "--effort", effort,
        "--print-timeout", "300s",
    ]
    env = os.environ.copy()
    if restricted:
        cmd.extend(["--mode", "accept-edits"])
        env["AGYDESK_SCOPE"] = "restricted"
        if drive:
            cmd.extend(["--add-dir", str(drive)])
        run_cwd = str(VAULT_DIR)
    else:
        cmd.extend(_mode_flags(mode))
        env["AGYDESK_SCOPE"] = "full"
        cli_ws = _cli_workspace()
        if VAULT_DIR != cli_ws and VAULT_DIR.exists():
            cmd.extend(["--add-dir", str(VAULT_DIR)])
        if drive:
            cmd.extend(["--add-dir", str(drive)])
        run_cwd = str(cli_ws)
    if conv_id:
        cmd.extend(["--conversation", conv_id])

    proc = subprocess.Popen(
        cmd,
        cwd=run_cwd,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000),
    )
    _procs[session] = proc

    new_conv = conv_id
    chunks: list[str] = []
    tool_logs: list[str] = []
    final_resp: str | None = None
    agy_err: str | None = None
    tokens = 0
    last_step_label = ""
    stderr_lines: list[str] = []
    got_output = threading.Event()
    done_ev = threading.Event()

    def _read_stderr() -> None:
        if proc.stderr is None:
            return
        for raw in proc.stderr:
            t = raw.strip()
            if not t:
                continue
            hint = detect_auth_hint(t)
            if hint and on_step:
                got_output.set()
                on_step(hint)
            if len(stderr_lines) >= 60:
                stderr_lines.pop(0)
            stderr_lines.append(t)

    def _watchdog() -> None:
        if not got_output.wait(timeout=12.0) and not done_ev.is_set() and on_step:
            on_step("⏳ agy CLI bekleniyor — Chrome'da oturum açma ekranı açıldıysa girişi tamamla (veya ■ Dur ile iptal et)…")

    se_thr = threading.Thread(target=_read_stderr, daemon=True)
    wd_thr = threading.Thread(target=_watchdog, daemon=True)
    se_thr.start()
    wd_thr.start()

    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            line = line.strip()
            if not line:
                continue
            if not line.startswith("{"):
                hint = detect_auth_hint(line)
                if hint and on_step:
                    got_output.set()
                    on_step(hint)
                continue
            try:
                ev = json.loads(line)
            except Exception:
                continue
            got_output.set()
            etype = ev.get("event")
            if etype == "init":
                new_conv = ev.get("conversation_id") or new_conv
            elif etype == "step_update":
                su = ev.get("step_update") or {}
                new_conv = su.get("conversation_id") or new_conv
                stype = su.get("step_type", "")
                delta = su.get("text_delta")
                has_delta = bool(delta)
                if delta:
                    chunks.append(delta)
                    if on_delta:
                        on_delta(delta)
                err_txt = su.get("error")
                if isinstance(err_txt, str) and err_txt.strip():
                    agy_err = err_txt.strip()
                tcalls = su.get("tool_calls") or []
                tlabel = ""
                if tcalls:
                    t0 = tcalls[0]
                    tname, obj = t0.get("name", "tool"), (t0.get("args") or {})
                    tsum = (obj.get("toolSummary") or obj.get("Path") or tname).strip('"')
                    tlabel = f"🛠 {tname}: {tsum}"
                elif su.get("tool_name"):
                    tname, obj = su.get("tool_name", "tool"), ((su.get("tool_info") or {}).get("parameters") or {})
                    tsum = (obj.get("toolSummary") or obj.get("Path") or tname).strip('"')
                    tlabel = f"🛠 {tname}: {tsum}"
                if tlabel:
                    if tlabel not in tool_logs:
                        tool_logs.append(tlabel)
                    if on_step and last_step_label != tlabel:
                        last_step_label = tlabel
                        on_step(tlabel)
                elif not has_delta and on_step and stype:
                    lbl = f"agy ({model}) · adım #{su.get('step_index', 0)}: {stype}"
                    if last_step_label != lbl:
                        last_step_label = lbl
                        on_step(lbl)
                u = su.get("usage") or {}
                tokens = u.get("total_tokens") or tokens
            elif etype == "result":
                res = ev.get("result") or {}
                new_conv = res.get("conversation_id") or new_conv
                final_resp = res.get("response")
                err_txt = res.get("error")
                if isinstance(err_txt, str) and err_txt.strip():
                    agy_err = err_txt.strip()
                elif res.get("status") and res.get("status") != "SUCCESS" and not agy_err:
                    agy_err = f"agy durum: {res.get('status')}"
                u = res.get("usage") or {}
                tokens = u.get("total_tokens") or tokens

        proc.wait(timeout=5)
    finally:
        done_ev.set()
        got_output.set()
        _procs.pop(session, None)
        if proc.poll() is None:
            proc.kill()
        se_thr.join(timeout=1.5)
        wd_thr.join(timeout=1.0)

    text = (final_resp if final_resp is not None else "".join(chunks)).strip()
    if not text and agy_err:
        raise RuntimeError(agy_err)
    if not text and tool_logs:
        text = "✓ Tamamlanan işlemler:\n" + "\n".join(f"• {x}" for x in tool_logs[-8:])
    if not text:
        err = "\n".join(stderr_lines).strip()
        if proc.returncode != 0 or err:
            raise RuntimeError(err or f"agy çıkış kodu: {proc.returncode}")
    return text, tokens, True, new_conv


async def complete(
    provider: str,
    prompt: str,
    *,
    image_paths: list[Path] | None = None,
    session: str = "default",
    mode: str = "y",
    effort: str = "low",
    conv_id: str | None = None,
    on_step: Callable[[str], None] | None = None,
    on_delta: Callable[[str], None] | None = None,
    on_failover: Callable[[str, str], None] | None = None,
) -> tuple[str, int, bool, str | None]:
    """(metin, token, gerçek_mi, conv_id)"""
    if provider == "local":
        if await ollama_alive():
            return await _local(prompt, image_paths)
        if agy_available():
            provider = "gemini-hydrogen"
            if on_failover:
                on_failover(provider, "Yerel Ollama kapalı → Gemini 4 Hydrogen (agy CLI)")
        else:
            return await _local(prompt, image_paths)
    if not agy_available():
        return await _mock(provider, prompt, "agy CLI bulunamadı")

    chain = [provider] + [p for p in CLOUD_CHAIN if p != provider]
    cur_conv = conv_id
    last_err: Exception | None = None
    for idx, prov in enumerate(chain):
        eff = effective_effort(prov, effort)
        model = model_for(prov, eff)
        try:
            text, tokens, real, new_conv = await asyncio.to_thread(
                _run_agy_sync, session, model, eff, prompt, mode, cur_conv, on_step, on_delta
            )
            if idx > 0 and on_failover:
                on_failover(prov, f"{PROVIDERS[provider]['label']} kotası doldu → {PROVIDERS[prov]['label']}")
            return text, tokens, real, new_conv
        except Exception as e:
            msg = str(e)
            last_err = e
            if "RESOURCE_EXHAUSTED" in msg or "Individual quota reached" in msg or '"error_code":429' in msg:
                store.mark_exhausted(prov, _parse_reset_s(msg))
                cur_conv = None  # farklı modele geçerken konuşma kimliği sıfırlanır
                if on_step and idx + 1 < len(chain):
                    nxt = PROVIDERS[chain[idx + 1]]["label"]
                    on_step(f"⚠ {PROVIDERS[prov]['label']} kotası doldu → {nxt} modeline geçiliyor…")
                continue
            raise
    if last_err:
        return await _local(prompt, image_paths)
    return await _mock(provider, prompt, "beklenmeyen durum")
