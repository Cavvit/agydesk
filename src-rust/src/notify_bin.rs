#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PopupPayload {
    id: i64,
    title: String,
    kind: String,
    date: String,
    start: String,
    loc: String,
    meet: String,
    notify_label: String,
    pos: String,
    sticky: bool,
    duration_sec: u64,
    trigger_key: String,
}

fn now_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn find_db_path() -> PathBuf {
    if let Ok(p) = std::env::var("AGYDESK_DB_PATH") {
        let pb = PathBuf::from(p);
        if pb.exists() {
            return pb;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent().map(|p| p.to_path_buf());
        for _ in 0..4 {
            if let Some(dir) = cur {
                let candidate = dir.join("agydesk.db");
                if candidate.exists() {
                    return candidate;
                }
                cur = dir.parent().map(|p| p.to_path_buf());
            } else {
                break;
            }
        }
    }
    let fallback = PathBuf::from(r"C:\Users\cavit\agydesk\agydesk.db");
    if fallback.exists() {
        return fallback;
    }
    PathBuf::from("agydesk.db")
}

fn find_agydesk_exe() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let sibling = dir.join("AgyDesk.exe");
            if sibling.exists() {
                return Some(sibling);
            }
        }
    }
    let p = PathBuf::from(r"C:\Users\cavit\agydesk\AgyDesk.exe");
    if p.exists() {
        return Some(p);
    }
    None
}

fn open_db_rw() -> Option<Connection> {
    let path = find_db_path();
    let conn = Connection::open(path).ok()?;
    let _ = conn.busy_timeout(Duration::from_secs(3));
    let _ = conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS cal_notified (
            event_id INTEGER NOT NULL,
            trigger_key TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'shown',
            snooze_until INTEGER NOT NULL DEFAULT 0,
            updated_ts INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(event_id, trigger_key)
        );",
    );
    Some(conn)
}

fn open_db_ro() -> Option<Connection> {
    let path = find_db_path();
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    let _ = conn.busy_timeout(Duration::from_secs(2));
    Some(conn)
}

fn read_notify_pos(conn: &Connection) -> String {
    conn.query_row(
        "SELECT val FROM ui_state WHERE key='agydesk_notify_pos'",
        [],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .map(|s| s.trim().trim_matches('"').to_string())
    .filter(|s| s == "top-right" || s == "bottom-right")
    .unwrap_or_else(|| "bottom-right".to_string())
}

/// Returns current local date/time as (year, month, day, hour, minute) using Windows GetLocalTime
/// or UTC fallback on non-Windows.
#[cfg(target_os = "windows")]
fn local_now_ymdhms() -> (i32, u32, u32, u32, u32) {
    #[repr(C)]
    #[allow(non_snake_case)]
    struct SYSTEMTIME {
        wYear: u16,
        wMonth: u16,
        wDayOfWeek: u16,
        wDay: u16,
        wHour: u16,
        wMinute: u16,
        wSecond: u16,
        wMilliseconds: u16,
    }
    extern "system" {
        fn GetLocalTime(lpSystemTime: *mut SYSTEMTIME);
    }
    unsafe {
        let mut st = SYSTEMTIME {
            wYear: 0,
            wMonth: 0,
            wDayOfWeek: 0,
            wDay: 0,
            wHour: 0,
            wMinute: 0,
            wSecond: 0,
            wMilliseconds: 0,
        };
        GetLocalTime(&mut st);
        (
            st.wYear as i32,
            st.wMonth as u32,
            st.wDay as u32,
            st.wHour as u32,
            st.wMinute as u32,
        )
    }
}

#[cfg(not(target_os = "windows"))]
fn local_now_ymdhms() -> (i32, u32, u32, u32, u32) {
    (2026, 12, 26, 12, 0)
}

fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = y as i64 - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = m as u64;
    let d = d as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe as i64 - 719468
}

fn parse_event_local_minutes(date: &str, time: &str) -> Option<i64> {
    let mut dp = date.split('-');
    let y: i32 = dp.next()?.parse().ok()?;
    let m: u32 = dp.next()?.parse().ok()?;
    let d: u32 = dp.next()?.parse().ok()?;
    let (hh, mm) = if time.contains(':') {
        let mut tp = time.split(':');
        (
            tp.next()?.parse::<u32>().ok()?,
            tp.next()?.parse::<u32>().ok()?,
        )
    } else {
        (9, 0)
    };
    Some(days_from_civil(y, m, d) * 1440 + (hh as i64) * 60 + (mm as i64))
}

