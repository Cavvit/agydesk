use crate::config::ROOT;
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

const CREATE_NO_WINDOW: u32 = 0x08000000;

struct SmtcWorker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl Drop for SmtcWorker {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

static WORKER: Lazy<Mutex<Option<SmtcWorker>>> = Lazy::new(|| Mutex::new(None));
static EVER_ROUTED: AtomicBool = AtomicBool::new(false);

fn spawn_worker() -> Result<SmtcWorker, String> {
    let script = ROOT.join("backend").join("smtc_worker.ps1");
    if !script.exists() {
        return Err("smtc_worker.ps1 bulunamadı".to_string());
    }
    let mut child = Command::new("powershell")
        .args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            &script.to_string_lossy(),
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("SMTC worker başlatılamadı: {e}"))?;

    let stdin = child.stdin.take().ok_or("stdin yok")?;
    let stdout = child.stdout.take().ok_or("stdout yok")?;
    Ok(SmtcWorker {
        child,
        stdin,
        stdout: BufReader::new(stdout),
    })
}

fn rpc(payload: &Value) -> Value {
    let Ok(mut guard) = WORKER.lock() else {
        return json!({"ok": false, "error": "SMTC kilidi alınamadı"});
    };
    let line = format!("{}\n", payload);

    for attempt in 0..2 {
        let need_spawn = match guard.as_mut() {
            Some(w) => !matches!(w.child.try_wait(), Ok(None)),
            None => true,
        };
        if need_spawn {
            match spawn_worker() {
                Ok(w) => *guard = Some(w),
                Err(e) => return json!({"ok": false, "error": e}),
            }
        }
        if let Some(w) = guard.as_mut() {
            if w.stdin.write_all(line.as_bytes()).is_ok() && w.stdin.flush().is_ok() {
                let mut resp = String::new();
                if w.stdout.read_line(&mut resp).is_ok() && !resp.trim().is_empty() {
                    if let Ok(v) = serde_json::from_str::<Value>(resp.trim()) {
                        return v;
                    }
                }
            }
        }
        *guard = None;
        if attempt == 1 {
            break;
        }
    }
    json!({"ok": false, "error": "SMTC çağrısı başarısız"})
}

pub fn get_status(app: &str) -> Value {
    let mut v = rpc(&json!({"op": "status", "app": app}));
    if let Some(obj) = v.as_object_mut() {
        obj.entry("active").or_insert(Value::Null);
        obj.entry("sessions").or_insert_with(|| json!([]));
    }
    v
}

pub fn send_cmd(action: &str, app: &str, position_ms: Option<i64>, device_id: Option<String>) -> Value {
    if !matches!(action, "playpause" | "next" | "prev" | "seek" | "shuffle" | "repeat" | "audio_output" | "app_audio_output" | "reset_app_outputs" | "dual_audio") {
        return json!({"ok": false, "error": format!("Geçersiz komut: {action}")});
    }
    if action == "reset_app_outputs" {
        return reset_app_outputs(true);
    }
    if action == "dual_audio" {
        let dev = device_id.unwrap_or_default();
        return rpc(&json!({"op": "cmd", "action": action, "app": app, "device_id": dev}));
    }
    if action == "seek" {
        let Some(pos) = position_ms else {
            return json!({"ok": false, "error": "position_ms gerekli"});
        };
        return rpc(&json!({"op": "cmd", "action": action, "app": app, "position_ms": pos.max(0)}));
    }
    if action == "app_audio_output" {
        let dev = device_id.unwrap_or_default();
        let res = rpc(&json!({"op": "cmd", "action": action, "app": app, "device_id": dev}));
        if res.get("ok").and_then(|v| v.as_bool()) == Some(true) && !dev.trim().is_empty() {
            EVER_ROUTED.store(true, Ordering::Relaxed);
        }
        return res;
    }
    rpc(&json!({"op": "cmd", "action": action, "app": app}))
}

pub fn reset_app_outputs(force: bool) -> Value {
    let res = rpc(&json!({"op": "reset_app_outputs", "force": force}));
    if res.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        EVER_ROUTED.store(false, Ordering::Relaxed);
    }
    res
}

pub fn open_app(app: &str, title: &str, platform: &str) -> Value {
    rpc(&json!({"op": "open", "app": app, "title": title, "platform": platform}))
}

pub fn set_volume(volume: Option<i64>, muted: Option<bool>, toggle_mute: bool, device_id: Option<String>) -> Value {
    let mut payload = json!({"op": "volume"});
    if let Some(obj) = payload.as_object_mut() {
        if let Some(v) = volume {
            obj.insert("volume".to_string(), json!(v.clamp(0, 100)));
        }
        if let Some(m) = muted {
            obj.insert("muted".to_string(), json!(m));
        }
        if toggle_mute {
            obj.insert("toggle_mute".to_string(), json!(true));
        }
        if let Some(d) = device_id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
            obj.insert("device_id".to_string(), json!(d));
        }
    }
    rpc(&payload)
}

pub fn shutdown(reset_audio: bool) {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        if let Ok(mut guard) = WORKER.lock() {
            if reset_audio {
                let alive = guard
                    .as_mut()
                    .map(|w| matches!(w.child.try_wait(), Ok(None)))
                    .unwrap_or(false);
                if !alive && EVER_ROUTED.load(Ordering::Relaxed) {
                    if let Ok(w) = spawn_worker() {
                        *guard = Some(w);
                    }
                }
                if let Some(w) = guard.as_mut() {
                    if matches!(w.child.try_wait(), Ok(None)) {
                        let _ = w.stdin.write_all(b"{\"op\":\"reset_app_outputs\",\"force\":true}\n");
                        let _ = w.stdin.flush();
                        let mut resp = String::new();
                        let _ = w.stdout.read_line(&mut resp);
                        EVER_ROUTED.store(false, Ordering::Relaxed);
                    }
                }
            }
            *guard = None;
        }
        let _ = tx.send(());
    });
    let _ = rx.recv_timeout(Duration::from_millis(1800));
}