fn lead_minutes_from_label(notify: &str) -> i64 {
    let low = notify.to_lowercase();
    if low.contains("30") {
        30
    } else if low.contains("1 saat") || low.contains("60") {
        60
    } else if low.contains("bir gün") || low.contains("5pm") || low.contains("24") {
        180
    } else if low.contains("08:00") || low.contains("sabah") {
        120
    } else {
        30
    }
}

fn spawn_popup(payload: &PopupPayload) {
    let Ok(exe) = std::env::current_exe() else { return };
    let Ok(json) = serde_json::to_string(payload) else { return };
    let _ = Command::new(exe).arg("--popup").arg(json).spawn();
}

fn check_due_events() {
    let Some(conn) = open_db_rw() else { return };
    let pos = read_notify_pos(&conn);
    let (y, m, d, hh, mm) = local_now_ymdhms();
    let now_min = days_from_civil(y, m, d) * 1440 + (hh as i64) * 60 + (mm as i64);
    let ts_now = now_ts();

    let Ok(mut stmt) = conn.prepare("SELECT id, day, title, kind, kasa FROM cal_events") else {
        return;
    };
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })
        .ok();
    let Some(rows) = rows else { return };

    for row in rows.flatten() {
        let (id, _day, title, kind, kasa_raw) = row;
        if !kasa_raw.trim().starts_with('{') {
            continue;
        }
        let Ok(meta) = serde_json::from_str::<Value>(&kasa_raw) else {
            continue;
        };
        if meta.get("desktopNotify").and_then(|v| v.as_bool()) != Some(true) {
            continue;
        }
        if meta.get("done").and_then(|v| v.as_bool()) == Some(true) {
            continue;
        }
        let date = meta
            .get("date")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let start = meta
            .get("start")
            .and_then(|v| v.as_str())
            .unwrap_or("09:00")
            .to_string();
        let notify_label = meta
            .get("notify")
            .and_then(|v| v.as_str())
            .unwrap_or("30 dakika önce bildir")
            .to_string();
        let loc = meta
            .get("loc")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let meet = meta
            .get("meet")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        let Some(ev_min) = parse_event_local_minutes(&date, &start) else {
            continue;
        };
        let lead = lead_minutes_from_label(&notify_label);
        let trigger_min = ev_min - lead;

        // Only trigger within [trigger_min, ev_min + 15]
        if now_min < trigger_min || now_min > ev_min + 15 {
            continue;
        }

        let trigger_key = format!("{}@{}", date, start);
        let existing: Option<(String, i64)> = conn
            .query_row(
                "SELECT status, snooze_until FROM cal_notified WHERE event_id=?1 AND trigger_key=?2",
                params![id, trigger_key],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .ok();

        if let Some((status, snooze_until)) = existing {
            if status == "shown" && snooze_until == 0 {
                continue;
            }
            if status == "snoozed" && ts_now < snooze_until {
                continue;
            }
        }

        let _ = conn.execute(
            "INSERT INTO cal_notified(event_id, trigger_key, status, snooze_until, updated_ts)
             VALUES(?1, ?2, 'shown', 0, ?3)
             ON CONFLICT(event_id, trigger_key) DO UPDATE SET status='shown', snooze_until=0, updated_ts=excluded.updated_ts",
            params![id, trigger_key, ts_now],
        );

        let sticky = kind == "exam";
        let payload = PopupPayload {
            id,
            title,
            kind,
            date,
            start,
            loc,
            meet,
            notify_label,
            pos: pos.clone(),
            sticky,
            duration_sec: if sticky { 0 } else { 20 },
            trigger_key,
        };
        spawn_popup(&payload);
    }
}

fn mark_snoozed(id: i64, trigger_key: &str, secs: i64) {
    if let Some(conn) = open_db_rw() {
        let until = now_ts() + secs;
        let _ = conn.execute(
            "INSERT INTO cal_notified(event_id, trigger_key, status, snooze_until, updated_ts)
             VALUES(?1, ?2, 'snoozed', ?3, ?4)
             ON CONFLICT(event_id, trigger_key) DO UPDATE SET status='snoozed', snooze_until=excluded.snooze_until, updated_ts=excluded.updated_ts",
            params![id, trigger_key, until, now_ts()],
        );
    }
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn build_popup_html(p: &PopupPayload) -> String {
    let accent = match p.kind.as_str() {
        "exam" => "#ef4444",
        "lab" => "#06b6d4",
        "study" => "#76b900",
        _ => "#76b900",
    };
    let badge = match p.kind.as_str() {
        "exam" => "SINAV",
        "lab" => "LAB",
        "study" => "ÇALIŞMA",
        _ => "ETKİNLİK",
    };
    let title = html_escape(&p.title);
    let time_line = if p.loc.is_empty() {
        format!("{} · {}", html_escape(&p.date), html_escape(&p.start))
    } else {
        format!(
            "{} · {} · {}",
            html_escape(&p.date),
            html_escape(&p.start),
            html_escape(&p.loc)
        )
    };
    let meet_btn = if !p.meet.is_empty() {
        r#"<button class="btn primary" onclick="send('meet')">Katıl</button>"#
    } else {
        ""
    };
    let duration_ms = p.duration_sec * 1000;
    let sticky_js = if p.sticky || duration_ms == 0 {
        "true"
    } else {
        "false"
    };

    format!(
        r#"<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  html, body {{
    width: 100%; height: 100%;
    background: #121418;
    overflow: hidden;
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    user-select: none;
  }}
  .card {{
    position: relative;
    width: 100%; height: 100%;
    padding: 14px 16px 13px 18px;
    background: #121418;
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: #f3f4f6;
    overflow: hidden;
    animation: slideIn 220ms cubic-bezier(.16,1,.3,1);
  }}
  .accent {{
    position: absolute; left: 0; top: 0; bottom: 0; width: 4px;
    background: {accent};
  }}
  @keyframes slideIn {{
    from {{ opacity: 0; transform: translateX(28px); }}
    to   {{ opacity: 1; transform: translateX(0); }}
  }}
  .head {{
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    margin-bottom: 6px;
  }}
  .brand {{
    display: flex; align-items: center; gap: 7px;
    font-size: 10.5px; font-weight: 700; letter-spacing: .08em;
    color: {accent};
  }}
  .dot {{
    width: 7px; height: 7px; border-radius: 50%; background: {accent};
    box-shadow: 0 0 8px {accent};
  }}
  .close {{
    border: 0; background: transparent; color: #9ca3af;
    font-size: 15px; line-height: 1; cursor: pointer; padding: 2px 5px; border-radius: 6px;
  }}
  .close:hover {{ background: rgba(255,255,255,0.1); color: #fff; }}
  .title {{
    font-size: 14.5px; font-weight: 600; line-height: 1.3;
    color: #ffffff; margin-bottom: 3px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }}
  .meta {{
    font-size: 11.5px; color: #9ca3af; margin-bottom: 11px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }}
  .actions {{
    display: flex; align-items: center; gap: 7px;
  }}
  .btn {{
    border: 1px solid rgba(255,255,255,0.14);
    background: rgba(255,255,255,0.07);
    color: #e5e7eb;
    font-size: 11.5px; font-weight: 500;
    padding: 5px 10px; border-radius: 7px;
    cursor: pointer; transition: background 120ms ease;
  }}
  .btn:hover {{ background: rgba(255,255,255,0.15); }}
  .btn.primary {{
    background: {accent}; border-color: {accent}; color: #0a0c0e; font-weight: 600;
  }}
  .btn.primary:hover {{ filter: brightness(1.08); }}
  .bar-wrap {{
    position: absolute; left: 0; right: 0; bottom: 0; height: 3px;
    background: rgba(255,255,255,0.06);
  }}
  .bar {{
    height: 100%; width: 100%; background: {accent};
    transform-origin: left center;
  }}
</style>
</head>
<body>
  <div class="card" id="card">
    <div class="accent"></div>
    <div class="head">
      <div class="brand"><span class="dot"></span>AGYDESK · {badge}</div>
      <button class="close" onclick="send('dismiss')" title="Kapat">×</button>
    </div>
    <div class="title">{title}</div>
    <div class="meta">{time_line}</div>
    <div class="actions">
      {meet_btn}
      <button class="btn primary" onclick="send('open')">AgyDesk'te Aç</button>
      <button class="btn" onclick="send('snooze')">10 dk Ertele</button>
      <button class="btn" onclick="send('dismiss')">Tamam</button>
    </div>
    <div class="bar-wrap"><div class="bar" id="bar"></div></div>
  </div>
<script>
  function send(act) {{
    if (window.ipc && window.ipc.postMessage) window.ipc.postMessage(act);
  }}
  const sticky = {sticky_js};
  const total = {duration_ms};
  if (!sticky && total > 0) {{
    let remaining = total;
    let paused = false;
    let last = performance.now();
    const card = document.getElementById('card');
    const bar = document.getElementById('bar');
    card.addEventListener('mouseenter', () => paused = true);
    card.addEventListener('mouseleave', () => {{ paused = false; last = performance.now(); }});
    function tick(now) {{
      if (!paused) {{
        remaining -= (now - last);
        if (remaining <= 0) {{ send('dismiss'); return; }}
        bar.style.transform = 'scaleX(' + (remaining / total) + ')';
      }}
      last = now;
      requestAnimationFrame(tick);
    }}
    requestAnimationFrame(tick);
  }} else {{
    document.querySelector('.bar-wrap').style.display = 'none';
  }}
</script>
</body>
</html>"#
    )
}

fn run_popup(payload: PopupPayload) {
    use tao::dpi::{LogicalPosition, LogicalSize};
    use tao::event::{Event, WindowEvent};
    use tao::event_loop::{ControlFlow, EventLoopBuilder};
    use tao::window::WindowBuilder;
    use wry::WebViewBuilder;

    let w = 382.0_f64;
    let h = 136.0_f64;
    let margin_x = 18.0_f64;
    let margin_y = 18.0_f64;

    let event_loop = EventLoopBuilder::<String>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let (x, y) = if let Some(m) = event_loop.primary_monitor() {
        let scale = m.scale_factor();
        let sw = m.size().width as f64 / scale;
        let sh = m.size().height as f64 / scale;
        let px = (sw - w - margin_x).max(0.0);
        let py = if payload.pos == "top-right" {
            margin_y
        } else {
            (sh - h - 60.0).max(0.0)
        };
        (px, py)
    } else {
        (800.0, 60.0)
    };

    let window = WindowBuilder::new()
        .with_title("AgyDesk Bildirim")
        .with_inner_size(LogicalSize::new(w, h))
        .with_position(LogicalPosition::new(x, y))
        .with_decorations(false)
        .with_always_on_top(true)
        .with_resizable(false)
        .with_visible(true)
        .build(&event_loop)
        .expect("popup window");
    window.set_outer_position(LogicalPosition::new(x, y));
    #[cfg(target_os = "windows")]
    {
        use tao::platform::windows::WindowExtWindows;
        extern "system" {
            fn SetWindowPos(
                hWnd: isize,
                hWndInsertAfter: isize,
                X: i32,
                Y: i32,
                cx: i32,
                cy: i32,
                uFlags: u32,
            ) -> i32;
        }
        const HWND_TOPMOST: isize = -1;
        const SWP_NOSIZE: u32 = 0x0001;
        const SWP_NOMOVE: u32 = 0x0002;
        const SWP_NOACTIVATE: u32 = 0x0010;
        const SWP_SHOWWINDOW: u32 = 0x0040;
        unsafe {
            SetWindowPos(
                window.hwnd() as isize,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    }

    let html = build_popup_html(&payload);
    let _webview = WebViewBuilder::new(&window)
        .with_html(html)
        .with_ipc_handler(move |req| {
            let msg = req.body().to_string();
            let _ = proxy.send_event(msg);
        })
        .build()
        .expect("popup webview");

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(msg) => {
                match msg.as_str() {
                    "snooze" => mark_snoozed(payload.id, &payload.trigger_key, 600),
                    "open" => {
                        if let Some(exe) = find_agydesk_exe() {
                            let _ = Command::new(exe).spawn();
                        }
                    }
                    "meet" => {
                        if !payload.meet.is_empty() {
                            let _ = Command::new("cmd")
                                .args(["/C", "start", "", &payload.meet])
                                .spawn();
                        }
                    }
                    _ => {}
                }
                *control_flow = ControlFlow::Exit;
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                *control_flow = ControlFlow::Exit;
            }
            _ => {}
        }
    });
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() >= 3 && args[1] == "--popup" {
        if let Ok(payload) = serde_json::from_str::<PopupPayload>(&args[2]) {
            run_popup(payload);
        }
        return;
    }

    if args.len() >= 2 && args[1] == "--test" {
        let pos = args
            .get(2)
            .cloned()
            .filter(|s| s == "top-right" || s == "bottom-right")
            .unwrap_or_else(|| {
                open_db_ro()
                    .map(|c| read_notify_pos(&c))
                    .unwrap_or_else(|| "bottom-right".to_string())
            });
        run_popup(PopupPayload {
            id: 0,
            title: "Elektromanyetik Alanlar Vize".to_string(),
            kind: "exam".to_string(),
            date: "2026-12-26".to_string(),
            start: "10:00".to_string(),
            loc: "D-204 Amfisi".to_string(),
            meet: String::new(),
            notify_label: "Test bildirimi".to_string(),
            pos,
            sticky: false,
            duration_sec: 20,
            trigger_key: "test".to_string(),
        });
        return;
    }

    if args.len() >= 2 && args[1] == "--check-once" {
        check_due_events();
        return;
    }

    loop {
        check_due_events();
        std::thread::sleep(Duration::from_secs(30));
    }
}
