#![windows_subsystem = "windows"]

mod checkpoints;
mod config;
mod media;
mod memory_graph;
mod permissions;
mod providers;
mod router;
mod store;
mod vault;
mod vault_guard;

use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path as AxumPath, Query, State},
    http::{header, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    routing::{delete, get, post},
    Json, Router,
};
use config::{provider_spec, ROOT, VAULT_DIR, WORKSPACE};
use futures_util::stream::Stream;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{hash_map::DefaultHasher, HashMap, HashSet},
    convert::Infallible,
    hash::{Hash, Hasher},
    net::TcpStream,
    os::windows::process::CommandExt,
    path::PathBuf,
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{broadcast, oneshot};
use tokio::task::JoinHandle;
use tokio_stream::wrappers::BroadcastStream;
use tokio_stream::StreamExt as _;
use tower_http::{cors::CorsLayer, services::ServeDir, services::ServeFile};

const CREATE_NO_WINDOW: u32 = 0x08000000;

static PROCESS_JOB_HANDLE: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

#[cfg(target_os = "windows")]
fn init_windows_process_lifecycle() {
    #[link(name = "shell32")]
    extern "system" {
        fn SetCurrentProcessExplicitAppUserModelID(app_id: *const u16) -> i32;
    }
    #[repr(C)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }
    #[repr(C)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }
    #[repr(C)]
    struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentProcess() -> isize;
        fn CreateJobObjectW(lp_job_attributes: *const std::ffi::c_void, lp_name: *const u16) -> isize;
        fn SetInformationJobObject(
            h_job: isize,
            job_object_information_class: u32,
            lp_job_object_information: *const std::ffi::c_void,
            cb_job_object_information_length: u32,
        ) -> i32;
        fn AssignProcessToJobObject(h_job: isize, h_process: isize) -> i32;
        fn CloseHandle(h_object: isize) -> i32;
    }
    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION: u32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x2000;
    let app_id: Vec<u16> = "AgyDesk.Workstation\0".encode_utf16().collect();
    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(app_id.as_ptr());
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job != 0 {
            let mut info: JobObjectExtendedLimitInformation = std::mem::zeroed();
            info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                job,
                JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
                &info as *const _ as *const std::ffi::c_void,
                std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
            );
            if ok != 0 && AssignProcessToJobObject(job, GetCurrentProcess()) != 0 {
                PROCESS_JOB_HANDLE.store(job, Ordering::Relaxed);
            } else {
                CloseHandle(job);
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn init_windows_process_lifecycle() {}

#[cfg(target_os = "windows")]
fn focus_existing_agydesk_window() -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(
            lp_enum_func: unsafe extern "system" fn(isize, isize) -> i32,
            l_param: isize,
        ) -> i32;
        fn IsWindowVisible(hwnd: isize) -> i32;
        fn IsIconic(hwnd: isize) -> i32;
        fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
        fn SetForegroundWindow(hwnd: isize) -> i32;
        fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
        fn GetWindowTextW(hwnd: isize, lp_string: *mut u16, n_max_count: i32) -> i32;
    }
    const SW_RESTORE: i32 = 9;
    unsafe extern "system" fn enum_cb(hwnd: isize, l_param: isize) -> i32 {
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid != 0 && pid != std::process::id() && is_agydesk_pid(pid) {
            let mut buf = [0u16; 256];
            let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if len > 0 {
                let title = String::from_utf16_lossy(&buf[..len as usize]);
                if title.contains("AgyDesk Reader") {
                    return 1;
                }
            }
            let out = l_param as *mut isize;
            *out = hwnd;
            return 0;
        }
        1
    }
    unsafe {
        let mut found: isize = 0;
        EnumWindows(enum_cb, &mut found as *mut isize as isize);
        if found != 0 {
            if IsIconic(found) != 0 {
                ShowWindow(found, SW_RESTORE);
            }
            SetForegroundWindow(found);
            return true;
        }
        false
    }
}

#[cfg(target_os = "windows")]
fn focus_existing_reader_window() -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(
            lp_enum_func: unsafe extern "system" fn(isize, isize) -> i32,
            l_param: isize,
        ) -> i32;
        fn IsWindowVisible(hwnd: isize) -> i32;
        fn IsIconic(hwnd: isize) -> i32;
        fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
        fn SetForegroundWindow(hwnd: isize) -> i32;
        fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
        fn GetWindowTextW(hwnd: isize, lp_string: *mut u16, n_max_count: i32) -> i32;
    }
    const SW_RESTORE: i32 = 9;
    unsafe extern "system" fn enum_cb(hwnd: isize, l_param: isize) -> i32 {
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid != 0 && pid != std::process::id() && is_agydesk_pid(pid) {
            let mut buf = [0u16; 256];
            let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if len > 0 {
                let title = String::from_utf16_lossy(&buf[..len as usize]);
                if title.contains("AgyDesk Reader") {
                    let out = l_param as *mut isize;
                    *out = hwnd;
                    return 0;
                }
            }
        }
        1
    }
    unsafe {
        let mut found: isize = 0;
        EnumWindows(enum_cb, &mut found as *mut isize as isize);
        if found != 0 {
            if IsIconic(found) != 0 {
                ShowWindow(found, SW_RESTORE);
            }
            SetForegroundWindow(found);
            return true;
        }
        false
    }
}

#[cfg(not(target_os = "windows"))]
fn focus_existing_reader_window() -> bool {
    false
}

fn enqueue_file_to_existing_reader(path: &std::path::Path) -> bool {
    use std::io::{Read, Write};
    use std::net::TcpStream;
    let (session_token, _) = config::read_ui_session_tokens();
    if session_token.is_empty() {
        return false;
    }
    let body = json!({ "path": path.display().to_string() }).to_string();
    let mut stream = match TcpStream::connect_timeout(
        &"127.0.0.1:8780".parse().unwrap(),
        Duration::from_millis(600),
    ) {
        Ok(s) => s,
        Err(_) => return false,
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(900)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(900)));
    let req = format!(
        "POST /api/ext/reader/enqueue HTTP/1.1\r\nHost: 127.0.0.1:8780\r\nContent-Type: application/json\r\nx-agydesk-token: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        session_token,
        body.len(),
        body
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut resp = [0u8; 64];
    match stream.read(&mut resp) {
        Ok(n) if n > 0 => {
            let head = String::from_utf8_lossy(&resp[..n]);
            head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200")
        }
        _ => false,
    }
}

#[cfg(not(target_os = "windows"))]
fn focus_existing_agydesk_window() -> bool {
    false
}

/// Opt out of Windows 10/11 EcoQoS execution-speed throttling so WebView2 UI stays responsive on battery / silent mode.
fn disable_windows_power_throttling() {
    #[repr(C)]
    struct ProcessPowerThrottlingState {
        version: u32,
        control_mask: u32,
        state_mask: u32,
    }
    extern "system" {
        fn GetCurrentProcess() -> isize;
        fn SetProcessInformation(
            hprocess: isize,
            process_information_class: i32,
            process_information: *const ProcessPowerThrottlingState,
            process_information_size: u32,
        ) -> i32;
    }
    const PROCESS_POWER_THROTTLING: i32 = 4;
    const PROCESS_POWER_THROTTLING_CURRENT_VERSION: u32 = 1;
    const PROCESS_POWER_THROTTLING_EXECUTION_SPEED: u32 = 0x1;
    let state = ProcessPowerThrottlingState {
        version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
        control_mask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
        state_mask: 0,
    };
    unsafe {
        let _ = SetProcessInformation(
            GetCurrentProcess(),
            PROCESS_POWER_THROTTLING,
            &state as *const ProcessPowerThrottlingState,
            std::mem::size_of::<ProcessPowerThrottlingState>() as u32,
        );
    }
}

struct TtsWorker {
    port: u16,
    child: std::process::Child,
    _stdin: std::process::ChildStdin,
}

#[derive(Clone)]
struct AppState {
    tx: broadcast::Sender<Value>,
    tasks: Arc<Mutex<HashMap<String, JoinHandle<()>>>>,
    steps: Arc<Mutex<HashMap<String, String>>>,
    src_hashes: Arc<Mutex<HashMap<String, u64>>>,
    mem_hashes: Arc<Mutex<HashMap<String, u64>>>,
    auth_needed: Arc<AtomicBool>,
    auth_running: Arc<AtomicBool>,
    guard_pending: Arc<Mutex<HashMap<String, (String, oneshot::Sender<bool>)>>>,
    guard_meta: Arc<Mutex<HashMap<String, Value>>>,
    guard_grants: Arc<Mutex<HashMap<String, HashSet<String>>>>,
    guard_seq: Arc<AtomicU64>,
    focused_clients: Arc<Mutex<HashMap<String, Instant>>>,
    tts_worker: Arc<tokio::sync::Mutex<Option<TtsWorker>>>,
    tts_cache: Arc<Mutex<Vec<(String, Vec<u8>)>>>,
    vault_cache: Arc<Mutex<Option<(Instant, Value)>>>,
    vault_scan_lock: Arc<tokio::sync::Mutex<()>>,
}

const VAULT_CACHE_TTL: Duration = Duration::from_secs(10);

fn hash_str(s: &str) -> u64 {
    let mut h = DefaultHasher::new();
    s.hash(&mut h);
    h.finish()
}

impl AppState {
    fn invalidate_vault_cache(&self) {
        if let Ok(mut c) = self.vault_cache.lock() {
            *c = None;
        }
    }

    fn emit(&self, event: &str, mut data: Value) {
        if event == "step" {
            if let (Some(sess), Some(st)) = (
                data.get("session").and_then(|v| v.as_str()),
                data.get("step").and_then(|v| v.as_str()),
            ) {
                if let Ok(mut map) = self.steps.lock() {
                    map.insert(sess.to_string(), st.to_string());
                }
            }
        }
        if let Some(obj) = data.as_object_mut() {
            obj.insert("event".to_string(), json!(event));
        }
        let _ = self.tx.send(data);
    }
}

fn ws_hint_for(session: &str) -> String {
    let vd = VAULT_DIR.to_string_lossy();
    if !config::is_restricted_session(session) {
        return format!(
            "[AgyAI CLI: tam erişim aktif. Kasa: {vd}. Not açmak için [[Dosya_Adi]] yaz.]\n\n"
        );
    }
    let write_rule = if vault::is_split_vault() {
        format!(
            "Yeni not (.md) -> {vd}\\AgyDesk_Notlar\\<Kasa>\\, belge/görsel -> {vd}\\AgyDesk_Dokuman\\<Kasa>\\."
        )
    } else {
        format!("Yeni not -> {vd}\\<Kasa>\\*.md.")
    };
    let drive_rule = match (&*config::DRIVE_DIR, &*config::DRIVE_VAULT_DIR) {
        (Some(dr), Some(dv)) => format!(
            " Drive okuma: {}; Drive yedekleme/yazma: yalnızca {}. Drive'a yazmadan önce aynı dosyanın Drive'da var olup olmadığını kontrol et (çift kopya oluşturma, mevcut dosyayı güncelle).",
            dr.to_string_lossy(),
            dv.to_string_lossy()
        ),
        _ => String::new(),
    };
    let study_rule = if config::is_study_session(session) {
        let pdirs: Vec<String> = config::PERSONAL_DIRS
            .iter()
            .map(|(_, lbl, p)| format!("{} ({})", lbl, p.to_string_lossy()))
            .collect();
        if pdirs.is_empty() {
            String::new()
        } else {
            format!(
                " Kişisel klasörler [{}], Drive geneline yazma, genel terminal komutları (Python/PowerShell/MATLAB vb. — `.pptx`/`.ppt`/`.docx`/`.xlsx`/grafik/simülasyon üretimi dahil) ve açık Chrome tarayıcı penceresi (`chrome-devtools` MCP: list_pages, select_page, take_snapshot, take_screenshot, click, fill, navigate_page, evaluate_script) KULLANICI ONAYI (veya `/browser` komutu) ile açıktır: kullanıcı istediğinde `agydesk-guard.exe --read-doc \"<dosya>\"` (DOCX/DOC/PPTX/XLSX/ODT/SLX okur), `agydesk-guard.exe --list \"<klasor>\"` (en yeniden eskiye listeler), read_file/write_file/edit_file, `agydesk-guard.exe --copy/--move/--sync`, `run_command` veya açık Chrome penceresi için `chrome-devtools` MCP aracını doğrudan çağır; AgyDesk kullanıcıya otomatik onay kartı gösterir (reddedilirse bildiriş yap). Sunum (.pptx/.ppt), Word (.docx), Excel (.xlsx), grafik veya simülasyon istendiğinde kasaya `.py` (veya `.ps1`) betiği yazıp `run_command` ile doğrudan `python` (`python-pptx`, `python-docx`, `openpyxl`, `matplotlib`, `PIL` kurulu; `.ppt` için PowerPoint COM) çalıştır — asla 'AgyStudy'de terminal/Python kapalı' veya 'yalnızca PDF üretebilirim' deme. Proje klasörleri (agydesk, agydesk.db, .git, .agents, .gemini, .ssh) ve sistem yapılandırmaları kesinlikle kapalıdır.",
                pdirs.join(", ")
            )
        }
    } else {
        String::new()
    };
    let mode_label = if config::is_study_session(session) {
        "AgyStudy Çalışma Modu (Kasa/Drive otomatik; İndirilenler/Masaüstü/Belgeler/Resimler/Drive-yazma/terminal/Chrome tarayıcı kullanıcı onaylı; proje/yapılandırma kapalı)"
    } else {
        "AgyDesk Kısıtlı Çalışma Modu (yalnızca Kasa/Drive/Görsel/Web arama/Belge okuma/PDF üretimi/Dosya listeleme-kopyalama-taşıma-senkron; proje/genel shell kapalı)"
    };
    let guard_exe = ROOT.join("agydesk-guard.exe");
    let guard_str = guard_exe.to_string_lossy();
    format!(
        "[{mode_label}. Kasa: {vd}. {write_rule}{drive_rule}{study_rule} \
İkili Office/Simulink belgelerini (.docx, .doc, .pptx, .ppsx, .ppt, .pps, .xlsx, .xls, .odt, .ods, .odp, .slx) okumak için run_command ile: {guard_str} --read-doc \"<dosya>\" çalıştır. \
Klasör içeriğini en yeniden eskiye listelemek için run_command ile: {guard_str} --list \"<klasor>\" çalıştır. \
PDF oluşturmak için önce kasaya .md veya .html yaz, sonra run_command ile: {guard_str} --md-to-pdf \"<girdi.md>\" \"<cikti.pdf>\" (veya --html-to-pdf) çalıştır. \
İkili dosya (PDF, görsel, PPTX, DOCX vb.) veya klasör kopyalamak/taşımak/Drive'a yedeklemek için run_command ile: {guard_str} --copy \"<kaynak>\" \"<hedef>\" (veya --move, --sync) çalıştır. \
Not açmak için [[Dosya_Adi]] yaz. Matematik: $...$/$$...$$. ASCII çizme; devre için ```sema trafo-esdeger|trafo-bosta|trafo-kisadevre|trafo-baglanti|dc-sont```, akış için ```mermaid``` (alt çizgisiz etiket) kullan.]\n\n"
    )
}

#[derive(Deserialize, Clone)]
struct RunReq {
    session: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    images: Vec<String>,
    #[serde(default)]
    skill: Option<String>,
    #[serde(default = "default_mode")]
    mode: String,
    #[serde(default = "default_effort")]
    effort: String,
    #[serde(default)]
    allow: HashMap<String, bool>,
    #[serde(default)]
    approved: bool,
    #[serde(default)]
    sources: Vec<String>,
    #[serde(default)]
    active_note: Option<String>,
    #[serde(default)]
    force_provider: Option<String>,
    #[serde(default = "default_true")]
    memory_enabled: bool,
}

fn default_true() -> bool {
    true
}

fn default_mode() -> String {
    "y".to_string()
}

fn default_effort() -> String {
    "low".to_string()
}

#[derive(Deserialize)]
struct LogReq {
    session: String,
    msg: String,
    #[serde(default)]
    kind: String,
}

#[derive(Deserialize)]
struct SessionReq {
    session: String,
}

#[derive(Deserialize)]
struct CompactReq {
    session: String,
    #[serde(default)]
    recent_msgs: Vec<String>,
}

#[derive(Deserialize)]
struct NoteSaveReq {
    rel: String,
    content: String,
}

#[derive(Deserialize)]
struct KasaCreateReq {
    title: String,
    #[serde(default = "default_kasa_tag")]
    tag: String,
    #[serde(default)]
    desc: String,
    #[serde(default = "default_kasa_icon")]
    icon: String,
    #[serde(default)]
    space: String,
    #[serde(default)]
    accent: String,
}
fn default_kasa_tag() -> String {
    "Çalışma Kasası".to_string()
}
fn default_kasa_icon() -> String {
    "📘".to_string()
}

#[derive(Deserialize)]
struct KasaUpdateReq {
    key: String,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    tag: Option<String>,
    #[serde(default)]
    desc: Option<String>,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    accent: Option<String>,
    #[serde(default)]
    space: Option<String>,
}

#[derive(Deserialize)]
struct SpaceSaveReq {
    #[serde(default)]
    id: Option<String>,
    title: String,
    #[serde(default = "default_space_icon")]
    icon: String,
    #[serde(default = "default_space_accent")]
    accent: String,
    #[serde(default)]
    tag: String,
    #[serde(default)]
    desc: String,
}
fn default_space_icon() -> String {
    "🗂".to_string()
}
fn default_space_accent() -> String {
    "#e0a458".to_string()
}

#[derive(Deserialize)]
struct SpaceDelQuery {
    id: String,
}

#[derive(Deserialize)]
struct RootDocSpaceReq {
    rel: String,
    #[serde(default)]
    space: Option<String>,
    #[serde(default)]
    spaces: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct NoteCreateReq {
    kasa: String,
    title: String,
    #[serde(default)]
    content: String,
}

#[derive(Deserialize)]
struct FolderCreateReq {
    parent: String,
    name: String,
}

#[derive(Deserialize)]
struct VaultMoveReq {
    src: String,
    #[serde(default)]
    target: String,
    #[serde(default = "default_move_pos")]
    position: String,
}
fn default_move_pos() -> String {
    "into".to_string()
}

#[derive(Deserialize)]
struct VaultRenameReq {
    rel: String,
    new_name: String,
}

#[derive(Deserialize)]
struct TtsReq {
    text: String,
    #[serde(default)]
    voice: Option<String>,
    #[serde(default)]
    rate: Option<String>,
}

#[derive(Deserialize)]
struct CalEventReq {
    day: i64,
    title: String,
    #[serde(default = "default_cal_kind")]
    kind: String,
    #[serde(default)]
    kasa: String,
}
fn default_cal_kind() -> String {
    "task".to_string()
}

#[derive(Deserialize)]
struct ChatMsgReq {
    session: String,
    w: String,
    h: String,
}

#[derive(Deserialize)]
struct RelQuery {
    rel: String,
}

#[derive(Deserialize)]
struct UploadQuery {
    name: String,
    #[serde(default)]
    note: String,
}

fn err_resp(code: StatusCode, msg: String) -> Response {
    (code, Json(json!({ "detail": msg }))).into_response()
}

async fn health_ep(State(st): State<AppState>) -> Json<Value> {
    let ollama = providers::ollama_alive().await;
    let mut running = serde_json::Map::new();
    if let (Ok(tasks), Ok(steps)) = (st.tasks.lock(), st.steps.lock()) {
        for k in tasks.keys() {
            let step = steps
                .get(k)
                .cloned()
                .unwrap_or_else(|| "Çalışıyor…".to_string());
            running.insert(k.clone(), json!(step));
        }
    }
    Json(json!({
        "ok": true,
        "engine": "rust-native",
        "version": env!("CARGO_PKG_VERSION"),
        "agy": providers::agy_available(),
        "ollama": ollama,
        "git_checkpoints": checkpoints::available(&WORKSPACE),
        "vault": VAULT_DIR.to_string_lossy(),
        "running": running,
        "warm_procs": providers::warm_pool_count(),
        "memory_graph": memory_graph::get_stats(),
        "auth_needed": st.auth_needed.load(Ordering::Relaxed),
        "auth_running": st.auth_running.load(Ordering::Relaxed)
    }))
}

async fn ping_ep() -> Json<Value> {
    Json(json!({ "ok": true, "engine": "rust" }))
}

#[repr(C)]
struct WinSystemPowerStatus {
    ac_line_status: u8,
    battery_flag: u8,
    battery_life_percent: u8,
    system_status_flag: u8,
    battery_life_time: u32,
    battery_full_life_time: u32,
}

#[cfg(target_os = "windows")]
extern "system" {
    fn GetSystemPowerStatus(lpSystemPowerStatus: *mut WinSystemPowerStatus) -> i32;
}

async fn system_battery_ep() -> Json<Value> {
    #[cfg(target_os = "windows")]
    {
        let mut st = WinSystemPowerStatus {
            ac_line_status: 255,
            battery_flag: 255,
            battery_life_percent: 255,
            system_status_flag: 0,
            battery_life_time: u32::MAX,
            battery_full_life_time: u32::MAX,
        };
        let ok = unsafe { GetSystemPowerStatus(&mut st as *mut WinSystemPowerStatus) };
        if ok != 0 && (st.battery_flag & 128) == 0 && st.battery_life_percent <= 100 {
            let plugged = st.ac_line_status == 1;
            let secs_left = if st.battery_life_time != u32::MAX {
                Some(st.battery_life_time)
            } else {
                None
            };
            return Json(json!({
                "available": true,
                "percent": st.battery_life_percent,
                "plugged": plugged,
                "secs_left": secs_left,
            }));
        }
    }
    Json(json!({ "available": false }))
}

const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const GITHUB_REPO: &str = "Cavvit/agydesk";

fn detect_agy_live() -> (bool, String, String) {
    let mut candidates: Vec<PathBuf> = Vec::new();
    let cfg_bin = &*config::AGY_BIN;
    if !cfg_bin.is_empty() && cfg_bin != "agy" {
        candidates.push(PathBuf::from(cfg_bin));
    }
    if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
        candidates.push(PathBuf::from(&local_app).join("agy").join("bin").join("agy.exe"));
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        candidates.push(PathBuf::from(&profile).join(".local").join("bin").join("agy.exe"));
        candidates.push(PathBuf::from(&profile).join(".local").join("bin").join("agy"));
    }
    let mut found: Option<PathBuf> = candidates.into_iter().find(|p| p.is_file());
    if found.is_none() {
        #[cfg(target_os = "windows")]
        {
            let mut cmd = std::process::Command::new("where.exe");
            cmd.arg("agy");
            cmd.creation_flags(0x08000000);
            if let Ok(out) = cmd.output() {
                if out.status.success() {
                    if let Some(first) = String::from_utf8_lossy(&out.stdout).lines().next() {
                        let p = PathBuf::from(first.trim());
                        if p.is_file() {
                            found = Some(p);
                        }
                    }
                }
            }
        }
    }
    let Some(bin_path) = found else {
        return (false, String::new(), String::new());
    };
    let mut ver = String::new();
    let mut cmd = std::process::Command::new(&bin_path);
    cmd.arg("--version");
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);
    if let Ok(out) = cmd.output() {
        if out.status.success() {
            ver = String::from_utf8_lossy(&out.stdout)
                .lines()
                .next()
                .unwrap_or("")
                .trim()
                .to_string();
        }
    }
    (true, bin_path.to_string_lossy().to_string(), ver)
}

fn parse_semver_tuple(s: &str) -> (u32, u32, u32) {
    let cleaned = s.trim().trim_start_matches(['v', 'V']);
    let mut parts = cleaned
        .split(['.', '-', '+'])
        .filter_map(|p| p.parse::<u32>().ok());
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

async fn system_setup_status_ep(State(st): State<AppState>) -> Json<Value> {
    let (agy_installed, agy_path, agy_version) =
        tokio::task::spawn_blocking(detect_agy_live)
            .await
            .unwrap_or((false, String::new(), String::new()));
    let ollama = providers::ollama_alive().await;
    let has_cli_profile = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .map(|h| PathBuf::from(h).join(".gemini").join("antigravity-cli").join("installation_id").exists())
        .unwrap_or(false);
    let auth_needed = st.auth_needed.load(Ordering::Relaxed) || (agy_installed && !has_cli_profile);
    Json(json!({
        "ok": true,
        "version": APP_VERSION,
        "agy_installed": agy_installed,
        "agy_path": agy_path,
        "agy_version": agy_version,
        "auth_needed": auth_needed,
        "auth_running": st.auth_running.load(Ordering::Relaxed),
        "ollama": ollama,
        "repo_url": format!("https://github.com/{}", GITHUB_REPO),
    }))
}

async fn system_install_agy_ep() -> Json<Value> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x00000010;
        let script = concat!(
            "$Host.UI.RawUI.WindowTitle = 'AgyDesk - Antigravity CLI Kurulumu'; ",
            "Clear-Host; ",
            "Write-Host '========================================================' -ForegroundColor Cyan; ",
            "Write-Host '   AgyDesk - Antigravity CLI (agy) Kolay Kurulum' -ForegroundColor Cyan; ",
            "Write-Host '========================================================' -ForegroundColor Cyan; ",
            "Write-Host ''; ",
            "Write-Host 'Hazir komut:' -ForegroundColor Gray; ",
            "Write-Host '  > irm https://antigravity.google/cli/install.ps1 | iex' -ForegroundColor Yellow; ",
            "Write-Host ''; ",
            "Read-Host 'Kurulumu baslatmak icin sadece ENTER tusuna basin (iptal icin pencereyi kapatin)' | Out-Null; ",
            "Write-Host ''; ",
            "Write-Host 'Kurulum baslatiliyor...' -ForegroundColor Cyan; ",
            "irm https://antigravity.google/cli/install.ps1 | iex; ",
            "Write-Host ''; ",
            "Write-Host 'Kurulum tamamlandi! Pencereyi kapatip AgyDesk icinde Tekrar Kontrol Et butonuna basin.' -ForegroundColor Green"
        );
        let res = std::process::Command::new("powershell.exe")
            .args(["-NoExit", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NEW_CONSOLE)
            .spawn();
        match res {
            Ok(_) => {
                store::add_log("setup", "⚡ Antigravity CLI (agy) PowerShell kurulum penceresi açıldı", "ok");
                return Json(json!({ "ok": true }));
            }
            Err(e) => {
                return Json(json!({ "ok": false, "error": e.to_string() }));
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Json(json!({ "ok": false, "error": "Otomatik kurulum penceresi yalnızca Windows'ta desteklenir." }))
    }
}

async fn system_update_check_ep() -> Json<Value> {
    let url = format!("https://api.github.com/repos/{}/releases/latest", GITHUB_REPO);
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(4))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return Json(json!({
                "ok": false,
                "current": APP_VERSION,
                "has_update": false,
                "error": e.to_string()
            }));
        }
    };
    let resp = client
        .get(&url)
        .header("User-Agent", format!("AgyDesk/{}", APP_VERSION))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await;
    match resp {
        Ok(r) if r.status().as_u16() == 404 => Json(json!({
            "ok": true,
            "current": APP_VERSION,
            "latest": APP_VERSION,
            "has_update": false,
            "no_release": true,
            "html_url": format!("https://github.com/{}/releases", GITHUB_REPO),
        })),
        Ok(r) if r.status().is_success() => {
            let body: Value = r.json().await.unwrap_or_else(|_| json!({}));
            let tag = body.get("tag_name").and_then(|v| v.as_str()).unwrap_or("").trim();
            let latest = tag.trim_start_matches(['v', 'V']);
            let has_update = !latest.is_empty() && parse_semver_tuple(latest) > parse_semver_tuple(APP_VERSION);
            Json(json!({
                "ok": true,
                "current": APP_VERSION,
                "latest": if latest.is_empty() { APP_VERSION } else { latest },
                "tag": tag,
                "has_update": has_update,
                "title": body.get("name").and_then(|v| v.as_str()).unwrap_or(tag),
                "notes": body.get("body").and_then(|v| v.as_str()).unwrap_or(""),
                "html_url": body.get("html_url").and_then(|v| v.as_str()).unwrap_or(&format!("https://github.com/{}/releases", GITHUB_REPO)),
                "published_at": body.get("published_at").and_then(|v| v.as_str()).unwrap_or(""),
            }))
        }
        Ok(r) => Json(json!({
            "ok": false,
            "current": APP_VERSION,
            "has_update": false,
            "error": format!("GitHub HTTP {}", r.status().as_u16()),
        })),
        Err(e) => Json(json!({
            "ok": false,
            "offline": true,
            "current": APP_VERSION,
            "has_update": false,
            "error": e.to_string(),
        })),
    }
}

async fn get_ui_state_ep() -> Json<Value> {
    Json(Value::Object(store::get_ui_state()))
}

async fn set_ui_state_ep(body: Bytes) -> Response {
    let Ok(Value::Object(map)) = serde_json::from_slice::<Value>(&body) else {
        return err_resp(StatusCode::BAD_REQUEST, "Geçersiz JSON nesnesi".to_string());
    };
    store::set_ui_state(&map);
    Json(json!({ "ok": true })).into_response()
}

#[derive(Deserialize, Default)]
struct VaultQuery {
    #[serde(default)]
    refresh: Option<String>,
}

async fn get_vault_cached(st: &AppState, force_refresh: bool) -> Value {
    if !force_refresh {
        if let Ok(guard) = st.vault_cache.lock() {
            if let Some((ts, val)) = guard.as_ref() {
                if ts.elapsed() < VAULT_CACHE_TTL {
                    return val.clone();
                }
            }
        }
    }
    let _scan_guard = st.vault_scan_lock.lock().await;
    if !force_refresh {
        if let Ok(guard) = st.vault_cache.lock() {
            if let Some((ts, val)) = guard.as_ref() {
                if ts.elapsed() < VAULT_CACHE_TTL {
                    return val.clone();
                }
            }
        }
    }
    let v = tokio::task::spawn_blocking(vault::scan_vault)
        .await
        .unwrap_or_else(|_| json!({}));
    if let Ok(mut guard) = st.vault_cache.lock() {
        *guard = Some((Instant::now(), v.clone()));
    }
    v
}

async fn get_vault_ep(
    State(st): State<AppState>,
    Query(q): Query<VaultQuery>,
) -> Json<Value> {
    let force = matches!(q.refresh.as_deref(), Some("1") | Some("true"));
    Json(get_vault_cached(&st, force).await)
}

async fn get_vault_summary_ep() -> Json<Value> {
    let v = tokio::task::spawn_blocking(vault::scan_vault_summary)
        .await
        .unwrap_or_else(|_| json!({}));
    Json(v)
}

async fn create_kasa_ep(
    State(st): State<AppState>,
    Json(r): Json<KasaCreateReq>,
) -> Response {
    match vault::create_kasa(&r.title, &r.tag, &r.desc, &r.icon, &r.space, &r.accent) {
        Ok(res) => {
            st.invalidate_vault_cache();
            store::add_log("vault", &format!("❖ Yeni kasa oluşturuldu: {}", r.title), "ok");
            st.emit("log", json!({}));
            Json(res).into_response()
        }
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn update_kasa_ep(
    State(st): State<AppState>,
    Json(r): Json<KasaUpdateReq>,
) -> Response {
    match vault::update_kasa(
        &r.key,
        r.title.as_deref(),
        r.tag.as_deref(),
        r.desc.as_deref(),
        r.icon.as_deref(),
        r.accent.as_deref(),
        r.space.as_deref(),
    ) {
        Ok(res) => {
            st.invalidate_vault_cache();
            let lbl = res
                .get("label")
                .and_then(|v| v.as_str())
                .unwrap_or(&r.key);
            store::add_log("vault", &format!("❖ Kasa güncellendi: {}", lbl), "ok");
            st.emit("log", json!({}));
            Json(res).into_response()
        }
        Err(e) if e.starts_with("Kasa bulunamadı:") => err_resp(StatusCode::NOT_FOUND, e),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn save_space_ep(
    State(st): State<AppState>,
    Json(r): Json<SpaceSaveReq>,
) -> Response {
    match vault::save_space(
        r.id.as_deref(),
        &r.title,
        &r.icon,
        &r.accent,
        &r.tag,
        &r.desc,
    ) {
        Ok(res) => {
            st.invalidate_vault_cache();
            let ttl = res
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or(&r.title);
            store::add_log("vault", &format!("🗂 Alan kaydedildi: {}", ttl), "ok");
            st.emit("log", json!({}));
            Json(res).into_response()
        }
        Err(e) if e.starts_with("Alan bulunamadı:") => err_resp(StatusCode::NOT_FOUND, e),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn delete_space_ep(
    State(st): State<AppState>,
    Query(q): Query<SpaceDelQuery>,
) -> Response {
    match vault::delete_space(&q.id) {
        Ok(res) => {
            st.invalidate_vault_cache();
            store::add_log("vault", &format!("🗂 Alan silindi: {}", q.id), "w");
            st.emit("log", json!({}));
            Json(res).into_response()
        }
        Err(e) if e.starts_with("Alan bulunamadı:") => err_resp(StatusCode::NOT_FOUND, e),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn update_root_doc_space_ep(
    State(st): State<AppState>,
    Json(r): Json<RootDocSpaceReq>,
) -> Response {
    match vault::update_root_doc_space(&r.rel, r.space.as_deref(), r.spaces.as_deref()) {
        Ok(res) => {
            st.invalidate_vault_cache();
            let sp = res
                .get("space")
                .and_then(|v| v.as_str())
                .unwrap_or("all");
            store::add_log(
                "vault",
                &format!("📌 Ortak kök belge kapsamı güncellendi: {} → {}", r.rel, sp),
                "ok",
            );
            st.emit("log", json!({}));
            Json(res).into_response()
        }
        Err(e) if e.starts_with("Dosya bulunamadı:") => err_resp(StatusCode::NOT_FOUND, e),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn create_folder_ep(
    State(st): State<AppState>,
    Json(r): Json<FolderCreateReq>,
) -> Response {
    match vault::create_folder(&r.parent, &r.name) {
        Ok(res) => {
            st.invalidate_vault_cache();
            let rel = res.get("rel").and_then(|v| v.as_str()).unwrap_or("");
            store::add_log("vault", &format!("📁 Yeni klasör oluşturuldu: {}", rel), "ok");
            st.emit("log", json!({}));
            Json(res).into_response()
        }
        Err(e) => {
            let code = if e.contains("bulunamadı") {
                StatusCode::NOT_FOUND
            } else {
                StatusCode::BAD_REQUEST
            };
            err_resp(code, e)
        }
    }
}

async fn move_vault_item_ep(
    State(st): State<AppState>,
    Json(r): Json<VaultMoveReq>,
) -> Response {
    match vault::move_item(&r.src, &r.target, &r.position) {
        Ok(res) => {
            st.invalidate_vault_cache();
            let moved = res.get("moved").and_then(|v| v.as_bool()).unwrap_or(false);
            let reordered = res.get("reordered").and_then(|v| v.as_bool()).unwrap_or(false);
            if moved {
                let old_rel = res.get("old_rel").and_then(|v| v.as_str()).unwrap_or("");
                let new_rel = res.get("new_rel").and_then(|v| v.as_str()).unwrap_or("");
                store::add_log("vault", &format!("📦 Taşındı: {} → {}", old_rel, new_rel), "ok");
                st.emit("log", json!({}));
            } else if reordered {
                let new_rel = res.get("new_rel").and_then(|v| v.as_str()).unwrap_or("");
                store::add_log("vault", &format!("↕ Sıralama güncellendi: {}", new_rel), "ok");
                st.emit("log", json!({}));
            }
            Json(res).into_response()
        }
        Err(e) => {
            let code = if e.contains("bulunamadı") {
                StatusCode::NOT_FOUND
            } else {
                StatusCode::BAD_REQUEST
            };
            err_resp(code, e)
        }
    }
}

async fn rename_vault_item_ep(
    State(st): State<AppState>,
    Json(r): Json<VaultRenameReq>,
) -> Response {
    match vault::rename_item(&r.rel, &r.new_name) {
        Ok(res) => {
            st.invalidate_vault_cache();
            let renamed = res.get("renamed").and_then(|v| v.as_bool()).unwrap_or(false);
            if renamed {
                let old_rel = res.get("old_rel").and_then(|v| v.as_str()).unwrap_or("");
                let new_rel = res.get("new_rel").and_then(|v| v.as_str()).unwrap_or("");
                store::add_log("vault", &format!("✏️ Yeniden adlandırıldı: {} → {}", old_rel, new_rel), "ok");
                st.emit("log", json!({}));
                if new_rel.to_lowercase().ends_with(".md") {
                    let rel_idx = new_rel.to_string();
                    std::thread::spawn(move || memory_graph::index_single_note(&rel_idx));
                }
            }
            Json(res).into_response()
        }
        Err(e) => {
            let code = if e.contains("bulunamadı") {
                StatusCode::NOT_FOUND
            } else {
                StatusCode::BAD_REQUEST
            };
            err_resp(code, e)
        }
    }
}

const TTS_WORKER_PY: &str = r#"import sys, os, json, asyncio, threading, edge_tts

def _watch_parent():
    try:
        sys.stdin.buffer.read()
    except Exception:
        pass
    os._exit(0)

threading.Thread(target=_watch_parent, daemon=True).start()

async def handle(reader, writer):
    try:
        line = await asyncio.wait_for(reader.readline(), timeout=10.0)
        if not line:
            return
        req = json.loads(line.decode('utf-8'))
        c = edge_tts.Communicate(req['text'], req['voice'], rate=req['rate'])
        async for ch in c.stream():
            if ch['type'] == 'audio':
                writer.write(ch['data'])
                await writer.drain()
    except Exception:
        pass
    finally:
        try:
            writer.close()
            await writer.wait_closed()
        except Exception:
            pass

async def main():
    srv = await asyncio.start_server(handle, '127.0.0.1', 0)
    port = srv.sockets[0].getsockname()[1]
    sys.stdout.write(f"PORT:{port}\n")
    sys.stdout.flush()
    async with srv:
        await srv.serve_forever()

asyncio.run(main())
"#;

fn normalize_tts_req(r: &TtsReq) -> Result<(String, String, String, String), Response> {
    let text = r.text.trim().to_string();
    if text.is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Okunacak metin boş".to_string()));
    }
    let text: String = text.chars().take(2500).collect();
    let voice = match r.voice.as_deref().unwrap_or("tr-TR-AhmetNeural").trim() {
        "tr-TR-AhmetNeural" => "tr-TR-AhmetNeural",
        "tr-TR-EmelNeural" => "tr-TR-EmelNeural",
        "en-US-AndrewMultilingualNeural" => "en-US-AndrewMultilingualNeural",
        "en-US-AvaMultilingualNeural" => "en-US-AvaMultilingualNeural",
        "en-US-EmmaMultilingualNeural" => "en-US-EmmaMultilingualNeural",
        "en-US-BrianMultilingualNeural" => "en-US-BrianMultilingualNeural",
        "en-US-AriaNeural" => "en-US-AriaNeural",
        "en-US-GuyNeural" => "en-US-GuyNeural",
        _ => "tr-TR-AhmetNeural",
    }
    .to_string();
    let rate = r
        .rate
        .as_deref()
        .map(str::trim)
        .filter(|s| {
            (s.starts_with('+') || s.starts_with('-'))
                && s.ends_with('%')
                && s.len() >= 3
                && s.len() <= 4
                && s[1..s.len() - 1].chars().all(|c| c.is_ascii_digit())
        })
        .unwrap_or("-5%")
        .to_string();
    let cache_key = format!("{}|{}|{}", voice, rate, text);
    Ok((text, voice, rate, cache_key))
}

fn tts_cache_get(st: &AppState, key: &str) -> Option<Vec<u8>> {
    if let Ok(cache) = st.tts_cache.lock() {
        if let Some((_, bytes)) = cache.iter().rev().find(|(k, _)| k == key) {
            return Some(bytes.clone());
        }
    }
    None
}

fn tts_cache_put(st: &AppState, key: String, bytes: Vec<u8>) {
    if bytes.is_empty() || bytes.len() > 512 * 1024 {
        return;
    }
    if let Ok(mut cache) = st.tts_cache.lock() {
        cache.retain(|(k, _)| k != &key);
        cache.push((key, bytes));
        if cache.len() > 48 {
            let excess = cache.len() - 48;
            cache.drain(0..excess);
        }
    }
}

async fn ensure_tts_worker(st: &AppState) -> Result<u16, String> {
    let mut guard = st.tts_worker.lock().await;
    if let Some(ref mut w) = *guard {
        if matches!(w.child.try_wait(), Ok(None)) {
            return Ok(w.port);
        }
        *guard = None;
    }

    let spawned = tokio::task::spawn_blocking(move || -> Result<TtsWorker, String> {
        use std::io::{BufRead, BufReader};
        use std::process::Stdio;
        let mut cmd = Command::new("python");
        cmd.args(["-u", "-c", TTS_WORKER_PY])
            .env("PYTHONUTF8", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Python TTS worker başlatılamadı: {}", e))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "TTS worker stdin alınamadı".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "TTS worker stdout alınamadı".to_string())?;
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        reader
            .read_line(&mut line)
            .map_err(|e| format!("TTS worker port okunamadı: {}", e))?;
        let port: u16 = line
            .trim()
            .strip_prefix("PORT:")
            .and_then(|p| p.parse::<u16>().ok())
            .ok_or_else(|| format!("TTS worker geçersiz port yanıtı: {}", line.trim()))?;
        Ok(TtsWorker {
            port,
            child,
            _stdin: stdin,
        })
    })
    .await
    .map_err(|e| e.to_string())??;

    let port = spawned.port;
    *guard = Some(spawned);
    Ok(port)
}

async fn connect_tts_worker(st: &AppState, payload: &str) -> Result<tokio::net::TcpStream, String> {
    use tokio::io::AsyncWriteExt;
    for attempt in 0..2 {
        let port = ensure_tts_worker(st).await?;
        match tokio::net::TcpStream::connect(("127.0.0.1", port)).await {
            Ok(mut stream) => {
                let mut req_line = String::with_capacity(payload.len() + 1);
                req_line.push_str(payload);
                req_line.push('\n');
                if stream.write_all(req_line.as_bytes()).await.is_ok() {
                    let _ = stream.flush().await;
                    return Ok(stream);
                }
            }
            Err(_) => {}
        }
        if attempt == 0 {
            let mut guard = st.tts_worker.lock().await;
            *guard = None;
        }
    }
    Err("Sıcak TTS worker bağlantısı kurulamadı".to_string())
}

async fn tts_stream_ep(State(st): State<AppState>, Query(r): Query<TtsReq>) -> Response {
    let (text, voice, rate, cache_key) = match normalize_tts_req(&r) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Some(bytes) = tts_cache_get(&st, &cache_key) {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "audio/mpeg")
            .header(header::CACHE_CONTROL, "no-store")
            .body(axum::body::Body::from(bytes))
            .unwrap_or_else(|_| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "Ses yanıtı oluşturulamadı".to_string()));
    }

    let payload = json!({ "text": text, "voice": voice, "rate": rate }).to_string();
    let mut stream = match connect_tts_worker(&st, &payload).await {
        Ok(s) => s,
        Err(e) => return err_resp(StatusCode::SERVICE_UNAVAILABLE, e),
    };

    let (tx, rx) = tokio::sync::mpsc::channel::<Result<Vec<u8>, std::io::Error>>(32);
    let st_cache = st.clone();
    tokio::spawn(async move {
        use tokio::io::AsyncReadExt;
        let mut buf = [0u8; 4096];
        let mut full = Vec::new();
        let mut cacheable = true;
        loop {
            match stream.read(&mut buf).await {
                Ok(0) => {
                    if cacheable && !full.is_empty() {
                        tts_cache_put(&st_cache, cache_key, full);
                    }
                    break;
                }
                Ok(n) => {
                    let chunk = buf[..n].to_vec();
                    if cacheable {
                        if full.len() + n <= 512 * 1024 {
                            full.extend_from_slice(&chunk);
                        } else {
                            cacheable = false;
                            full.clear();
                        }
                    }
                    if tx.send(Ok(chunk)).await.is_err() {
                        break;
                    }
                }
                Err(e) => {
                    let _ = tx.send(Err(e)).await;
                    break;
                }
            }
        }
    });

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "audio/mpeg")
        .header(header::CACHE_CONTROL, "no-store")
        .body(axum::body::Body::from_stream(
            tokio_stream::wrappers::ReceiverStream::new(rx),
        ))
        .unwrap_or_else(|_| {
            err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Ses akışı oluşturulamadı".to_string(),
            )
        })
}

async fn tts_ep(State(st): State<AppState>, Json(r): Json<TtsReq>) -> Response {
    let (text, voice, rate, cache_key) = match normalize_tts_req(&r) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    if let Some(bytes) = tts_cache_get(&st, &cache_key) {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "audio/mpeg")
            .header(header::CACHE_CONTROL, "no-store")
            .body(axum::body::Body::from(bytes))
            .unwrap_or_else(|_| err_resp(StatusCode::INTERNAL_SERVER_ERROR, "Ses yanıtı oluşturulamadı".to_string()));
    }

    let payload = json!({ "text": text, "voice": voice, "rate": rate }).to_string();
    let mut stream = match connect_tts_worker(&st, &payload).await {
        Ok(s) => s,
        Err(e) => return err_resp(StatusCode::SERVICE_UNAVAILABLE, e),
    };

    use tokio::io::AsyncReadExt;
    let mut bytes = Vec::new();
    match tokio::time::timeout(Duration::from_secs(25), stream.read_to_end(&mut bytes)).await {
        Ok(Ok(_)) if !bytes.is_empty() => {
            tts_cache_put(&st, cache_key, bytes.clone());
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "audio/mpeg")
                .header(header::CACHE_CONTROL, "no-store")
                .body(axum::body::Body::from(bytes))
                .unwrap_or_else(|_| {
                    err_resp(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "Ses yanıtı oluşturulamadı".to_string(),
                    )
                })
        }
        Ok(Ok(_)) => err_resp(StatusCode::SERVICE_UNAVAILABLE, "edge-tts ses üretemedi".to_string()),
        Ok(Err(e)) => err_resp(StatusCode::SERVICE_UNAVAILABLE, e.to_string()),
        Err(_) => err_resp(StatusCode::GATEWAY_TIMEOUT, "TTS zaman aşımı".to_string()),
    }
}

async fn get_note_ep(Query(q): Query<RelQuery>) -> Response {
    match vault::read_note(&q.rel) {
        Ok(res) => Json(res).into_response(),
        Err(e) => err_resp(StatusCode::NOT_FOUND, e),
    }
}

async fn save_note_ep(
    State(st): State<AppState>,
    Json(r): Json<NoteSaveReq>,
) -> Response {
    match vault::write_note(&r.rel, &r.content) {
        Ok(res) => {
            st.invalidate_vault_cache();
            let rel_idx = r.rel.clone();
            std::thread::spawn(move || memory_graph::index_single_note(&rel_idx));
            store::add_log("vault", &format!("💾 Not kaydedildi: {}", r.rel), "ok");
            st.emit("log", json!({}));
            Json(res).into_response()
        }
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn create_note_ep(
    State(st): State<AppState>,
    Json(r): Json<NoteCreateReq>,
) -> Response {
    match vault::create_note(&r.kasa, &r.title, &r.content) {
        Ok(res) => {
            st.invalidate_vault_cache();
            let rel = res.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if !rel.is_empty() {
                let rel_idx = rel.clone();
                std::thread::spawn(move || memory_graph::index_single_note(&rel_idx));
            }
            store::add_log("vault", &format!("📝 Yeni not oluşturuldu: {}", rel), "ok");
            st.emit("log", json!({}));
            Json(res).into_response()
        }
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn delete_note_ep(
    State(st): State<AppState>,
    Query(q): Query<RelQuery>,
) -> Response {
    match vault::delete_note(&q.rel) {
        Ok(res) => {
            st.invalidate_vault_cache();
            let rel_idx = q.rel.clone();
            std::thread::spawn(move || memory_graph::index_single_note(&rel_idx));
            store::add_log("vault", &format!("🗑 Not silindi: {}", q.rel), "w");
            st.emit("log", json!({}));
            Json(res).into_response()
        }
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn get_calendar_ep() -> Json<Value> {
    Json(json!(store::get_cal_events()))
}

async fn post_calendar_ep(
    State(st): State<AppState>,
    Json(r): Json<CalEventReq>,
) -> Response {
    if r.title.trim().is_empty() || !(1..=31).contains(&r.day) {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "Geçersiz gün veya başlık".to_string(),
        );
    }
    let ev = store::add_cal_event(r.day, &r.title, &r.kind, &r.kasa);
    store::add_log(
        "takvim",
        &format!("▦ Takvime eklendi ({} Kas): {}", r.day, r.title),
        "ok",
    );
    st.emit("log", json!({}));
    Json(ev).into_response()
}

async fn delete_calendar_ep(AxumPath(ev_id): AxumPath<i64>) -> Json<Value> {
    store::del_cal_event(ev_id);
    Json(json!({ "deleted": ev_id }))
}

async fn upload_asset_ep(
    State(st): State<AppState>,
    Query(q): Query<UploadQuery>,
    body: Bytes,
) -> Response {
    let note = q.note;
    let name = q.name;
    let res = tokio::task::spawn_blocking(move || vault::save_asset(&note, &name, &body))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(res) => {
            st.invalidate_vault_cache();
            Json(res).into_response()
        }
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn get_docx_ep(Query(q): Query<RelQuery>) -> Response {
    let rel = q.rel.clone();
    let res = tokio::task::spawn_blocking(move || vault::docx_to_html(&rel))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(res) => Json(res).into_response(),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn get_docx_pdf_ep(Query(q): Query<RelQuery>) -> Response {
    let rel = q.rel.clone();
    let res = tokio::task::spawn_blocking(move || vault::docx_to_pdf_bytes(&rel))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header(axum::http::header::CONTENT_TYPE, "application/pdf")
            .header(axum::http::header::CACHE_CONTROL, "no-store")
            .body(axum::body::Body::from(bytes))
            .unwrap_or_else(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string())),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn delete_docx_pdf_ep(Query(q): Query<RelQuery>) -> Response {
    vault::evict_docx_pdf(&q.rel);
    Json(json!({"ok": true})).into_response()
}

#[derive(Deserialize)]
struct LocalPathQuery {
    path: String,
}

fn apply_raw_sandbox_headers(mut resp: Response, path: &std::path::Path) -> Response {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let ct_low = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    resp.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    let is_html_or_xml = matches!(ext.as_str(), "html" | "htm" | "xhtml" | "xml" | "mhtml")
        || ct_low.starts_with("text/html")
        || ct_low.starts_with("application/xhtml")
        || ct_low.starts_with("application/xml")
        || ct_low.starts_with("text/xml");
    let is_svg_or_script = matches!(ext.as_str(), "svg" | "svgz" | "js" | "mjs" | "cjs")
        || ct_low.starts_with("image/svg")
        || ct_low.contains("javascript");
    if is_html_or_xml {
        resp.headers_mut().insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(
                "sandbox allow-scripts; default-src 'unsafe-inline' data: blob:; connect-src 'none'",
            ),
        );
    } else if is_svg_or_script {
        resp.headers_mut().insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(
                "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:",
            ),
        );
    }
    resp
}

async fn local_raw_file_ep(
    Query(q): Query<LocalPathQuery>,
    req: axum::extract::Request,
) -> Response {
    let Ok(p) = vault::resolve_preview_path(&q.path) else {
        return err_resp(StatusCode::BAD_REQUEST, "Geçersiz dosya yolu".to_string());
    };
    if !p.is_file() {
        return err_resp(StatusCode::NOT_FOUND, "Dosya bulunamadı".to_string());
    }
    match tower::ServiceExt::oneshot(ServeFile::new(p.clone()), req).await {
        Ok(r) => apply_raw_sandbox_headers(r.into_response(), &p),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn local_text_ep(Query(q): Query<LocalPathQuery>) -> Response {
    let path = q.path.clone();
    let res = tokio::task::spawn_blocking(move || vault::read_preview_text(&path))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(v) => Json(v).into_response(),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn get_pptx_ep(Query(q): Query<RelQuery>) -> Response {
    let rel = q.rel.clone();
    let res = tokio::task::spawn_blocking(move || vault::pptx_to_slides(&rel))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(val) => Json(val).into_response(),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn get_pptx_pdf_ep(Query(q): Query<RelQuery>) -> Response {
    let rel = q.rel.clone();
    let res = tokio::task::spawn_blocking(move || vault::pptx_to_pdf_bytes(&rel))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header(axum::http::header::CONTENT_TYPE, "application/pdf")
            .header(axum::http::header::CACHE_CONTROL, "no-store")
            .body(axum::body::Body::from(bytes))
            .unwrap_or_else(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string())),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn delete_pptx_pdf_ep(Query(q): Query<RelQuery>) -> Response {
    vault::evict_pptx_pdf(&q.rel);
    Json(json!({"ok": true})).into_response()
}

async fn get_xlsx_ep(Query(q): Query<RelQuery>) -> Response {
    let rel = q.rel.clone();
    let res = tokio::task::spawn_blocking(move || vault::xlsx_to_sheets(&rel))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(val) => Json(val).into_response(),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn get_xlsx_pdf_ep(Query(q): Query<RelQuery>) -> Response {
    let rel = q.rel.clone();
    let res = tokio::task::spawn_blocking(move || vault::xlsx_to_pdf_bytes(&rel))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header(axum::http::header::CONTENT_TYPE, "application/pdf")
            .header(axum::http::header::CACHE_CONTROL, "no-store")
            .body(axum::body::Body::from(bytes))
            .unwrap_or_else(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string())),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn delete_xlsx_pdf_ep(Query(q): Query<RelQuery>) -> Response {
    vault::evict_pptx_pdf(&q.rel);
    Json(json!({"ok": true})).into_response()
}

async fn get_pdf_info_ep(Query(q): Query<RelQuery>) -> Response {
    let rel = q.rel.clone();
    let res = tokio::task::spawn_blocking(move || vault::pdf_info(&rel))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(v) => Json(v).into_response(),
        Err(e) => err_resp(StatusCode::BAD_REQUEST, e),
    }
}

async fn raw_file_ep(
    AxumPath(rel): AxumPath<String>,
    req: axum::extract::Request,
) -> Response {
    let Ok(p) = vault::safe_path(&rel) else {
        return err_resp(StatusCode::BAD_REQUEST, "Geçersiz dosya yolu".to_string());
    };
    if !p.exists() {
        return err_resp(StatusCode::NOT_FOUND, "Dosya bulunamadı".to_string());
    }
    match tower::ServiceExt::oneshot(ServeFile::new(p.clone()), req).await {
        Ok(r) => apply_raw_sandbox_headers(r.into_response(), &p),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn get_chats_ep() -> Json<Value> {
    Json(json!(store::get_chat_msgs()))
}

async fn post_chat_ep(Json(r): Json<ChatMsgReq>) -> Json<Value> {
    store::add_chat_msg(&r.session, &r.w, &r.h);
    Json(json!({ "ok": true }))
}

#[derive(Deserialize, Default)]
struct QuotaQuery {
    #[serde(default)]
    refresh: Option<String>,
}

async fn quota_ep(Query(q): Query<QuotaQuery>) -> Json<Value> {
    let force = matches!(
        q.refresh.as_deref(),
        Some("1") | Some("true") | Some("yes")
    );
    let rows = tokio::task::spawn_blocking(move || store::quota_status_with(true, force))
        .await
        .unwrap_or_default();
    Json(json!(rows))
}

async fn get_log_ep() -> Json<Value> {
    Json(json!(store::get_log(60)))
}

async fn post_log_ep(State(st): State<AppState>, Json(r): Json<LogReq>) -> Json<Value> {
    store::add_log(&r.session, &r.msg, &r.kind);
    st.emit("log", json!({}));
    Json(json!({ "ok": true }))
}

async fn events_ep(
    State(st): State<AppState>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let rx = st.tx.subscribe();
    let stream = BroadcastStream::new(rx).filter_map(|msg| match msg {
        Ok(val) => Some(Ok(Event::default().data(val.to_string()))),
        Err(_) => None,
    });
    Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)).text("ping"))
}

async fn run_job(st: AppState, r: RunReq, mut dec: router::Decision) {
    let sess = r.session.clone();
    let init_step = if dec.provider == "local" {
        format!("{} çalışıyor… ({})", dec.label, dec.reason)
    } else {
        let eff = config::effective_effort(&dec.provider, &r.effort);
        format!("{} ({}) çalışıyor… ({})", dec.label, eff, dec.reason)
    };
    st.emit(
        "step",
        json!({
            "session": sess,
            "step": init_step
        }),
    );

    let conv_id = store::get_conv_id(&sess);
    let restricted_sess = config::is_restricted_session(&sess);
    let mem_enabled = r.memory_enabled;
    let mem_scope = if restricted_sess { "study" } else { "full" };
    let mem_surface: &'static str = if sess == "note" || sess.starts_with("note") {
        "agydesk_note"
    } else if restricted_sess {
        "agydesk_study"
    } else {
        "agydesk_ai"
    };
    let sources_c = r.sources.clone();
    let active_c = r.active_note.clone();
    let images_c = r.images.clone();
    let query_c = r.text.clone();
    let sess_c = sess.clone();
    let (raw_src_ctx, img_paths, mem_res_opt) = tokio::task::spawn_blocking(move || {
        let sc = vault::build_context_from_sources(&sources_c, active_c.as_deref());
        let imgs = vault::resolve_chat_images(&images_c);
        let mres = if mem_enabled {
            Some(memory_graph::query_memory_adaptive(
                &query_c,
                active_c.as_deref(),
                Some(&sess_c),
                mem_scope,
                mem_surface,
                1400,
                &std::collections::HashSet::new(),
                false,
                1.75,
            ))
        } else {
            None
        };
        (sc, imgs, mres)
    })
    .await
    .unwrap_or_else(|_| (String::new(), Vec::new(), None));
    let raw_mem_ctx = mem_res_opt
        .as_ref()
        .filter(|m| m.gate_open)
        .map(|m| m.context.clone())
        .unwrap_or_default();

    // Token guard: skip resending identical source context when continuing an existing conversation.
    let src_ctx = if raw_src_ctx.is_empty() {
        String::new()
    } else {
        let h = hash_str(&raw_src_ctx);
        let unchanged = if conv_id.is_some() {
            st.src_hashes
                .lock()
                .ok()
                .and_then(|m| m.get(&sess).copied())
                == Some(h)
        } else {
            false
        };
        if let Ok(mut m) = st.src_hashes.lock() {
            m.insert(sess.clone(), h);
        }
        if unchanged {
            String::new()
        } else {
            raw_src_ctx
        }
    };

    // Token guard: skip resending identical memory graph block on consecutive turns.
    let mem_ctx = if raw_mem_ctx.is_empty() {
        String::new()
    } else {
        let h = hash_str(&raw_mem_ctx);
        let unchanged = if conv_id.is_some() {
            st.mem_hashes
                .lock()
                .ok()
                .and_then(|m| m.get(&sess).copied())
                == Some(h)
        } else {
            false
        };
        if let Ok(mut m) = st.mem_hashes.lock() {
            m.insert(sess.clone(), h);
        }
        if unchanged {
            String::new()
        } else {
            if let Some(ref mres) = mem_res_opt {
                if mres.gate_open {
                    st.emit(
                        "memory_hit",
                        json!({
                            "session": sess,
                            "surface": mem_surface,
                            "chars": mres.chars,
                            "est_tokens": mres.est_tokens,
                            "latency_ms": mres.latency_ms,
                            "top_score": mres.top_score,
                            "nodes": mres.fired_nodes,
                            "memories": mres.memories,
                            "pinned": mres.pinned
                        }),
                    );
                }
            }
            raw_mem_ctx
        }
    };
    if let Some(ref mres) = mem_res_opt {
        if !mres.gate_open && mres.decision_zone == "gray_zone" && !mres.suggestions.is_empty() {
            st.emit(
                "memory_suggest",
                json!({
                    "session": sess,
                    "surface": mem_surface,
                    "top_score": mres.top_score,
                    "threshold": mres.effective_threshold,
                    "suggestions": mres.suggestions
                }),
            );
        }
        let q_prev: String = r.text.trim().chars().take(64).collect();
        let top_n = mres
            .fired_nodes
            .first()
            .and_then(|n| n.get("title").and_then(|v| v.as_str()))
            .unwrap_or("")
            .to_string();
        let (g_open, e_tok, s_reason) = if !mres.gate_open {
            let sr = if mres.decision_zone == "gray_zone" {
                "gray_zone"
            } else {
                "below_threshold"
            };
            (false, 0usize, sr)
        } else if mem_ctx.is_empty() {
            (false, 0usize, "dedup")
        } else {
            (true, mres.est_tokens, "ok")
        };
        let ts_now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        memory_graph::log_telemetry_event(&memory_graph::TelemetryEvent {
            ts: ts_now,
            source: "agydesk".into(),
            query_preview: q_prev,
            gate_open: g_open,
            top_score: mres.top_score,
            est_tokens: e_tok,
            latency_ms: mres.latency_ms,
            top_node: top_n,
            skip_reason: s_reason.into(),
        });
    }

    let img_ctx = vault::build_image_prompt_block(&img_paths);
    let trimmed_req = r.text.trim();
    let is_browser_cmd = r.skill.as_deref() == Some("browser")
        || trimmed_req
            .to_ascii_lowercase()
            .starts_with("/browser");
    let browser_ctx = if is_browser_cmd && config::is_study_session(&sess) {
        if let Ok(mut grants) = st.guard_grants.lock() {
            grants
                .entry(sess.clone())
                .or_default()
                .insert("browser".to_string());
        }
        "[AÇIK CHROME TARAYICI MODU (/browser aktif — oturum izni verildi): Kullanıcının şu an açık olan Chrome penceresine `chrome-devtools` MCP araçlarıyla bağlan (`list_pages` ile açık sekmeleri gör, ilgili sekmeyi `select_page` ile seç, `take_snapshot` / `take_screenshot` / `evaluate_script` / `click` / `fill` / `navigate_page` kullan). Yeni izole tarayıcı açma, kullanıcının açık Chrome penceresini kullan.]\n\n"
    } else {
        ""
    };
    let user_text = if trimmed_req.is_empty() && !img_paths.is_empty() {
        "Eklenen görseli incele ve içeriğini açıkla.".to_string()
    } else if is_browser_cmd {
        let rest = trimmed_req
            .strip_prefix("/browser")
            .or_else(|| trimmed_req.strip_prefix("/Browser"))
            .or_else(|| trimmed_req.strip_prefix("/BROWSER"))
            .unwrap_or(trimmed_req)
            .trim();
        if rest.is_empty() {
            "Şu an açık olan Chrome penceremdeki aktif sekmeyi listele ve içeriğini kısaca özetle.".to_string()
        } else {
            rest.to_string()
        }
    } else {
        r.text.clone()
    };
    let base_prompt = format!("{}{}{}{}{}", browser_ctx, mem_ctx, src_ctx, img_ctx, user_text);
    let base_prompt = if conv_id.is_none() {
        if let Some(compact_ctx) = store::pop_compact_ctx(&sess) {
            format!(
                "[Önceki Sohbetin Sıkıştırılmış Özeti]\n{}\n\n[Yeni Kullanıcı İsteği]\n{}",
                compact_ctx, base_prompt
            )
        } else {
            base_prompt
        }
    } else {
        base_prompt
    };
    let prompt = if conv_id.is_none() {
        format!("{}{}", ws_hint_for(&sess), base_prompt)
    } else {
        base_prompt
    };
    let log_text = if r.text.trim().is_empty() && !img_paths.is_empty() {
        format!("[{} görsel]", img_paths.len())
    } else {
        r.text.clone()
    };

    let st_step = st.clone();
    let sess_step = sess.clone();
    let on_step = move |s: String| {
        st_step.emit(
            "step",
            json!({
                "session": sess_step,
                "step": s
            }),
        );
    };

    let st_delta = st.clone();
    let sess_delta = sess.clone();
    let on_delta = move |d: String| {
        st_delta.emit(
            "delta",
            json!({
                "session": sess_delta,
                "delta": d
            }),
        );
    };

    let turn_started = std::time::SystemTime::now();
    let mut failover_prov: Option<(String, String)> = None;
    let res = providers::complete(
        dec.provider.clone(),
        prompt,
        img_paths,
        sess.clone(),
        r.mode.clone(),
        r.effort.clone(),
        conv_id,
        on_step,
        on_delta,
        |new_p, why| {
            failover_prov = Some((new_p, why));
        },
    )
    .await;

    if let Some((np, why)) = failover_prov {
        dec.label = provider_spec(&np).label.to_string();
        dec.provider = np;
        dec.reason = why;
        dec.fallback = true;
    }

    let used_effort: Option<&str> = if dec.provider == "local" {
        None
    } else {
        Some(config::effective_effort(&dec.provider, &r.effort))
    };

    match res {
        Ok((text, tokens, real, new_conv)) => {
            if dec.provider != "local" && real {
                st.auth_needed.store(false, Ordering::Relaxed);
            }
            if let Some(ref cid) = new_conv {
                store::set_conv_id(&sess, Some(cid));
            }
            if real {
                store::record_usage(&dec.provider, tokens, true);
                if mem_enabled {
                    let s_m = sess.clone();
                    let u_m = user_text.clone();
                    let a_m = text.clone();
                    let n_m = r.active_note.clone();
                    let turn_scope = if restricted_sess {
                        "study"
                    } else if n_m.is_some() {
                        "global"
                    } else {
                        "project"
                    };
                    let ov_pack = if !mem_ctx.is_empty() {
                        mem_res_opt.as_ref().filter(|m| m.gate_open).map(|m| {
                            (m.fired_nodes.clone(), m.memories.clone(), m.pinned.clone())
                        })
                    } else {
                        None
                    };
                    std::thread::spawn(move || {
                        memory_graph::record_turn_memory_scoped(
                            &s_m,
                            turn_scope,
                            &u_m,
                            &a_m,
                            n_m.as_deref(),
                        );
                        if let Some((ov_nodes, ov_mems, ov_pins)) = ov_pack {
                            let _ = memory_graph::record_reply_overlap(
                                mem_surface,
                                &a_m,
                                &ov_nodes,
                                &ov_mems,
                                &ov_pins,
                            );
                        }
                    });
                }
            }
            let demo_suffix = if real { "" } else { ", DEMO" };
            store::add_log(
                &sess,
                &format!("✓ Tamamlandı ({}{}): {}", dec.label, demo_suffix, log_text),
                "ok",
            );
            if st.tx.receiver_count() == 0 {
                store::add_chat_msg(&sess, "a", &text);
            }
            let cached_quota = store::quota_status();
            let reply_for_scan = text.clone();
            let touched_files = tokio::task::spawn_blocking(move || {
                detect_touched_files(&reply_for_scan, turn_started)
            })
            .await
            .unwrap_or_default();
            st.emit(
                "done",
                json!({
                    "session": sess,
                    "reply": text,
                    "real": real,
                    "tokens": tokens,
                    "conv_id": new_conv,
                    "route": dec,
                    "effort": used_effort,
                    "quota": cached_quota,
                    "touched_files": touched_files
                }),
            );
            st.emit("log", json!({}));
            let st_q = st.clone();
            tokio::spawn(async move {
                if let Ok(fresh) = tokio::task::spawn_blocking(|| store::quota_status_with(true, true)).await {
                    st_q.emit("quota", json!({ "quota": fresh }));
                }
            });
        }
        Err(e) => {
            let auth_req = providers::is_auth_error(&e);
            let ollama_ok = if auth_req {
                st.auth_needed.store(true, Ordering::Relaxed);
                providers::ollama_alive().await
            } else {
                false
            };
            store::add_log(&sess, &format!("✗ Hata ({}): {}", dec.label, e), "w");
            let cached_quota = store::quota_status();
            st.emit(
                "error",
                json!({
                    "session": sess,
                    "error": e,
                    "code": if auth_req { "auth_required" } else { "provider_error" },
                    "ollama_available": ollama_ok,
                    "quota": cached_quota
                }),
            );
            st.emit("log", json!({}));
            let st_q = st.clone();
            tokio::spawn(async move {
                if let Ok(fresh) = tokio::task::spawn_blocking(|| store::quota_status_with(true, true)).await {
                    st_q.emit("quota", json!({ "quota": fresh }));
                }
            });
        }
    }

    if let Ok(mut tasks) = st.tasks.lock() {
        tasks.remove(&sess);
    }
    if let Ok(mut steps) = st.steps.lock() {
        steps.remove(&sess);
    }
}

async fn run_ep(State(st): State<AppState>, Json(r): Json<RunReq>) -> Response {
    if r.text.trim().is_empty() && r.images.is_empty() {
        return err_resp(
            StatusCode::BAD_REQUEST,
            "Mesaj veya görsel boş olamaz".to_string(),
        );
    }
    if let Ok(tasks) = st.tasks.lock() {
        if tasks.contains_key(&r.session) {
            return err_resp(StatusCode::CONFLICT, "Oturum meşgul".to_string());
        }
    }
    let log_text = if r.text.trim().is_empty() {
        format!("[{} görsel]", r.images.len())
    } else {
        r.text.clone()
    };
    let risk = permissions::classify(&r.text, r.skill.as_deref());
    if !r.approved && permissions::needs_approval(&r.mode, risk, &r.allow) {
        store::add_log(
            &r.session,
            &format!("⏸ Onay bekleniyor ({}): {}", risk, log_text),
            "w",
        );
        st.emit("log", json!({}));
        return Json(json!({ "status": "approval", "risk": risk })).into_response();
    }
    if r.mode == "r" && risk == "risky" {
        store::add_log(
            &r.session,
            &format!("⚠ YOLO: riskli işlem onaysız çalıştı: {}", log_text),
            "w",
        );
    }
    if risk != "safe" && !config::is_restricted_session(&r.session) {
        let ws = WORKSPACE.clone();
        let snap = tokio::task::spawn_blocking(move || checkpoints::snapshot(&ws))
            .await
            .ok()
            .flatten();
        if let Some(reference) = snap {
            store::add_checkpoint(&r.session, &reference, &log_text);
            let cp = store::pending_checkpoints(&r.session).len();
            store::add_log(
                &r.session,
                &format!("● Checkpoint alındı (#{}) → {}", cp, log_text),
                "ok",
            );
        } else {
            store::add_log(
                &r.session,
                "● Checkpoint alınamadı (git deposu yok)",
                "w",
            );
        }
    }

    let dec = if let Some(fp) = r.force_provider.as_deref().filter(|s| !s.trim().is_empty()) {
        let restricted = config::is_restricted_session(&r.session);
        let allowed = match fp {
            "local" | "gemini-hydrogen" | "gemini-neon" => true,
            "gemini-argon" | "claude-sonnet" | "claude-opus" => !restricted,
            _ => false,
        };
        if allowed {
            let spec = provider_spec(fp);
            router::Decision {
                provider: spec.id.to_string(),
                label: spec.label.to_string(),
                reason: format!("Kullanıcı {} modelini seçti", spec.label),
                fallback: fp == "local",
            }
        } else {
            router::route_for_session(
                &r.session,
                &r.text,
                r.skill.as_deref(),
                !r.images.is_empty(),
                store::used_pct,
            )
        }
    } else {
        if providers::agy_available() {
            tokio::spawn(async {
                let _ = tokio::task::spawn_blocking(|| store::fetch_agy_usage(false)).await;
            });
        }
        router::route_for_session(
            &r.session,
            &r.text,
            r.skill.as_deref(),
            !r.images.is_empty(),
            store::used_pct,
        )
    };
    store::add_log(
        &r.session,
        &format!("İş başladı → {}: {}", dec.label, log_text),
        "",
    );
    let cps_count = store::pending_checkpoints(&r.session).len();
    let sess = r.session.clone();
    let dec_ret = dec.clone();
    let st_clone = st.clone();

    let handle = tokio::spawn(async move {
        run_job(st_clone, r, dec).await;
    });
    if let Ok(mut tasks) = st.tasks.lock() {
        tasks.insert(sess, handle);
    }
    st.emit("log", json!({}));

    Json(json!({
        "status": "started",
        "route": dec_ret,
        "risk": risk,
        "checkpoints": cps_count
    }))
    .into_response()
}

async fn stop_ep(State(st): State<AppState>, Json(r): Json<SessionReq>) -> Json<Value> {
    let killed = providers::kill_session_proc(&r.session);
    let mut aborted = false;
    if let Ok(mut tasks) = st.tasks.lock() {
        if let Some(h) = tasks.remove(&r.session) {
            h.abort();
            aborted = true;
        }
    }
    if let Ok(mut steps) = st.steps.lock() {
        steps.remove(&r.session);
    }
    cancel_guard_approvals_for_session(&st, &r.session);
    store::add_log(&r.session, "■ Acil durdurma", "w");
    st.emit("log", json!({}));
    Json(json!({ "stopped": killed || aborted }))
}

async fn clear_ep(State(st): State<AppState>, Json(r): Json<SessionReq>) -> Json<Value> {
    providers::kill_session_proc(&r.session);
    cancel_guard_approvals_for_session(&st, &r.session);
    if let Ok(mut g) = st.guard_grants.lock() {
        g.remove(&r.session);
    }
    store::set_conv_id(&r.session, None);
    store::set_compact_ctx(&r.session, None);
    store::clear_chat_msgs(&r.session);
    if let Ok(mut m) = st.src_hashes.lock() {
        m.remove(&r.session);
    }
    if let Ok(mut m) = st.mem_hashes.lock() {
        m.remove(&r.session);
    }
    store::add_log(&r.session, "🧹 Oturum bağlamı sıfırlandı", "m");
    st.emit("log", json!({}));
    Json(json!({ "cleared": true }))
}

const COMPACT_PROMPT: &str = "Bu sohbeti yeni ve temiz bir oturuma aktarmak için sıkıştırılmış teknik özet çıkar. Sadece şunları kısa maddeler halinde yaz: (1) Ana amaç ve çözülen konular, (2) Alınan kararlar ve değiştirilen dosya/sembol adları, (3) Açık kalan işler veya önemli kısıtlar. Gereksiz sohbet cümlelerini atla.";

async fn compact_ep(State(st): State<AppState>, Json(r): Json<CompactReq>) -> Response {
    let conv_id = store::get_conv_id(&r.session);
    if conv_id.is_none() {
        let recent: Vec<String> = r
            .recent_msgs
            .iter()
            .map(|m| m.trim().to_string())
            .filter(|m| !m.is_empty())
            .collect();
        let tail: Vec<&str> = recent
            .iter()
            .rev()
            .take(5)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .map(|s| s.as_str())
            .collect();
        let summary = if tail.is_empty() {
            "(henüz içerik yok)".to_string()
        } else {
            tail.join(" · ")
        };
        store::clear_chat_msgs(&r.session);
        return Json(json!({
            "compacted": true,
            "real": false,
            "summary": summary,
            "label": "yerel özetleyici",
            "tokens": 0
        }))
        .into_response();
    }

    let mut dec = router::route_for_session(
        &r.session,
        "Bu konuşmayı özetle",
        Some("compact"),
        false,
        store::used_pct,
    );
    let mut failover_prov: Option<(String, String)> = None;
    let res = providers::complete(
        dec.provider.clone(),
        COMPACT_PROMPT.to_string(),
        Vec::new(),
        r.session.clone(),
        "y".to_string(),
        "low".to_string(),
        conv_id,
        |_| {},
        |_| {},
        |new_p, why| {
            failover_prov = Some((new_p, why));
        },
    )
    .await;

    if let Some((np, why)) = failover_prov {
        dec.label = provider_spec(&np).label.to_string();
        dec.provider = np;
        dec.reason = why;
        dec.fallback = true;
    }

    let (text, tokens, real, _) = match res {
        Ok(v) => v,
        Err(e) => {
            return err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Bağlam sıkıştırma başarısız: {}", e),
            );
        }
    };

    let summary = text.trim().to_string();
    if !real || summary.is_empty() {
        return err_resp(
            StatusCode::BAD_GATEWAY,
            "Modelden gerçek özet alınamadı; mevcut oturum korundu.".to_string(),
        );
    }

    store::record_usage(&dec.provider, tokens, true);
    store::set_conv_id(&r.session, None);
    store::set_compact_ctx(&r.session, Some(&summary));
    store::clear_chat_msgs(&r.session);
    store::add_log(
        &r.session,
        &format!("🗜 Bağlam sıkıştırıldı ({})", dec.label),
        "m",
    );
    st.emit("log", json!({}));
    Json(json!({
        "compacted": true,
        "real": true,
        "summary": summary,
        "label": dec.label,
        "tokens": tokens
    }))
    .into_response()
}

#[derive(Deserialize)]
struct GuardApproveReq {
    session: String,
    #[serde(default)]
    tool: String,
    #[serde(default)]
    action: String,
    #[serde(default)]
    root_key: String,
    #[serde(default)]
    root_label: String,
    #[serde(default)]
    path: String,
    #[serde(default)]
    dst_path: Option<String>,
}

#[derive(Deserialize)]
struct GuardDecideReq {
    id: String,
    #[serde(default)]
    session: String,
    allow: bool,
    #[serde(default)]
    remember: bool,
    #[serde(default)]
    root_key: Option<String>,
}

const CLIENT_FOCUS_TTL: Duration = Duration::from_secs(35);

#[derive(Deserialize)]
struct ClientFocusReq {
    #[serde(default)]
    win_id: String,
    #[serde(default)]
    focused: bool,
}

fn has_focused_client(st: &AppState) -> bool {
    let now = Instant::now();
    if let Ok(mut map) = st.focused_clients.lock() {
        map.retain(|_, ts| now.saturating_duration_since(*ts) <= CLIENT_FOCUS_TTL);
        return !map.is_empty();
    }
    false
}

async fn client_focus_ep(State(st): State<AppState>, Json(r): Json<ClientFocusReq>) -> Json<Value> {
    let key = if r.win_id.trim().is_empty() {
        "default".to_string()
    } else {
        r.win_id.trim().to_string()
    };
    let now = Instant::now();
    let active_count = if let Ok(mut map) = st.focused_clients.lock() {
        map.retain(|_, ts| now.saturating_duration_since(*ts) <= CLIENT_FOCUS_TTL);
        if r.focused {
            map.insert(key, now);
        } else {
            map.remove(&key);
        }
        map.len()
    } else {
        0
    };
    Json(json!({ "ok": true, "focused_count": active_count }))
}

#[cfg(target_os = "windows")]
fn is_agydesk_pid(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    if pid == std::process::id() {
        return true;
    }
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
        fn QueryFullProcessImageNameW(
            h_process: isize,
            dw_flags: u32,
            lp_exe_name: *mut u16,
            lpdw_size: *mut u32,
        ) -> i32;
        fn CloseHandle(h_object: isize) -> i32;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle == 0 {
            return false;
        }
        let mut buf = [0u16; 512];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size);
        CloseHandle(handle);
        if ok != 0 && size > 0 {
            let path = String::from_utf16_lossy(&buf[..size as usize]);
            let name = path.rsplit(['\\', '/']).next().unwrap_or(&path);
            if name.eq_ignore_ascii_case("agydesk.exe") {
                return true;
            }
        }
        false
    }
}

#[cfg(target_os = "windows")]
fn hwnd_is_agydesk(hwnd: isize) -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
        fn GetWindowTextW(hwnd: isize, lp_string: *mut u16, n_max_count: i32) -> i32;
    }
    unsafe {
        if hwnd == 0 {
            return false;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if is_agydesk_pid(pid) {
            return true;
        }
        let mut buf = [0u16; 256];
        let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if len > 0 {
            let title = String::from_utf16_lossy(&buf[..len as usize]);
            if title.contains("AgyDesk") {
                return true;
            }
        }
        false
    }
}

#[cfg(target_os = "windows")]
fn is_agydesk_foreground() -> bool {
    const GA_ROOTOWNER: u32 = 3;
    #[link(name = "user32")]
    extern "system" {
        fn GetForegroundWindow() -> isize;
        fn IsIconic(hwnd: isize) -> i32;
        fn GetAncestor(hwnd: isize, ga_flags: u32) -> isize;
    }
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd == 0 || IsIconic(hwnd) != 0 {
            return false;
        }
        if hwnd_is_agydesk(hwnd) {
            return true;
        }
        let root = GetAncestor(hwnd, GA_ROOTOWNER);
        if root != 0 && root != hwnd && IsIconic(root) == 0 && hwnd_is_agydesk(root) {
            return true;
        }
        false
    }
}

#[cfg(not(target_os = "windows"))]
fn is_agydesk_foreground() -> bool {
    true
}

#[cfg(target_os = "windows")]
fn send_windows_toast(title: String, body: String) {
    std::thread::spawn(move || {
        let ps = r#"
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$t = [System.Security.SecurityElement]::Escape($env:AGY_TOAST_TITLE)
$b = [System.Security.SecurityElement]::Escape($env:AGY_TOAST_BODY)
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast duration='long'><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>")
$toast = New-Object Windows.UI.Notifications.ToastNotification $xml
$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)
"#;
        let mut cmd = Command::new("powershell");
        cmd.args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps])
            .env("AGY_TOAST_TITLE", title)
            .env("AGY_TOAST_BODY", body)
            .creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.output();
    });
}

#[cfg(not(target_os = "windows"))]
fn send_windows_toast(_title: String, _body: String) {}

fn cancel_guard_approvals_for_session(st: &AppState, session: &str) {
    let mut cancelled_ids = Vec::new();
    if let Ok(mut pending) = st.guard_pending.lock() {
        let keys: Vec<String> = pending
            .iter()
            .filter(|(_, (s, _))| s == session)
            .map(|(k, _)| k.clone())
            .collect();
        for k in keys {
            if let Some((_, tx)) = pending.remove(&k) {
                let _ = tx.send(false);
                cancelled_ids.push(k);
            }
        }
    }
    if let Ok(mut meta) = st.guard_meta.lock() {
        for id in &cancelled_ids {
            meta.remove(id);
        }
    }
    for id in cancelled_ids {
        st.emit(
            "guard_approval_done",
            json!({ "id": id, "session": session, "allow": false }),
        );
    }
}

async fn guard_pending_ep(State(st): State<AppState>) -> Json<Value> {
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let items: Vec<Value> = if let Ok(mut meta) = st.guard_meta.lock() {
        meta.retain(|_, v| v.get("expires_at").and_then(|x| x.as_u64()).unwrap_or(0) > now_ms);
        meta.values().cloned().collect()
    } else {
        Vec::new()
    };
    Json(json!({ "items": items }))
}

async fn guard_approve_ep(State(st): State<AppState>, Json(r): Json<GuardApproveReq>) -> Json<Value> {
    if !r.session.is_empty() && !r.root_key.is_empty() {
        if let Ok(grants) = st.guard_grants.lock() {
            if grants
                .get(&r.session)
                .map(|set| set.contains(&r.root_key))
                .unwrap_or(false)
            {
                return Json(json!({ "decision": "allow" }));
            }
        }
    }

    let timeout_sec: u64 = 120;
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let expires_at = now_ms.saturating_add(timeout_sec * 1000);

    let seq = st.guard_seq.fetch_add(1, Ordering::Relaxed) + 1;
    let req_id = format!("g_{}", seq);
    let (tx, rx) = oneshot::channel::<bool>();
    if let Ok(mut pending) = st.guard_pending.lock() {
        pending.insert(req_id.clone(), (r.session.clone(), tx));
    }

    let payload = json!({
        "id": req_id,
        "session": r.session,
        "tool": r.tool,
        "action": r.action,
        "root_key": r.root_key,
        "root_label": r.root_label,
        "path": r.path,
        "dst_path": r.dst_path,
        "timeout_sec": timeout_sec,
        "expires_at": expires_at,
    });
    if let Ok(mut meta) = st.guard_meta.lock() {
        meta.insert(req_id.clone(), payload.clone());
    }

    st.emit("guard_approval", payload);

    if !is_agydesk_foreground() && !has_focused_client(&st) {
        let title = if r.root_key == "shell" {
            "AgyStudy · Terminal Komutu Onayı".to_string()
        } else if r.root_key == "browser" {
            "AgyStudy · Chrome Erişim Onayı".to_string()
        } else {
            format!(
                "AgyStudy · Erişim Onayı ({})",
                if r.root_label.is_empty() { "Klasör" } else { &r.root_label }
            )
        };
        let detail = if !r.path.is_empty() {
            let short: String = r.path.chars().take(110).collect();
            format!("{} — {} ({} sn içinde onay bekliyor)", r.action, short, timeout_sec)
        } else {
            format!("{} ({} sn içinde onay bekliyor)", r.action, timeout_sec)
        };
        send_windows_toast(title, detail);
    }

    match tokio::time::timeout(Duration::from_secs(timeout_sec), rx).await {
        Ok(Ok(true)) => {
            if let Ok(mut meta) = st.guard_meta.lock() {
                meta.remove(&req_id);
            }
            Json(json!({ "decision": "allow" }))
        }
        Ok(Ok(false)) => {
            if let Ok(mut meta) = st.guard_meta.lock() {
                meta.remove(&req_id);
            }
            Json(json!({
                "decision": "deny",
                "reason": "Kullanıcı bu erişimi/işlemi reddetti."
            }))
        }
        _ => {
            if let Ok(mut pending) = st.guard_pending.lock() {
                pending.remove(&req_id);
            }
            if let Ok(mut meta) = st.guard_meta.lock() {
                meta.remove(&req_id);
            }
            st.emit(
                "guard_approval_done",
                json!({ "id": req_id, "session": r.session, "allow": false }),
            );
            Json(json!({
                "decision": "deny",
                "reason": "Erişim/işlem onayı zaman aşımına uğradı veya iptal edildi."
            }))
        }
    }
}

async fn guard_decide_ep(State(st): State<AppState>, Json(r): Json<GuardDecideReq>) -> Json<Value> {
    let mut sess = r.session.clone();
    if let Ok(mut pending) = st.guard_pending.lock() {
        if let Some((s, tx)) = pending.remove(&r.id) {
            if sess.is_empty() {
                sess = s;
            }
            if r.allow && r.remember {
                if let Some(rk) = r.root_key.as_deref().filter(|k| !k.is_empty()) {
                    if let Ok(mut grants) = st.guard_grants.lock() {
                        grants
                            .entry(sess.clone())
                            .or_default()
                            .insert(rk.to_string());
                    }
                }
            }
            let _ = tx.send(r.allow);
        }
    }
    if let Ok(mut meta) = st.guard_meta.lock() {
        meta.remove(&r.id);
    }
    st.emit(
        "guard_approval_done",
        json!({ "id": r.id, "session": sess, "allow": r.allow }),
    );
    Json(json!({ "ok": true }))
}

#[derive(Deserialize)]
struct MemoryQueryParams {
    #[serde(default)]
    q: String,
    #[serde(default)]
    active: Option<String>,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    threshold: Option<f64>,
}

#[derive(Deserialize)]
struct MemoryDoctorParams {
    #[serde(default)]
    prune: Option<String>,
}

#[derive(Deserialize)]
struct MemoryPinReq {
    #[serde(default)]
    scope: String,
    topic: String,
    content: String,
    #[serde(default)]
    tags: String,
    #[serde(default = "default_true")]
    write_md: bool,
}

#[derive(Deserialize)]
struct MemoryDeleteReq {
    kind: String,
    id: i64,
}

#[derive(Deserialize)]
struct MemoryBlockReq {
    kind: String,
    key: String,
    #[serde(default)]
    reason: String,
    #[serde(default = "default_true")]
    add: bool,
}

async fn memory_stats_ep() -> Json<Value> {
    Json(memory_graph::get_stats())
}

async fn memory_reindex_ep() -> Json<Value> {
    match tokio::task::spawn_blocking(memory_graph::sync_vault_index).await {
        Ok(Ok(stats)) => Json(json!({ "ok": true, "stats": stats })),
        Ok(Err(e)) => Json(json!({ "ok": false, "error": e })),
        Err(e) => Json(json!({ "ok": false, "error": e.to_string() })),
    }
}

async fn memory_query_ep(Query(p): Query<MemoryQueryParams>) -> Json<Value> {
    let scope = p.scope.unwrap_or_else(|| "full".to_string());
    let thresh = p.threshold.unwrap_or(1.65);
    let res = tokio::task::spawn_blocking(move || {
        memory_graph::debug_query_scoped(&p.q, p.active.as_deref(), &scope, thresh)
    })
    .await
    .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }));
    Json(res)
}

async fn memory_doctor_ep(Query(p): Query<MemoryDoctorParams>) -> Json<Value> {
    let prune = matches!(p.prune.as_deref(), Some("1") | Some("true"));
    let res = tokio::task::spawn_blocking(move || memory_graph::run_doctor(prune))
        .await
        .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }));
    Json(res)
}

#[derive(Deserialize)]
struct MemoryGraphParams {
    focus: Option<String>,
    scope: Option<String>,
    limit: Option<usize>,
}

async fn memory_graph_ep(Query(p): Query<MemoryGraphParams>) -> Json<Value> {
    let scope = p.scope.unwrap_or_else(|| "global".to_string());
    let limit = p.limit.unwrap_or(180);
    let res = tokio::task::spawn_blocking(move || {
        memory_graph::get_graph_data(p.focus.as_deref(), &scope, limit)
    })
    .await
    .unwrap_or_else(|e| json!({ "ok": false, "nodes": [], "edges": [], "error": e.to_string() }));
    Json(res)
}

async fn memory_recent_ep() -> Json<Value> {
    let res = tokio::task::spawn_blocking(|| memory_graph::list_recent_memories(40))
        .await
        .unwrap_or_else(|_| json!({ "pinned": [], "sessions": [], "blocklist": [] }));
    Json(res)
}

async fn memory_pin_ep(Json(req): Json<MemoryPinReq>) -> Json<Value> {
    let res = tokio::task::spawn_blocking(move || {
        memory_graph::pin_memory(&req.scope, &req.topic, &req.content, &req.tags, req.write_md)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    match res {
        Ok(v) => Json(v),
        Err(e) => Json(json!({ "ok": false, "error": e })),
    }
}

async fn memory_delete_ep(Json(req): Json<MemoryDeleteReq>) -> Json<Value> {
    let res = tokio::task::spawn_blocking(move || {
        memory_graph::delete_memory_item(&req.kind, req.id)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    match res {
        Ok(deleted) => Json(json!({ "ok": true, "deleted": deleted })),
        Err(e) => Json(json!({ "ok": false, "error": e })),
    }
}

async fn memory_block_ep(Json(req): Json<MemoryBlockReq>) -> Json<Value> {
    let res = tokio::task::spawn_blocking(move || {
        memory_graph::set_blocklist(&req.kind, &req.key, &req.reason, req.add)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    match res {
        Ok(v) => Json(v),
        Err(e) => Json(json!({ "ok": false, "error": e })),
    }
}

#[derive(Deserialize)]
struct MemoryTelemetryActionReq {
    action: String,
}

async fn memory_telemetry_get_ep() -> Json<Value> {
    let res = tokio::task::spawn_blocking(|| memory_graph::get_telemetry_report(40))
        .await
        .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }));
    Json(res)
}

async fn memory_telemetry_post_ep(Json(req): Json<MemoryTelemetryActionReq>) -> Json<Value> {
    let res = tokio::task::spawn_blocking(move || match req.action.as_str() {
        "on" => match memory_graph::set_telemetry_enabled(true) {
            Ok(en) => json!({ "ok": true, "enabled": en }),
            Err(e) => json!({ "ok": false, "error": e }),
        },
        "off" => match memory_graph::set_telemetry_enabled(false) {
            Ok(en) => json!({ "ok": true, "enabled": en }),
            Err(e) => json!({ "ok": false, "error": e }),
        },
        "clear" => match memory_graph::clear_telemetry() {
            Ok(()) => json!({ "ok": true, "cleared": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        },
        _ => json!({ "ok": false, "error": "Geçersiz action" }),
    })
    .await
    .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }));
    Json(res)
}

async fn memory_restore_ep() -> Json<Value> {
    let res = tokio::task::spawn_blocking(memory_graph::restore_curated_backup)
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
    match res {
        Ok(v) => Json(v),
        Err(e) => Json(json!({ "ok": false, "error": e })),
    }
}

#[derive(Deserialize)]
struct MemoryFeedbackReq {
    #[serde(default)]
    surface: String,
    #[serde(default)]
    area: String,
    #[serde(default)]
    concept: String,
    item_kind: String,
    item_key: String,
    signal: String,
    #[serde(default)]
    reason: String,
}

#[derive(Deserialize)]
struct MemoryAdaptActionReq {
    #[serde(default)]
    action: String,
}

async fn memory_feedback_ep(Json(req): Json<MemoryFeedbackReq>) -> Json<Value> {
    let res = tokio::task::spawn_blocking(move || {
        memory_graph::apply_feedback(
            &req.surface,
            &req.area,
            &req.concept,
            &req.item_kind,
            &req.item_key,
            &req.signal,
            &req.reason,
        )
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    match res {
        Ok(v) => Json(v),
        Err(e) => Json(json!({ "ok": false, "error": e })),
    }
}

async fn memory_adapt_get_ep() -> Json<Value> {
    let res = tokio::task::spawn_blocking(memory_graph::get_adaptive_report)
        .await
        .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }));
    Json(res)
}

async fn memory_adapt_post_ep(Json(req): Json<MemoryAdaptActionReq>) -> Json<Value> {
    let res = tokio::task::spawn_blocking(move || match req.action.as_str() {
        "reset" => memory_graph::reset_adaptive_params(),
        _ => Err("Geçersiz action".to_string()),
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    match res {
        Ok(v) => Json(v),
        Err(e) => Json(json!({ "ok": false, "error": e })),
    }
}

#[derive(Deserialize)]
struct MediaStatusQuery {
    #[serde(default)]
    app: String,
}

#[derive(Deserialize)]
struct MediaCmdReq {
    action: String,
    #[serde(default)]
    app: String,
    #[serde(default)]
    position_ms: Option<i64>,
    #[serde(default)]
    device_id: Option<String>,
}

#[derive(Deserialize)]
struct MediaOpenReq {
    #[serde(default)]
    app: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    platform: String,
}

#[derive(Deserialize)]
struct MediaVolumeReq {
    #[serde(default)]
    volume: Option<i64>,
    #[serde(default)]
    muted: Option<bool>,
    #[serde(default)]
    toggle_mute: bool,
    #[serde(default)]
    device_id: Option<String>,
}

async fn media_status_ep(Query(q): Query<MediaStatusQuery>) -> Json<Value> {
    let res = tokio::task::spawn_blocking(move || media::get_status(&q.app))
        .await
        .unwrap_or_else(|_| json!({"ok": false, "active": null, "sessions": []}));
    Json(res)
}

async fn media_cmd_ep(Json(r): Json<MediaCmdReq>) -> Response {
    let res = tokio::task::spawn_blocking(move || media::send_cmd(&r.action, &r.app, r.position_ms, r.device_id))
        .await
        .unwrap_or_else(|_| json!({"ok": false, "error": "Medya görevi başarısız"}));
    if res.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        Json(res).into_response()
    } else {
        let msg = res
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Medya komutu başarısız")
            .to_string();
        err_resp(StatusCode::BAD_REQUEST, msg)
    }
}

async fn media_open_ep(Json(r): Json<MediaOpenReq>) -> Response {
    let res = tokio::task::spawn_blocking(move || media::open_app(&r.app, &r.title, &r.platform))
        .await
        .unwrap_or_else(|_| json!({"ok": false, "error": "Medya uygulaması açılamadı"}));
    if res.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        Json(res).into_response()
    } else {
        let msg = res
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Medya uygulaması açılamadı")
            .to_string();
        err_resp(StatusCode::BAD_REQUEST, msg)
    }
}

async fn media_volume_ep(Json(r): Json<MediaVolumeReq>) -> Response {
    let res = tokio::task::spawn_blocking(move || media::set_volume(r.volume, r.muted, r.toggle_mute, r.device_id))
        .await
        .unwrap_or_else(|_| json!({"ok": false, "error": "Ses ayarı başarısız"}));
    if res.get("ok").and_then(|v| v.as_bool()) == Some(true) {
        Json(res).into_response()
    } else {
        let msg = res
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Ses ayarı başarısız")
            .to_string();
        err_resp(StatusCode::BAD_REQUEST, msg)
    }
}

#[derive(Deserialize)]
struct OpenTargetReq {
    target: String,
    #[serde(default)]
    reveal: bool,
}

fn percent_decode_path(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn preview_ext_priority(ext: &str) -> Option<u8> {
    match ext {
        ".docx" | ".doc" => Some(0),
        ".pdf" => Some(1),
        ".pptx" | ".ppsx" | ".ppt" => Some(2),
        ".xlsx" | ".xlsm" | ".xls" | ".csv" => Some(3),
        ".html" | ".htm" => Some(4),
        ".md" => Some(5),
        ".png" | ".jpg" | ".jpeg" | ".webp" | ".svg" | ".gif" | ".bmp" => Some(6),
        ".txt" => Some(7),
        _ => None,
    }
}

fn extract_reply_candidate_paths(reply: &str) -> Vec<String> {
    use once_cell::sync::Lazy;
    use regex::Regex;
    static RE_MD_LINK: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"\]\(((?:file:///|file://|[A-Za-z]:[\\/])[^)\r\n]+)\)").unwrap());
    static RE_BACKTICK: Lazy<Regex> =
        Lazy::new(|| Regex::new(r"`((?:file:///|file://|[A-Za-z]:[\\/]|~[\\/])[^`\r\n]+)`").unwrap());
    static RE_WIKI: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[\[([^\]|\r\n]+)").unwrap());
    static RE_BARE_FILE: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"(?i)(file:///?[^\s<>"'`)\]]+)"#).unwrap());
    static RE_BARE_WIN: Lazy<Regex> =
        Lazy::new(|| Regex::new(r#"(?:^|[\s(>\[])([A-Za-z]:[\\/][^\s<>"'`|?*)\]]+)"#).unwrap());

    let mut out: Vec<String> = Vec::new();
    for cap in RE_MD_LINK.captures_iter(reply) {
        if let Some(m) = cap.get(1) {
            out.push(m.as_str().trim().to_string());
        }
    }
    for cap in RE_BACKTICK.captures_iter(reply) {
        if let Some(m) = cap.get(1) {
            out.push(m.as_str().trim().to_string());
        }
    }
    for cap in RE_WIKI.captures_iter(reply) {
        if let Some(m) = cap.get(1) {
            out.push(m.as_str().trim().to_string());
        }
    }
    for cap in RE_BARE_FILE.captures_iter(reply) {
        if let Some(m) = cap.get(1) {
            out.push(m.as_str().trim_end_matches(&['.', ',', ';', ':', '!', '?'][..]).to_string());
        }
    }
    for cap in RE_BARE_WIN.captures_iter(reply) {
        if let Some(m) = cap.get(1) {
            out.push(m.as_str().trim_end_matches(&['.', ',', ';', ':', '!', '?'][..]).to_string());
        }
    }
    out
}

fn scan_recent_vault_files(
    dir: &std::path::Path,
    depth: usize,
    cutoff: std::time::SystemTime,
    out: &mut Vec<(std::path::PathBuf, u128)>,
) {
    if depth > 6 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let all: Vec<std::fs::DirEntry> = entries.flatten().collect();
    if all.len() > 350 {
        return;
    }
    for ent in all {
        let p = ent.path();
        let name = ent.file_name().to_string_lossy().to_string();
        let low = name.to_ascii_lowercase();
        if name.starts_with('.')
            || name.starts_with("~$")
            || matches!(
                low.as_str(),
                "node_modules" | "target" | "__pycache__" | "venv" | ".venv" | "dist" | "build"
            )
        {
            continue;
        }
        if p.is_dir() {
            scan_recent_vault_files(&p, depth + 1, cutoff, out);
        } else if p.is_file() {
            let ext = p
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| format!(".{}", e.to_ascii_lowercase()))
                .unwrap_or_default();
            if preview_ext_priority(&ext).is_none() {
                continue;
            }
            if let Ok(meta) = ent.metadata() {
                if let Ok(mt) = meta.modified() {
                    if mt >= cutoff {
                        let ts = mt
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_millis())
                            .unwrap_or(0);
                        out.push((p, ts));
                    }
                }
            }
        }
    }
}

fn detect_touched_files(reply: &str, turn_started: std::time::SystemTime) -> Vec<Value> {
    let cutoff = turn_started
        .checked_sub(Duration::from_secs(2))
        .unwrap_or(turn_started);

    struct Found {
        path: std::path::PathBuf,
        rel: Option<String>,
        ext: String,
        prio: u8,
        mentioned: bool,
        mtime_ms: u128,
    }

    let mut by_key: std::collections::HashMap<String, Found> = std::collections::HashMap::new();
    let mut consider = |p: std::path::PathBuf, mentioned: bool| {
        if !p.is_file() {
            return;
        }
        let fname = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("");
        if fname.starts_with("~$") || fname.starts_with('.') {
            return;
        }
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| format!(".{}", e.to_ascii_lowercase()))
            .unwrap_or_default();
        let Some(prio) = preview_ext_priority(&ext) else {
            return;
        };
        let Ok(meta) = std::fs::metadata(&p) else {
            return;
        };
        let Ok(mt) = meta.modified() else {
            return;
        };
        if mt < cutoff {
            return;
        }
        let mtime_ms = mt
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let canon = std::fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
        let key = canon.to_string_lossy().to_lowercase();
        if let Some(ex) = by_key.get_mut(&key) {
            if mentioned {
                ex.mentioned = true;
            }
            if mtime_ms > ex.mtime_ms {
                ex.mtime_ms = mtime_ms;
            }
            return;
        }
        let rel = vault::vault_rel_if_inside(&p);
        by_key.insert(
            key,
            Found {
                path: p,
                rel,
                ext,
                prio,
                mentioned,
                mtime_ms,
            },
        );
    };

    for raw in extract_reply_candidate_paths(reply) {
        if let Ok(p) = vault::resolve_preview_path(&raw) {
            consider(p, true);
        } else if !raw.contains('/') && !raw.contains('\\') && !raw.contains(':') {
            // Maybe a wiki-style basename inside vault; let vault scan match it below
            let low = raw.to_ascii_lowercase();
            let mut recent = Vec::new();
            scan_recent_vault_files(&VAULT_DIR, 0, cutoff, &mut recent);
            for (rp, _) in recent {
                let rn = rp
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let rstem = rp
                    .file_stem()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if rn == low || rstem == low {
                    consider(rp, true);
                }
            }
        }
    }

    let mut recent_vault: Vec<(std::path::PathBuf, u128)> = Vec::new();
    scan_recent_vault_files(&VAULT_DIR, 0, cutoff, &mut recent_vault);
    for (rp, _) in recent_vault {
        consider(rp, false);
    }

    let mut items: Vec<Found> = by_key.into_values().collect();
    items.sort_by(|a, b| {
        b.mentioned
            .cmp(&a.mentioned)
            .then_with(|| a.prio.cmp(&b.prio))
            .then_with(|| b.mtime_ms.cmp(&a.mtime_ms))
    });
    items.truncate(5);

    items
        .into_iter()
        .map(|f| {
            let name = f
                .path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            let in_vault = f.rel.is_some();
            json!({
                "path": f.path.to_string_lossy(),
                "rel": f.rel,
                "in_vault": in_vault,
                "name": name,
                "ext": f.ext,
                "mentioned": f.mentioned
            })
        })
        .collect()
}

fn open_external_target(raw_target: &str, reveal: bool) -> Result<(String, String), String> {
    let trimmed = raw_target
        .trim()
        .trim_matches(|c| c == '<' || c == '>' || c == '"' || c == '\'');
    if trimmed.is_empty() {
        return Err("Boş hedef".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")
    {
        Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", trimmed])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Tarayıcı açılamadı: {}", e))?;
        return Ok(("url".to_string(), trimmed.to_string()));
    }

    let mut path_str = if lower.starts_with("file:///") {
        percent_decode_path(&trimmed[8..])
    } else if lower.starts_with("file://") {
        percent_decode_path(&trimmed[7..])
    } else {
        trimmed.to_string()
    };

    if path_str.starts_with("~/") || path_str.starts_with("~\\") {
        if let Ok(home) = std::env::var("USERPROFILE") {
            path_str = format!("{}{}", home, &path_str[1..]);
        }
    }
    path_str = path_str.replace('/', "\\");

    let mut path = std::path::PathBuf::from(&path_str);
    if !path.is_absolute() {
        if let Ok(resolved) = vault::resolve_preview_path(&path_str) {
            if resolved.exists() {
                path = resolved;
            }
        }
        if !path.is_absolute() {
            let in_root = ROOT.join(&path);
            let in_vault = VAULT_DIR.join(&path);
            if in_root.exists() {
                path = in_root;
            } else if in_vault.exists() {
                path = in_vault;
            }
        }
    } else if !path.exists() {
        if let Ok(resolved) = vault::resolve_preview_path(&path_str) {
            if resolved.exists() {
                path = resolved;
            }
        }
    }

    if path.is_dir() {
        Command::new("explorer.exe")
            .arg(&path)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Klasör açılamadı: {}", e))?;
        return Ok(("dir".to_string(), path.display().to_string()));
    }
    if path.is_file() {
        if reveal {
            Command::new("explorer.exe")
                .arg(format!("/select,{}", path.display()))
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("Klasör açılamadı: {}", e))?;
            return Ok(("reveal".to_string(), path.display().to_string()));
        }
        Command::new("explorer.exe")
            .arg(&path)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Dosya açılamadı: {}", e))?;
        return Ok(("file".to_string(), path.display().to_string()));
    }
    if let Some(parent) = path.parent() {
        if parent.is_dir() {
            Command::new("explorer.exe")
                .arg(parent)
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("Üst klasör açılamadı: {}", e))?;
            return Ok(("parent".to_string(), parent.display().to_string()));
        }
    }
    Err(format!("Yol bulunamadı: {}", path.display()))
}

#[derive(Deserialize)]
struct ExtMdQuery {
    path: String,
}

#[derive(Deserialize)]
struct ExtMdSaveReq {
    path: String,
    content: String,
}

fn is_supported_ext_reader_ext(ext: &str) -> bool {
    matches!(
        ext,
        "md" | "markdown"
            | "txt"
            | "pdf"
            | "html"
            | "htm"
            | "png"
            | "jpg"
            | "jpeg"
            | "webp"
            | "gif"
            | "svg"
            | "bmp"
            | "json"
            | "csv"
            | "xml"
            | "yaml"
            | "yml"
            | "log"
            | "ini"
            | "toml"
            | "py"
            | "js"
            | "ts"
            | "css"
            | "rs"
            | "c"
            | "cpp"
            | "h"
            | "hpp"
            | "java"
            | "sql"
            | "sh"
            | "ps1"
            | "bat"
    )
}

fn is_ext_text_editable(ext: &str) -> bool {
    matches!(
        ext,
        "md" | "markdown"
            | "txt"
            | "json"
            | "csv"
            | "xml"
            | "yaml"
            | "yml"
            | "log"
            | "ini"
            | "toml"
            | "py"
            | "js"
            | "ts"
            | "css"
            | "rs"
            | "c"
            | "cpp"
            | "h"
            | "hpp"
            | "java"
            | "sql"
            | "sh"
            | "ps1"
            | "bat"
    )
}

fn ext_reader_kind(ext: &str) -> &'static str {
    match ext {
        "pdf" => "pdf",
        "html" | "htm" => "html",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "bmp" => "image",
        "md" | "markdown" => "md",
        _ => "code",
    }
}

fn ext_reader_mime(ext: &str) -> &'static str {
    match ext {
        "pdf" => "application/pdf",
        "html" | "htm" => "text/html; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "json" => "application/json; charset=utf-8",
        "xml" => "application/xml; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" => "application/javascript; charset=utf-8",
        _ => "text/plain; charset=utf-8",
    }
}

fn validate_ext_md_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim().trim_matches('"');
    if trimmed.is_empty() {
        return Err("Dosya yolu boş".to_string());
    }
    let p = PathBuf::from(trimmed);
    if !p.is_file() {
        return Err(format!("Dosya bulunamadı: {}", p.display()));
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !is_supported_ext_reader_ext(&ext) {
        return Err(format!("Bu dosya türü desteklenmiyor: .{}", ext));
    }
    Ok(p)
}

async fn ext_md_get_ep(Query(q): Query<ExtMdQuery>) -> Response {
    let raw = q.path;
    let res = tokio::task::spawn_blocking(move || -> Result<Value, String> {
        let p = validate_ext_md_path(&raw)?;
        let meta = std::fs::metadata(&p).map_err(|e| e.to_string())?;
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let kind = ext_reader_kind(&ext);
        let size_kb = (meta.len() + 1023) / 1024;
        let content = if kind == "md" || kind == "code" {
            if meta.len() > 16 * 1024 * 1024 {
                return Err("Metin dosyası 16 MB sınırını aşıyor".to_string());
            }
            let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
            String::from_utf8_lossy(&bytes).into_owned()
        } else {
            if meta.len() > 128 * 1024 * 1024 {
                return Err("Dosya 128 MB sınırını aşıyor".to_string());
            }
            String::new()
        };
        let name = p
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("harici")
            .to_string();
        Ok(json!({
            "ok": true,
            "path": p.display().to_string(),
            "name": name,
            "ext": format!(".{}", ext),
            "kind": kind,
            "size_kb": size_kb,
            "content": content
        }))
    })
    .await;
    match res {
        Ok(Ok(val)) => Json(val).into_response(),
        Ok(Err(msg)) => err_resp(StatusCode::BAD_REQUEST, msg),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn ext_raw_get_ep(Query(q): Query<ExtMdQuery>) -> Response {
    let raw = q.path;
    let res = tokio::task::spawn_blocking(move || -> Result<(Vec<u8>, &'static str), String> {
        let p = validate_ext_md_path(&raw)?;
        let meta = std::fs::metadata(&p).map_err(|e| e.to_string())?;
        if meta.len() > 128 * 1024 * 1024 {
            return Err("Dosya 128 MB sınırını aşıyor".to_string());
        }
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
        Ok((bytes, ext_reader_mime(&ext)))
    })
    .await;
    match res {
        Ok(Ok((bytes, mime))) => {
            let mut resp = (
                StatusCode::OK,
                [
                    (header::CONTENT_TYPE, HeaderValue::from_static(mime)),
                    (
                        header::CONTENT_DISPOSITION,
                        HeaderValue::from_static("inline"),
                    ),
                    (
                        header::X_CONTENT_TYPE_OPTIONS,
                        HeaderValue::from_static("nosniff"),
                    ),
                ],
                bytes,
            )
                .into_response();
            // Isolate active document types (HTML/SVG/XML/JS) in an opaque sandbox origin
            // so untrusted external files cannot access same-origin cookies or /api/* endpoints.
            if mime.starts_with("text/html") || mime.starts_with("application/xml") {
                resp.headers_mut().insert(
                    header::CONTENT_SECURITY_POLICY,
                    HeaderValue::from_static(
                        "sandbox allow-scripts; default-src 'unsafe-inline' data: blob:; connect-src 'none'",
                    ),
                );
            } else if mime == "image/svg+xml" || mime.starts_with("application/javascript") {
                resp.headers_mut().insert(
                    header::CONTENT_SECURITY_POLICY,
                    HeaderValue::from_static("sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:"),
                );
            }
            resp
        }
        Ok(Err(msg)) => err_resp(StatusCode::BAD_REQUEST, msg),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn ext_md_post_ep(Json(r): Json<ExtMdSaveReq>) -> Response {
    let raw = r.path;
    let content = r.content;
    let res = tokio::task::spawn_blocking(move || -> Result<Value, String> {
        let p = validate_ext_md_path(&raw)?;
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !is_ext_text_editable(&ext) {
            return Err("Bu dosya türü salt okunur".to_string());
        }
        std::fs::write(&p, content.as_bytes()).map_err(|e| e.to_string())?;
        Ok(json!({ "ok": true, "path": p.display().to_string() }))
    })
    .await;
    match res {
        Ok(Ok(val)) => Json(val).into_response(),
        Ok(Err(msg)) => err_resp(StatusCode::BAD_REQUEST, msg),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

static READER_OPEN_QUEUE: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

async fn ext_reader_enqueue_ep(Json(r): Json<ExtMdQuery>) -> Response {
    let raw = r.path;
    match validate_ext_md_path(&raw) {
        Ok(p) => {
            let s = p.display().to_string();
            if let Ok(mut q) = READER_OPEN_QUEUE.lock() {
                if !q.contains(&s) {
                    q.push(s.clone());
                }
            }
            Json(json!({ "ok": true, "path": s })).into_response()
        }
        Err(msg) => err_resp(StatusCode::BAD_REQUEST, msg),
    }
}

async fn ext_reader_poll_ep() -> Response {
    let paths: Vec<String> = READER_OPEN_QUEUE
        .lock()
        .map(|mut q| std::mem::take(&mut *q))
        .unwrap_or_default();
    Json(json!({ "ok": true, "paths": paths })).into_response()
}

async fn open_target_ep(Json(r): Json<OpenTargetReq>) -> Response {
    let target = r.target;
    let reveal = r.reveal;
    let res = tokio::task::spawn_blocking(move || open_external_target(&target, reveal)).await;
    match res {
        Ok(Ok((kind, opened_path))) => Json(json!({
            "ok": true,
            "kind": kind,
            "path": opened_path
        }))
        .into_response(),
        Ok(Err(msg)) => err_resp(StatusCode::NOT_FOUND, msg),
        Err(e) => err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

async fn undo_ep(State(st): State<AppState>, Json(r): Json<SessionReq>) -> Response {
    let cps = store::pending_checkpoints(&r.session);
    if cps.is_empty() {
        return err_resp(
            StatusCode::NOT_FOUND,
            "Geri alınacak checkpoint yok".to_string(),
        );
    }
    let first_ref = cps[0].reference.clone();
    let ws = WORKSPACE.clone();
    let res = tokio::task::spawn_blocking(move || checkpoints::restore(&ws, &first_ref))
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

    if let Err(e) = res {
        return err_resp(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Geri alma başarısız: {}", e),
        );
    }
    store::mark_undone(&r.session);
    store::add_log(
        &r.session,
        &format!("↶ {} checkpoint geri alındı", cps.len()),
        "w",
    );
    st.emit("log", json!({}));
    Json(json!({ "undone": cps.len() })).into_response()
}

async fn auth_login_ep(State(st): State<AppState>) -> Json<Value> {
    if st.auth_running.swap(true, Ordering::SeqCst) {
        return Json(json!({ "status": "running" }));
    }
    st.emit(
        "auth",
        json!({ "status": "pending", "message": "Chrome'da Google oturum açma penceresi açılıyor…" }),
    );
    store::add_log("auth", "🔑 agy CLI oturum açma başlatıldı", "");
    st.emit("log", json!({}));

    let st_c = st.clone();
    tokio::spawn(async move {
        let res = tokio::task::spawn_blocking(providers::run_agy_login_sync)
            .await
            .map_err(|e| e.to_string())
            .and_then(|r| r);
        st_c.auth_running.store(false, Ordering::SeqCst);
        match res {
            Ok(()) => {
                st_c.auth_needed.store(false, Ordering::Relaxed);
                store::add_log("auth", "✓ agy CLI oturumu doğrulandı", "ok");
                st_c.emit("auth", json!({ "status": "ok" }));
            }
            Err(err) => {
                st_c.auth_needed.store(true, Ordering::Relaxed);
                store::add_log("auth", &format!("✗ Oturum açılamadı: {}", err), "w");
                st_c.emit("auth", json!({ "status": "failed", "error": err }));
            }
        }
        st_c.emit("log", json!({}));
    });

    Json(json!({ "status": "started" }))
}

async fn no_cache_mw(req: axum::extract::Request, next: Next) -> Response {
    let is_api = req.uri().path().starts_with("/api/");
    let mut resp = next.run(req).await;
    if !is_api {
        resp.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store, no-cache, must-revalidate"),
        );
    }
    resp
}

fn extract_cookie_token<'a>(headers: &'a axum::http::HeaderMap, name: &str) -> Option<&'a str> {
    for val in headers.get_all(header::COOKIE).iter() {
        let Ok(raw) = val.to_str() else { continue };
        for part in raw.split(';') {
            let trimmed = part.trim();
            if let Some((k, v)) = trimmed.split_once('=') {
                if k.trim() == name {
                    return Some(v.trim());
                }
            }
        }
    }
    None
}

fn has_valid_session(headers: &axum::http::HeaderMap) -> bool {
    let expected = &config::AUTH_TOKENS.session_token;
    if let Some(h) = headers.get("x-agydesk-token").and_then(|v| v.to_str().ok()) {
        if config::ct_eq(h.trim(), expected) {
            return true;
        }
    }
    if let Some(c) = extract_cookie_token(headers, "agydesk_session") {
        if config::ct_eq(c, expected) {
            return true;
        }
    }
    false
}

fn has_valid_guard_ui(headers: &axum::http::HeaderMap) -> bool {
    headers
        .get("x-agydesk-guard-ui")
        .and_then(|v| v.to_str().ok())
        .map(|h| config::ct_eq(h.trim(), &config::AUTH_TOKENS.guard_ui_token))
        .unwrap_or(false)
}

fn has_valid_guard_key(headers: &axum::http::HeaderMap) -> bool {
    headers
        .get("x-agydesk-guard-key")
        .and_then(|v| v.to_str().ok())
        .map(|h| config::ct_eq(h.trim(), &config::AUTH_TOKENS.guard_req_token))
        .unwrap_or(false)
}

async fn local_auth_mw(req: axum::extract::Request, next: Next) -> Response {
    let headers = req.headers();

    // 1. Defeat DNS rebinding: Host header (when present) must be loopback.
    if let Some(host_val) = headers.get(header::HOST) {
        let Ok(host_str) = host_val.to_str() else {
            return err_resp(StatusCode::FORBIDDEN, "Geçersiz Host başlığı".to_string());
        };
        let host_only = host_str
            .trim()
            .split(':')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        if host_only != "127.0.0.1" && host_only != "localhost" {
            return err_resp(StatusCode::FORBIDDEN, "Yalnızca yerel erişime izin verilir".to_string());
        }
    }

    // 2. Defeat cross-origin / cross-site browser requests.
    if let Some(orig_val) = headers.get(header::ORIGIN) {
        let Ok(orig_str) = orig_val.to_str() else {
            return err_resp(StatusCode::FORBIDDEN, "Geçersiz Origin başlığı".to_string());
        };
        let orig_low = orig_str.trim().to_ascii_lowercase();
        if orig_low != "http://127.0.0.1:8780" && orig_low != "http://localhost:8780" {
            return err_resp(StatusCode::FORBIDDEN, "Çapraz kaynak (CORS) erişimi engellendi".to_string());
        }
    }
    if let Some(sfs_val) = headers.get("sec-fetch-site") {
        let Ok(sfs_str) = sfs_val.to_str() else {
            return err_resp(StatusCode::FORBIDDEN, "Geçersiz Sec-Fetch-Site başlığı".to_string());
        };
        let sfs_low = sfs_str.trim().to_ascii_lowercase();
        if sfs_low != "same-origin" && sfs_low != "none" {
            return err_resp(StatusCode::FORBIDDEN, "Siteler arası (cross-site) istek engellendi".to_string());
        }
    }

    let path = req.uri().path().to_string();
    if !path.starts_with("/api/") {
        let query_boot_ok = req
            .uri()
            .query()
            .map(|q| {
                q.split('&').any(|kv| {
                    kv.split_once('=')
                        .map(|(k, v)| k == "boot" && config::ct_eq(v, &config::AUTH_TOKENS.boot_token))
                        .unwrap_or(false)
                })
            })
            .unwrap_or(false);
        let already_authed = has_valid_session(headers);
        let can_issue_cookie = (path == "/" || path == "/index.html")
            && (query_boot_ok || already_authed);
        let mut resp = next.run(req).await;
        resp.headers_mut()
            .insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
        resp.headers_mut().insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(
                "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' data: blob: https: http:; connect-src 'self' https://accounts.spotify.com https://api.spotify.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
            ),
        );
        if can_issue_cookie {
            if let Ok(cv) = HeaderValue::from_str(&format!(
                "agydesk_session={}; HttpOnly; SameSite=Strict; Path=/",
                config::AUTH_TOKENS.session_token
            )) {
                resp.headers_mut().insert(header::SET_COOKIE, cv);
            }
        }
        return resp;
    }

    if req.method() == axum::http::Method::OPTIONS
        || path == "/api/health"
        || path == "/api/ping"
    {
        return next.run(req).await;
    }

    if path == "/api/guard/approve" {
        if !(has_valid_guard_key(headers) || (has_valid_session(headers) && has_valid_guard_ui(headers))) {
            return err_resp(StatusCode::FORBIDDEN, "Yetkisiz guard onay isteği".to_string());
        }
        return next.run(req).await;
    }

    if path == "/api/guard/decide" || path == "/api/guard/pending" {
        if !(has_valid_session(headers) && has_valid_guard_ui(headers)) {
            return err_resp(
                StatusCode::FORBIDDEN,
                "Guard kararları yalnızca yerel AgyDesk arayüzünden verilebilir".to_string(),
            );
        }
        return next.run(req).await;
    }

    if !has_valid_session(headers) {
        return err_resp(StatusCode::FORBIDDEN, "Yetkisiz yerel API erişimi".to_string());
    }

    next.run(req).await
}

fn load_window_icon() -> Option<tao::window::Icon> {
    let icon_path = ROOT.join("frontend").join("agydesk_logo.png");
    let img = image::open(icon_path).ok()?.into_rgba8();
    let (w, h) = img.dimensions();
    tao::window::Icon::from_rgba(img.into_raw(), w, h).ok()
}

#[derive(Debug, Clone, serde::Deserialize)]
struct DetachReq {
    tab: String,
    #[serde(default)]
    token: String,
    #[serde(default)]
    x: Option<f64>,
    #[serde(default)]
    y: Option<f64>,
    #[serde(default)]
    w: Option<f64>,
    #[serde(default)]
    h: Option<f64>,
    #[serde(default)]
    phys: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WinResizeDir {
    N,
    S,
    E,
    W,
    Nw,
    Ne,
    Sw,
    Se,
}

impl WinResizeDir {
    fn from_code(s: &str) -> Option<Self> {
        match s {
            "n" => Some(Self::N),
            "s" => Some(Self::S),
            "e" => Some(Self::E),
            "w" => Some(Self::W),
            "nw" => Some(Self::Nw),
            "ne" => Some(Self::Ne),
            "sw" => Some(Self::Sw),
            "se" => Some(Self::Se),
            _ => None,
        }
    }
}

#[derive(Debug, Clone)]
enum WinCmd {
    Drag,
    Resize(WinResizeDir),
    Minimize,
    ToggleMaximize,
    Close,
    Detach(DetachReq),
    SetTitle(String),
    SyncDisplay,
    FinishSetup,
}

#[cfg(target_os = "windows")]
fn monitor_handle_for_hwnd(hwnd: isize) -> isize {
    extern "system" {
        fn MonitorFromWindow(hwnd: isize, dw_flags: u32) -> isize;
    }
    const MONITOR_DEFAULTTONEAREST: u32 = 2;
    if hwnd == 0 {
        return 0;
    }
    unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) }
}

#[cfg(target_os = "windows")]
fn detect_display_profile(hmon: isize) -> (&'static str, &'static str) {
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[repr(C)]
    struct MonitorInfoExW {
        cb_size: u32,
        rc_monitor: Rect,
        rc_work: Rect,
        dw_flags: u32,
        sz_device: [u16; 32],
    }
    #[repr(C)]
    struct DisplayDeviceW {
        cb: u32,
        device_name: [u16; 32],
        device_string: [u16; 128],
        state_flags: u32,
        device_id: [u16; 128],
        device_key: [u16; 128],
    }
    extern "system" {
        fn GetMonitorInfoW(hmonitor: isize, lpmi: *mut MonitorInfoExW) -> i32;
        fn EnumDisplayDevicesW(
            lp_device: *const u16,
            i_dev_num: u32,
            lp_display_device: *mut DisplayDeviceW,
            dw_flags: u32,
        ) -> i32;
    }
    if hmon == 0 {
        return ("lgd", "Laptop IPS");
    }
    unsafe {
        let mut mi = MonitorInfoExW {
            cb_size: std::mem::size_of::<MonitorInfoExW>() as u32,
            rc_monitor: Rect { left: 0, top: 0, right: 0, bottom: 0 },
            rc_work: Rect { left: 0, top: 0, right: 0, bottom: 0 },
            dw_flags: 0,
            sz_device: [0; 32],
        };
        if GetMonitorInfoW(hmon, &mut mi) == 0 {
            return ("lgd", "Laptop IPS");
        }
        let mut dd = DisplayDeviceW {
            cb: std::mem::size_of::<DisplayDeviceW>() as u32,
            device_name: [0; 32],
            device_string: [0; 128],
            state_flags: 0,
            device_id: [0; 128],
            device_key: [0; 128],
        };
        if EnumDisplayDevicesW(mi.sz_device.as_ptr(), 0, &mut dd, 0) != 0 {
            let len = dd.device_id.iter().position(|&c| c == 0).unwrap_or(dd.device_id.len());
            let id = String::from_utf16_lossy(&dd.device_id[..len]).to_ascii_uppercase();
            if id.contains("AUS258B") || id.contains("VG259QL5A") {
                return ("vg", "VG259QL5A");
            }
        }
    }
    ("lgd", "Laptop IPS")
}

#[cfg(not(target_os = "windows"))]
fn monitor_handle_for_hwnd(_hwnd: isize) -> isize { 0 }

#[cfg(not(target_os = "windows"))]
fn detect_display_profile(_hmon: isize) -> (&'static str, &'static str) { ("lgd", "Laptop IPS") }

#[derive(Debug, Clone, Copy, PartialEq)]
struct MonitorBox {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    scale: f64,
}

#[cfg(target_os = "windows")]
fn start_native_resize(hwnd: isize, dir: WinResizeDir, _window: &tao::window::Window) {
    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }
    extern "system" {
        fn IsZoomed(hwnd: isize) -> i32;
        fn GetCursorPos(lp_point: *mut Point) -> i32;
        fn ReleaseCapture() -> i32;
        fn PostMessageW(hwnd: isize, msg: u32, wparam: usize, lparam: isize) -> i32;
    }
    const WM_NCLBUTTONDOWN: u32 = 0x00A1;
    if hwnd == 0 {
        return;
    }
    let ht: usize = match dir {
        WinResizeDir::W => 10,
        WinResizeDir::E => 11,
        WinResizeDir::N => 12,
        WinResizeDir::Nw => 13,
        WinResizeDir::Ne => 14,
        WinResizeDir::S => 15,
        WinResizeDir::Sw => 16,
        WinResizeDir::Se => 17,
    };
    unsafe {
        if IsZoomed(hwnd) != 0 {
            return;
        }
        let mut pt = Point { x: 0, y: 0 };
        if GetCursorPos(&mut pt) == 0 {
            return;
        }
        let _ = ReleaseCapture();
        let lx = (pt.x as i16 as u16) as usize;
        let ly = (pt.y as i16 as u16) as usize;
        let lparam = (lx | (ly << 16)) as isize;
        let _ = PostMessageW(hwnd, WM_NCLBUTTONDOWN, ht, lparam);
    }
}

#[cfg(not(target_os = "windows"))]
fn start_native_resize(_hwnd: isize, dir: WinResizeDir, window: &tao::window::Window) {
    use tao::window::ResizeDirection;
    let td = match dir {
        WinResizeDir::N => ResizeDirection::North,
        WinResizeDir::S => ResizeDirection::South,
        WinResizeDir::E => ResizeDirection::East,
        WinResizeDir::W => ResizeDirection::West,
        WinResizeDir::Nw => ResizeDirection::NorthWest,
        WinResizeDir::Ne => ResizeDirection::NorthEast,
        WinResizeDir::Sw => ResizeDirection::SouthWest,
        WinResizeDir::Se => ResizeDirection::SouthEast,
    };
    let _ = window.drag_resize_window(td);
}

#[cfg(target_os = "windows")]
fn is_hwnd_zoomed_or(hwnd: isize, fallback: bool) -> bool {
    extern "system" {
        fn IsZoomed(hwnd: isize) -> i32;
    }
    if hwnd == 0 {
        return fallback;
    }
    unsafe { IsZoomed(hwnd) != 0 }
}

#[cfg(not(target_os = "windows"))]
fn is_hwnd_zoomed_or(_hwnd: isize, fallback: bool) -> bool {
    fallback
}

#[cfg(target_os = "windows")]
fn is_hwnd_iconic_or(hwnd: isize, fallback: bool) -> bool {
    extern "system" {
        fn IsIconic(hwnd: isize) -> i32;
    }
    if hwnd == 0 {
        return fallback;
    }
    unsafe { IsIconic(hwnd) != 0 }
}

#[cfg(not(target_os = "windows"))]
fn is_hwnd_iconic_or(_hwnd: isize, fallback: bool) -> bool {
    fallback
}

#[cfg(target_os = "windows")]
fn hwnd_outer_rect(hwnd: isize) -> Option<(i32, i32, i32, i32)> {
    #[repr(C)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    extern "system" {
        fn GetWindowRect(hwnd: isize, lp_rect: *mut Rect) -> i32;
    }
    if hwnd == 0 {
        return None;
    }
    unsafe {
        let mut rc = Rect { left: 0, top: 0, right: 0, bottom: 0 };
        if GetWindowRect(hwnd, &mut rc) == 0 {
            return None;
        }
        Some((rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top))
    }
}

#[cfg(not(target_os = "windows"))]
fn hwnd_outer_rect(_hwnd: isize) -> Option<(i32, i32, i32, i32)> {
    None
}

#[cfg(target_os = "windows")]
fn set_hwnd_outer_rect(hwnd: isize, x: i32, y: i32, w: i32, h: i32) {
    extern "system" {
        fn SetWindowPos(
            hwnd: isize,
            hwnd_insert_after: isize,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            u_flags: u32,
        ) -> i32;
    }
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;
    if hwnd == 0 {
        return;
    }
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            0,
            x,
            y,
            w.max(400),
            h.max(300),
            SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

#[cfg(not(target_os = "windows"))]
fn set_hwnd_outer_rect(_hwnd: isize, _x: i32, _y: i32, _w: i32, _h: i32) {}

#[cfg(target_os = "windows")]
fn get_cursor_screen_pos() -> Option<(i32, i32)> {
    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }
    extern "system" {
        fn GetCursorPos(lp_point: *mut Point) -> i32;
    }
    unsafe {
        let mut pt = Point { x: 0, y: 0 };
        if GetCursorPos(&mut pt) != 0 {
            Some((pt.x, pt.y))
        } else {
            None
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn get_cursor_screen_pos() -> Option<(i32, i32)> {
    None
}

#[cfg(target_os = "windows")]
fn monitor_work_box_for_hwnd(hwnd: isize, fallback_scale: f64) -> Option<MonitorBox> {
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[repr(C)]
    struct MonitorInfoExW {
        cb_size: u32,
        rc_monitor: Rect,
        rc_work: Rect,
        dw_flags: u32,
        sz_device: [u16; 32],
    }
    extern "system" {
        fn GetMonitorInfoW(hmonitor: isize, lpmi: *mut MonitorInfoExW) -> i32;
    }
    let hmon = monitor_handle_for_hwnd(hwnd);
    if hmon == 0 {
        return None;
    }
    unsafe {
        let mut mi = MonitorInfoExW {
            cb_size: std::mem::size_of::<MonitorInfoExW>() as u32,
            rc_monitor: Rect { left: 0, top: 0, right: 0, bottom: 0 },
            rc_work: Rect { left: 0, top: 0, right: 0, bottom: 0 },
            dw_flags: 0,
            sz_device: [0; 32],
        };
        if GetMonitorInfoW(hmon, &mut mi) == 0 {
            return None;
        }
        let w = (mi.rc_work.right - mi.rc_work.left).max(600);
        let h = (mi.rc_work.bottom - mi.rc_work.top).max(420);
        Some(MonitorBox {
            x: mi.rc_work.left,
            y: mi.rc_work.top,
            w,
            h,
            scale: fallback_scale.max(0.5),
        })
    }
}

#[cfg(not(target_os = "windows"))]
fn monitor_work_box_for_hwnd(_hwnd: isize, _fallback_scale: f64) -> Option<MonitorBox> {
    None
}

fn percent_encode_query(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

fn parse_open_file_cli_arg() -> Option<PathBuf> {
    let args: Vec<String> = std::env::args().collect();
    let mut i = 1;
    while i < args.len() {
        let a = args[i].as_str();
        if matches!(a, "--detached-tab" | "--detach-token" | "--x" | "--y" | "--w" | "--h") {
            i += 2;
            continue;
        }
        if a.starts_with("--") {
            i += 1;
            continue;
        }
        let candidate = PathBuf::from(a.trim().trim_matches('"'));
        if candidate.is_file() {
            let ext = candidate
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            if is_supported_ext_reader_ext(&ext) {
                return Some(candidate);
            }
        }
        i += 1;
    }
    None
}

fn parse_detach_cli_args() -> Option<DetachReq> {
    let args: Vec<String> = std::env::args().collect();
    let mut tab: Option<String> = None;
    let mut token = String::new();
    let mut x: Option<f64> = None;
    let mut y: Option<f64> = None;
    let mut w: Option<f64> = None;
    let mut h: Option<f64> = None;
    let mut phys = false;
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--detached-tab" if i + 1 < args.len() => {
                tab = Some(args[i + 1].clone());
                i += 2;
            }
            "--detach-token" if i + 1 < args.len() => {
                token = args[i + 1].clone();
                i += 2;
            }
            "--x" if i + 1 < args.len() => {
                x = args[i + 1].parse::<f64>().ok();
                i += 2;
            }
            "--y" if i + 1 < args.len() => {
                y = args[i + 1].parse::<f64>().ok();
                i += 2;
            }
            "--w" if i + 1 < args.len() => {
                w = args[i + 1].parse::<f64>().ok();
                i += 2;
            }
            "--h" if i + 1 < args.len() => {
                h = args[i + 1].parse::<f64>().ok();
                i += 2;
            }
            "--phys" => {
                phys = true;
                i += 1;
            }
            _ => {
                i += 1;
            }
        }
    }
    tab.map(|t| DetachReq { tab: t, token, x, y, w, h, phys })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct WinBounds {
    w: i32,
    h: i32,
    x: i32,
    y: i32,
    max: bool,
}

fn default_bounds_on_monitor(m: MonitorBox) -> WinBounds {
    let sc = m.scale.max(0.5);
    let lsw = (m.w as f64) / sc;
    let lsh = (m.h as f64) / sc;
    let def_lw = (lsw * 0.82).clamp(960.0, 1340.0).min((lsw - 24.0).max(600.0));
    let def_lh = (lsh * 0.82).clamp(620.0, 840.0).min((lsh - 48.0).max(420.0));
    let pw = ((def_lw * sc).round() as i32).clamp(600.min(m.w), m.w);
    let ph = ((def_lh * sc).round() as i32).clamp(420.min(m.h), m.h);
    let px = m.x + ((m.w - pw) / 2).max(0);
    let py = m.y + ((m.h - ph) / 2).max(0);
    WinBounds {
        w: pw,
        h: ph,
        x: px,
        y: py,
        max: false,
    }
}

fn clamp_rect_to_monitors(
    cx: i32,
    cy: i32,
    cw: i32,
    ch: i32,
    max: bool,
    primary: MonitorBox,
    monitors: &[MonitorBox],
) -> WinBounds {
    let fallback = [primary];
    let list = if monitors.is_empty() { &fallback[..] } else { monitors };

    let mut best_mon: Option<(MonitorBox, i64)> = None;
    for &m in list {
        let ox = (cx + cw).min(m.x + m.w) - cx.max(m.x);
        let oy = (cy + ch).min(m.y + m.h) - cy.max(m.y);
        if ox >= 120 && oy >= 48 {
            let area = (ox as i64) * (oy as i64);
            if best_mon.map_or(true, |(_, ba)| area > ba) {
                best_mon = Some((m, area));
            }
        }
    }

    let Some((m, _)) = best_mon else {
        let mut b = default_bounds_on_monitor(primary);
        b.max = max;
        return b;
    };

    let min_w = ((600.0 * m.scale.max(0.5)).round() as i32).min(m.w);
    let min_h = ((420.0 * m.scale.max(0.5)).round() as i32).min(m.h);
    let w = cw.clamp(min_w, m.w);
    let h = ch.clamp(min_h, m.h);
    let min_x = m.x - w + 120.min(w);
    let max_x = (m.x + m.w - 120.min(w)).max(min_x);
    let min_y = m.y - 8;
    let max_y = (m.y + m.h - 60).max(min_y);
    WinBounds {
        w,
        h,
        x: cx.clamp(min_x, max_x),
        y: cy.clamp(min_y, max_y),
        max,
    }
}

fn resolve_win_bounds(
    raw_json: Option<&str>,
    primary: MonitorBox,
    monitors: &[MonitorBox],
) -> WinBounds {
    let def = default_bounds_on_monitor(primary);
    let Some(raw) = raw_json else {
        return def;
    };
    let Ok(v) = serde_json::from_str::<Value>(raw) else {
        return def;
    };
    let max = v.get("max").and_then(|m| m.as_bool()).unwrap_or(false);
    let is_phys = v.get("phys").and_then(|p| p.as_bool()).unwrap_or(false);

    let rw = v.get("w").and_then(|n| n.as_f64()).filter(|n| n.is_finite());
    let rh = v.get("h").and_then(|n| n.as_f64()).filter(|n| n.is_finite());
    let rx = v.get("x").and_then(|n| n.as_f64()).filter(|n| n.is_finite());
    let ry = v.get("y").and_then(|n| n.as_f64()).filter(|n| n.is_finite());

    let scale_for_legacy = if is_phys {
        1.0
    } else if let (Some(lx), Some(ly)) = (rx, ry) {
        let fallback = [primary];
        let list = if monitors.is_empty() { &fallback[..] } else { monitors };
        list.iter()
            .find(|m| {
                let sc = m.scale.max(0.5);
                let px = (lx * sc).round() as i32;
                let py = (ly * sc).round() as i32;
                px >= m.x - 40 && px < m.x + m.w && py >= m.y - 40 && py < m.y + m.h
            })
            .map(|m| m.scale.max(0.5))
            .unwrap_or_else(|| primary.scale.max(0.5))
    } else {
        primary.scale.max(0.5)
    };

    let cw = rw
        .map(|w| (w * scale_for_legacy).round() as i32)
        .unwrap_or(def.w);
    let ch = rh
        .map(|h| (h * scale_for_legacy).round() as i32)
        .unwrap_or(def.h);
    let cx = rx
        .map(|x| (x * scale_for_legacy).round() as i32)
        .unwrap_or(def.x);
    let cy = ry
        .map(|y| (y * scale_for_legacy).round() as i32)
        .unwrap_or(def.y);

    clamp_rect_to_monitors(cx, cy, cw, ch, max, primary, monitors)
}

fn relocate_bounds_if_monitor_changed(bounds: &mut WinBounds, cur_mon: MonitorBox) {
    let mid_x = bounds.x + bounds.w / 2;
    let mid_y = bounds.y + bounds.h / 2;
    if mid_x >= cur_mon.x
        && mid_x < cur_mon.x + cur_mon.w
        && mid_y >= cur_mon.y
        && mid_y < cur_mon.y + cur_mon.h
    {
        return;
    }
    let min_w = ((600.0 * cur_mon.scale.max(0.5)).round() as i32).min(cur_mon.w);
    let min_h = ((420.0 * cur_mon.scale.max(0.5)).round() as i32).min(cur_mon.h);
    bounds.w = bounds.w.clamp(min_w, (cur_mon.w - 24).max(min_w));
    bounds.h = bounds.h.clamp(min_h, (cur_mon.h - 48).max(min_h));
    bounds.x = cur_mon.x + ((cur_mon.w - bounds.w) / 2).max(0);
    bounds.y = cur_mon.y + ((cur_mon.h - bounds.h) / 2).max(0);
}

fn mon_key(m: MonitorBox) -> String {
    format!("{}:{}:{}x{}", m.x, m.y, m.w, m.h)
}

fn monitor_for_point(pt: (i32, i32), monitors: &[MonitorBox]) -> Option<MonitorBox> {
    if monitors.is_empty() {
        return None;
    }
    if let Some(&exact) = monitors
        .iter()
        .find(|m| pt.0 >= m.x && pt.0 < m.x + m.w && pt.1 >= m.y && pt.1 < m.y + m.h)
    {
        return Some(exact);
    }
    monitors
        .iter()
        .copied()
        .min_by_key(|m| {
            let cx = pt.0.clamp(m.x, (m.x + m.w - 1).max(m.x));
            let cy = pt.1.clamp(m.y, (m.y + m.h - 1).max(m.y));
            let dx = (pt.0 - cx) as i64;
            let dy = (pt.1 - cy) as i64;
            dx * dx + dy * dy
        })
}

fn resolve_win_bounds_for_launch(
    raw_json: Option<&str>,
    launch_cursor: Option<(i32, i32)>,
    primary: MonitorBox,
    monitors: &[MonitorBox],
) -> WinBounds {
    let base = resolve_win_bounds(raw_json, primary, monitors);
    let Some(pt) = launch_cursor else {
        return base;
    };
    let fallback = [primary];
    let list = if monitors.is_empty() { &fallback[..] } else { monitors };
    let Some(target_mon) = monitor_for_point(pt, list) else {
        return base;
    };

    let mid_x = base.x + base.w / 2;
    let mid_y = base.y + base.h / 2;
    if mid_x >= target_mon.x
        && mid_x < target_mon.x + target_mon.w
        && mid_y >= target_mon.y
        && mid_y < target_mon.y + target_mon.h
    {
        return base;
    }

    if let Some(raw) = raw_json {
        if let Ok(v) = serde_json::from_str::<Value>(raw) {
            let key = mon_key(target_mon);
            if let Some(mv) = v.get("mons").and_then(|m| m.get(&key)) {
                if let (Some(mw), Some(mh), Some(mx), Some(my)) = (
                    mv.get("w").and_then(|n| n.as_i64()),
                    mv.get("h").and_then(|n| n.as_i64()),
                    mv.get("x").and_then(|n| n.as_i64()),
                    mv.get("y").and_then(|n| n.as_i64()),
                ) {
                    let mmax = mv.get("max").and_then(|b| b.as_bool()).unwrap_or(base.max);
                    return clamp_rect_to_monitors(
                        mx as i32,
                        my as i32,
                        mw as i32,
                        mh as i32,
                        mmax,
                        target_mon,
                        std::slice::from_ref(&target_mon),
                    );
                }
            }
        }
    }

    let src_scale = monitor_for_point((mid_x, mid_y), list)
        .map(|m| m.scale.max(0.5))
        .unwrap_or_else(|| primary.scale.max(0.5));
    let dst_scale = target_mon.scale.max(0.5);
    let ratio = dst_scale / src_scale;
    let nw = ((base.w as f64) * ratio).round() as i32;
    let nh = ((base.h as f64) * ratio).round() as i32;
    let min_w = ((600.0 * dst_scale).round() as i32).min(target_mon.w);
    let min_h = ((420.0 * dst_scale).round() as i32).min(target_mon.h);
    let cw = nw.clamp(min_w, (target_mon.w - 24).max(min_w));
    let ch = nh.clamp(min_h, (target_mon.h - 48).max(min_h));
    let cx = target_mon.x + ((target_mon.w - cw) / 2).max(0);
    let cy = target_mon.y + ((target_mon.h - ch) / 2).max(0);
    clamp_rect_to_monitors(
        cx,
        cy,
        cw,
        ch,
        base.max,
        target_mon,
        std::slice::from_ref(&target_mon),
    )
}

fn encode_win_bounds_json(
    prev_raw: Option<&str>,
    b: &WinBounds,
    monitors: &[MonitorBox],
) -> String {
    let mut mons = prev_raw
        .and_then(|r| serde_json::from_str::<Value>(r).ok())
        .and_then(|v| v.get("mons").and_then(|m| m.as_object()).cloned())
        .unwrap_or_default();
    if let Some(m) = monitor_for_point((b.x + b.w / 2, b.y + b.h / 2), monitors) {
        if mons.len() >= 8 && !mons.contains_key(&mon_key(m)) {
            if let Some(first_k) = mons.keys().next().cloned() {
                mons.remove(&first_k);
            }
        }
        mons.insert(
            mon_key(m),
            json!({
                "w": b.w,
                "h": b.h,
                "x": b.x,
                "y": b.y,
                "max": b.max
            }),
        );
    }
    json!({
        "w": b.w,
        "h": b.h,
        "x": b.x,
        "y": b.y,
        "max": b.max,
        "phys": true,
        "mons": mons
    })
    .to_string()
}

fn load_win_bounds(
    launch_cursor: Option<(i32, i32)>,
    primary: MonitorBox,
    monitors: &[MonitorBox],
) -> WinBounds {
    let state = store::get_ui_state();
    let raw = state.get("win_bounds").and_then(|v| v.as_str());
    resolve_win_bounds_for_launch(raw, launch_cursor, primary, monitors)
}

fn save_win_bounds(b: &WinBounds, monitors: &[MonitorBox]) {
    let state = store::get_ui_state();
    let prev_raw = state.get("win_bounds").and_then(|v| v.as_str());
    let val = encode_win_bounds_json(prev_raw, b, monitors);
    let mut map = serde_json::Map::new();
    map.insert("win_bounds".to_string(), Value::String(val));
    store::set_ui_state(&map);
}

fn run_native_window(launch_cursor: Option<(i32, i32)>) {
    use tao::{
        dpi::{LogicalSize, PhysicalSize},
        event::{Event as TaoEvent, WindowEvent},
        event_loop::{ControlFlow, EventLoopBuilder},
        platform::windows::{WindowBuilderExtWindows, WindowExtWindows},
        window::WindowBuilder,
    };
    use wry::{WebContext, WebViewBuilder, WebViewBuilderExtWindows};

    const WEBVIEW_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-background-timer-throttling --disable-renderer-backgrounding";

    store::init();

    let detach_cli = parse_detach_cli_args();
    let open_file_cli = parse_open_file_cli_arg();
    let is_detached = detach_cli.is_some();
    let is_md_reader = open_file_cli.is_some();
    let onboarding_done = store::get_ui_state()
        .get("onboarding_done")
        .and_then(|v| v.as_str())
        == Some("1");
    let mut in_setup_mode = !is_detached && !is_md_reader && !onboarding_done;

    let (ui_sess_tok, ui_guard_tok, ui_boot_tok) = config::read_ui_session_bundle();
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(1);
    let url = if let Some(ref req) = detach_cli {
        format!(
            "http://127.0.0.1:8780/?v={}&boot={}&detach_tab={}&detach_token={}",
            ts,
            ui_boot_tok,
            percent_encode_query(&req.tab),
            percent_encode_query(&req.token)
        )
    } else if let Some(ref ext_path) = open_file_cli {
        let p_str = ext_path.display().to_string();
        format!(
            "http://127.0.0.1:8780/?v={}&boot={}&md_reader=1&open_ext={}",
            ts,
            ui_boot_tok,
            percent_encode_query(&p_str)
        )
    } else if in_setup_mode {
        format!("http://127.0.0.1:8780/?v={}&boot={}&setup=1", ts, ui_boot_tok)
    } else {
        format!("http://127.0.0.1:8780/?v={}&boot={}", ts, ui_boot_tok)
    };

    let event_loop = EventLoopBuilder::<WinCmd>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let monitors: Vec<MonitorBox> = event_loop
        .available_monitors()
        .map(|m| {
            let p = m.position();
            let s = m.size();
            MonitorBox {
                x: p.x,
                y: p.y,
                w: (s.width as i32).max(600),
                h: (s.height as i32).max(420),
                scale: m.scale_factor().max(0.5),
            }
        })
        .collect();
    let primary = event_loop
        .primary_monitor()
        .map(|m| {
            let p = m.position();
            let s = m.size();
            MonitorBox {
                x: p.x,
                y: p.y,
                w: (s.width as i32).max(600),
                h: (s.height as i32).max(420),
                scale: m.scale_factor().max(0.5),
            }
        })
        .or_else(|| monitors.first().copied())
        .unwrap_or(MonitorBox {
            x: 0,
            y: 0,
            w: 1920,
            h: 1080,
            scale: 1.25,
        });

    let mut bounds = load_win_bounds(
        if is_detached { None } else { launch_cursor },
        primary,
        &monitors,
    );
    if let Some(ref req) = detach_cli {
        let sc = if req.phys { 1.0 } else { primary.scale };
        let cw = req
            .w
            .filter(|v| v.is_finite())
            .map(|v| (v * sc).round() as i32)
            .unwrap_or(bounds.w);
        let ch = req
            .h
            .filter(|v| v.is_finite())
            .map(|v| (v * sc).round() as i32)
            .unwrap_or(bounds.h);
        let cx = req
            .x
            .filter(|v| v.is_finite())
            .map(|v| (v * sc).round() as i32)
            .unwrap_or(bounds.x);
        let cy = req
            .y
            .filter(|v| v.is_finite())
            .map(|v| (v * sc).round() as i32)
            .unwrap_or(bounds.y);
        bounds = clamp_rect_to_monitors(cx, cy, cw, ch, false, primary, &monitors);
    }

    let reader_title = open_file_cli.as_ref().map(|p| {
        let nm = p
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("Belge");
        format!("{} — AgyDesk Reader", nm)
    });
    let (init_w, init_h, init_x, init_y, init_max, init_title): (i32, i32, i32, i32, bool, String) = if in_setup_mode {
        let setup_mon = launch_cursor
            .and_then(|pt| monitor_for_point(pt, &monitors))
            .unwrap_or(primary);
        let sw_p = ((720.0 * setup_mon.scale).round() as i32).min((setup_mon.w - 40).max(560));
        let sh_p = ((620.0 * setup_mon.scale).round() as i32).min((setup_mon.h - 60).max(480));
        let sx_p = setup_mon.x + ((setup_mon.w - sw_p) / 2).max(16);
        let sy_p = setup_mon.y + ((setup_mon.h - sh_p) / 2).max(16);
        (sw_p, sh_p, sx_p, sy_p, false, "AgyDesk — Kurulum".to_string())
    } else if let Some(rt) = reader_title {
        (bounds.w, bounds.h, bounds.x, bounds.y, false, rt)
    } else {
        (bounds.w, bounds.h, bounds.x, bounds.y, bounds.max, "AgyDesk — EEM Çalışma İstasyonu".to_string())
    };

    let window = WindowBuilder::new()
        .with_title(&init_title)
        .with_decorations(false)
        .with_undecorated_shadow(true)
        .with_resizable(true)
        .with_min_inner_size(LogicalSize::new(600.0, 420.0))
        .with_visible(false)
        .with_inner_size(PhysicalSize::new(init_w.max(600) as u32, init_h.max(420) as u32))
        .with_window_icon(load_window_icon())
        .build(&event_loop)
        .expect("Win32 penceresi oluşturulamadı");

    set_hwnd_outer_rect(window.hwnd(), init_x, init_y, init_w, init_h);
    if init_max {
        window.set_maximized(true);
    }
    window.set_visible(true);

    let make_ipc = |p: tao::event_loop::EventLoopProxy<WinCmd>| {
        move |req: wry::http::Request<String>| {
            let body = req.body().as_str();
            if let Some(rest) = body.strip_prefix("title:") {
                let _ = p.send_event(WinCmd::SetTitle(rest.to_string()));
                return;
            }
            if let Some(rest) = body.strip_prefix("resize:") {
                if let Some(dir) = WinResizeDir::from_code(rest) {
                    let _ = p.send_event(WinCmd::Resize(dir));
                }
                return;
            }
            if let Some(rest) = body.strip_prefix("detach:") {
                if let Ok(dreq) = serde_json::from_str::<DetachReq>(rest) {
                    let _ = p.send_event(WinCmd::Detach(dreq));
                }
                return;
            }
            let cmd = match body {
                "drag" => Some(WinCmd::Drag),
                "min" => Some(WinCmd::Minimize),
                "max" => Some(WinCmd::ToggleMaximize),
                "close" => Some(WinCmd::Close),
                "sync_display" => Some(WinCmd::SyncDisplay),
                "finish_setup" => Some(WinCmd::FinishSetup),
                _ => None,
            };
            if let Some(c) = cmd {
                let _ = p.send_event(c);
            }
        }
    };

    let init_auth_js = format!(
        r#"(function(){{
  const ST = "{st}", GT = "{gt}";
  try {{ document.cookie = "agydesk_session=" + ST + "; SameSite=Strict; Path=/"; }} catch(_) {{}}
  try {{
    if (window.location && window.location.search && window.location.search.indexOf("boot=") !== -1) {{
      const u = new URL(window.location.href);
      u.searchParams.delete("boot");
      window.history.replaceState(null, "", u.pathname + (u.search || "") + (u.hash || ""));
    }}
  }} catch(_) {{}}
  const origFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {{
    const url = typeof input === "string" ? input : ((input && input.url) || "");
    if (url.startsWith("/api/") || url.startsWith("http://127.0.0.1:8780/api/") || url.startsWith("http://localhost:8780/api/")) {{
      init = Object.assign({{}}, init);
      const h = new Headers(init.headers || (typeof input !== "string" && input ? input.headers : undefined) || {{}});
      if (!h.has("X-AgyDesk-Token")) h.set("X-AgyDesk-Token", ST);
      if (url.indexOf("/api/guard/") !== -1) h.set("X-AgyDesk-Guard-UI", GT);
      init.headers = h;
    }}
    return origFetch(input, init);
  }};
}})();"#,
        st = ui_sess_tok,
        gt = ui_guard_tok
    );

    let primary_dir = std::env::var_os("LOCALAPPDATA")
        .map(|d| std::path::PathBuf::from(d).join("AgyDesk").join("webview2_data"))
        .unwrap_or_else(|| std::env::temp_dir().join("agydesk_webview2_data"));
    let _ = std::fs::create_dir_all(&primary_dir);
    let mut web_context = WebContext::new(Some(primary_dir));
    let build_primary = WebViewBuilder::new(&window)
        .with_web_context(&mut web_context)
        .with_additional_browser_args(WEBVIEW_ARGS)
        .with_initialization_script(&init_auth_js)
        .with_url(&url)
        .with_devtools(true)
        .with_ipc_handler(make_ipc(proxy.clone()))
        .with_new_window_req_handler(|req_url| {
            let _ = open_external_target(&req_url, false);
            false
        })
        .with_navigation_handler(|nav_url| {
            let low = nav_url.to_ascii_lowercase();
            if low.starts_with("http://127.0.0.1:8780")
                || low.starts_with("http://localhost:8780")
                || low.starts_with("about:")
                || low.starts_with("blob:")
                || low.starts_with("data:")
            {
                true
            } else {
                let _ = open_external_target(&nav_url, false);
                false
            }
        })
        .build();

    let (webview, _fallback_ctx) = match build_primary {
        Ok(wv) => (wv, None),
        Err(_) => {
            let fallback_dir =
                std::env::temp_dir().join(format!("agydesk_webview2_data_{}", std::process::id()));
            let mut fb_ctx = WebContext::new(Some(fallback_dir));
            let wv = WebViewBuilder::new(&window)
                .with_web_context(&mut fb_ctx)
                .with_additional_browser_args(WEBVIEW_ARGS)
                .with_initialization_script(&init_auth_js)
                .with_url(&url)
                .with_devtools(true)
                .with_ipc_handler(make_ipc(proxy.clone()))
                .with_new_window_req_handler(|req_url| {
                    let _ = open_external_target(&req_url, false);
                    false
                })
                .with_navigation_handler(|nav_url| {
                    let low = nav_url.to_ascii_lowercase();
                    if low.starts_with("http://127.0.0.1:8780")
                        || low.starts_with("http://localhost:8780")
                        || low.starts_with("about:")
                        || low.starts_with("blob:")
                        || low.starts_with("data:")
                    {
                        true
                    } else {
                        let _ = open_external_target(&nav_url, false);
                        false
                    }
                })
                .build()
                .expect("WebView2 bileşeni başlatılamadı");
            (wv, Some(fb_ctx))
        }
    };
    let mut webview_opt = Some(webview);
    let mut last_hmon: isize = 0;
    let mut bounds_dirty = false;

    let push_win_max = |wv: &Option<wry::WebView>, is_max: bool| {
        if let Some(ref w) = wv {
            let js = format!(
                "window.__setWinMaximized&&window.__setWinMaximized({});",
                if is_max { "true" } else { "false" }
            );
            let _ = w.evaluate_script(&js);
        }
    };

    let push_display = |force: bool, last: &mut isize, wv: &Option<wry::WebView>, hwnd: isize| {
        let hmon = monitor_handle_for_hwnd(hwnd);
        if hmon == 0 || (!force && hmon == *last) {
            return;
        }
        *last = hmon;
        let (prof, lbl) = detect_display_profile(hmon);
        if let Some(ref w) = wv {
            let js = format!(
                "window.__setDisplayProfile&&window.__setDisplayProfile('{}','{}');",
                prof, lbl
            );
            let _ = w.evaluate_script(&js);
        }
    };

    let sync_live_bounds = |b: &mut WinBounds, win: &tao::window::Window| -> bool {
        let hwnd = win.hwnd();
        if is_hwnd_iconic_or(hwnd, win.is_minimized()) {
            return false;
        }
        let prev = *b;
        let zoomed = is_hwnd_zoomed_or(hwnd, win.is_maximized());
        b.max = zoomed;
        if zoomed {
            if let Some(cur_mon) = monitor_work_box_for_hwnd(hwnd, win.scale_factor()) {
                relocate_bounds_if_monitor_changed(b, cur_mon);
            }
        } else if let Some((rx, ry, rw, rh)) = hwnd_outer_rect(hwnd) {
            if rw >= 400 && rh >= 300 && rx > -30000 && ry > -30000 {
                b.x = rx;
                b.y = ry;
                b.w = rw;
                b.h = rh;
            }
        } else {
            let sz = win.outer_size();
            if sz.width >= 400 && sz.height >= 300 {
                b.w = sz.width as i32;
                b.h = sz.height as i32;
            }
            if let Ok(pos) = win.outer_position() {
                if pos.x > -30000 && pos.y > -30000 {
                    b.x = pos.x;
                    b.y = pos.y;
                }
            }
        }
        *b != prev
    };

    let live_monitors = |win: &tao::window::Window, fallback: &[MonitorBox]| -> Vec<MonitorBox> {
        let v: Vec<MonitorBox> = win
            .available_monitors()
            .map(|m| {
                let p = m.position();
                let s = m.size();
                MonitorBox {
                    x: p.x,
                    y: p.y,
                    w: (s.width as i32).max(600),
                    h: (s.height as i32).max(420),
                    scale: m.scale_factor().max(0.5),
                }
            })
            .collect();
        if v.is_empty() {
            fallback.to_vec()
        } else {
            v
        }
    };

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            TaoEvent::UserEvent(cmd) => match cmd {
                WinCmd::SyncDisplay => {
                    push_display(true, &mut last_hmon, &webview_opt, window.hwnd());
                    push_win_max(
                        &webview_opt,
                        is_hwnd_zoomed_or(window.hwnd(), window.is_maximized()),
                    );
                }
                WinCmd::FinishSetup => {
                    let mut map = serde_json::Map::new();
                    map.insert("onboarding_done".to_string(), Value::String("1".to_string()));
                    store::set_ui_state(&map);
                    if in_setup_mode {
                        in_setup_mode = false;
                        window.set_title("AgyDesk — EEM Çalışma İstasyonu");
                        set_hwnd_outer_rect(window.hwnd(), bounds.x, bounds.y, bounds.w, bounds.h);
                        if bounds.max {
                            window.set_maximized(true);
                        }
                        push_display(true, &mut last_hmon, &webview_opt, window.hwnd());
                        push_win_max(&webview_opt, bounds.max);
                    }
                }
                WinCmd::Drag => {
                    let _ = window.drag_window();
                }
                WinCmd::Resize(dir) => {
                    start_native_resize(window.hwnd(), dir, &window);
                }
                WinCmd::Minimize => {
                    window.set_minimized(true);
                }
                WinCmd::ToggleMaximize => {
                    let cur_max = is_hwnd_zoomed_or(window.hwnd(), window.is_maximized());
                    if !in_setup_mode && !cur_max {
                        let _ = sync_live_bounds(&mut bounds, &window);
                    }
                    let next_max = !cur_max;
                    window.set_maximized(next_max);
                    push_win_max(&webview_opt, next_max);
                    if !in_setup_mode {
                        bounds.max = next_max;
                        if next_max {
                            if let Some(cur_mon) =
                                monitor_work_box_for_hwnd(window.hwnd(), window.scale_factor())
                            {
                                relocate_bounds_if_monitor_changed(&mut bounds, cur_mon);
                            }
                        }
                        if !is_detached {
                            let ms = live_monitors(&window, &monitors);
                            save_win_bounds(&bounds, &ms);
                            bounds_dirty = false;
                        }
                    }
                }
                WinCmd::Close => {
                    if !in_setup_mode {
                        let _ = sync_live_bounds(&mut bounds, &window);
                    }
                    if !is_detached {
                        if !in_setup_mode {
                            let ms = live_monitors(&window, &monitors);
                            save_win_bounds(&bounds, &ms);
                            bounds_dirty = false;
                        }
                        providers::kill_all_procs();
                    }
                    drop(webview_opt.take());
                    media::shutdown(!is_detached);
                    std::thread::spawn(|| {
                        std::thread::sleep(Duration::from_millis(300));
                        std::process::exit(0);
                    });
                    *control_flow = ControlFlow::Exit;
                }
                WinCmd::SetTitle(t) => {
                    window.set_title(&t);
                }
                WinCmd::Detach(dreq) => {
                    if let Ok(exe) = std::env::current_exe() {
                        let mut cmd = std::process::Command::new(exe);
                        cmd.arg("--detached-tab").arg(&dreq.tab);
                        if !dreq.token.is_empty() {
                            cmd.arg("--detach-token").arg(&dreq.token);
                        }
                        if let Some(x) = dreq.x {
                            cmd.arg("--x").arg(format!("{}", x.round()));
                        }
                        if let Some(y) = dreq.y {
                            cmd.arg("--y").arg(format!("{}", y.round()));
                        }
                        if let Some(w) = dreq.w {
                            cmd.arg("--w").arg(format!("{}", w.round()));
                        }
                        if let Some(h) = dreq.h {
                            cmd.arg("--h").arg(format!("{}", h.round()));
                        }
                        if dreq.phys {
                            cmd.arg("--phys");
                        }
                        let _ = cmd.spawn();
                    }
                }
            },
            TaoEvent::WindowEvent {
                event: WindowEvent::Resized(_),
                ..
            } => {
                if !in_setup_mode && sync_live_bounds(&mut bounds, &window) {
                    bounds_dirty = true;
                }
                push_win_max(
                    &webview_opt,
                    is_hwnd_zoomed_or(window.hwnd(), window.is_maximized()),
                );
            }
            TaoEvent::WindowEvent {
                event: WindowEvent::Moved(_),
                ..
            } => {
                if !in_setup_mode && sync_live_bounds(&mut bounds, &window) {
                    bounds_dirty = true;
                }
                push_display(false, &mut last_hmon, &webview_opt, window.hwnd());
            }
            TaoEvent::WindowEvent {
                event: WindowEvent::ScaleFactorChanged { .. },
                ..
            } => {
                push_display(false, &mut last_hmon, &webview_opt, window.hwnd());
            }
            TaoEvent::WindowEvent {
                event: WindowEvent::Focused(focused),
                ..
            } => {
                if focused {
                    push_display(false, &mut last_hmon, &webview_opt, window.hwnd());
                } else if bounds_dirty && !in_setup_mode && !is_detached {
                    let ms = live_monitors(&window, &monitors);
                    save_win_bounds(&bounds, &ms);
                    bounds_dirty = false;
                }
            }
            TaoEvent::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                if !in_setup_mode {
                    let _ = sync_live_bounds(&mut bounds, &window);
                }
                if !is_detached {
                    if !in_setup_mode {
                        let ms = live_monitors(&window, &monitors);
                        save_win_bounds(&bounds, &ms);
                        bounds_dirty = false;
                    }
                    providers::kill_all_procs();
                }
                drop(webview_opt.take());
                media::shutdown(!is_detached);
                std::thread::spawn(|| {
                    std::thread::sleep(Duration::from_millis(300));
                    std::process::exit(0);
                });
                *control_flow = ControlFlow::Exit;
            }
            TaoEvent::LoopDestroyed => {
                if !is_detached {
                    if bounds_dirty && !in_setup_mode {
                        let ms = live_monitors(&window, &monitors);
                        save_win_bounds(&bounds, &ms);
                        bounds_dirty = false;
                    }
                    providers::kill_all_procs();
                }
                drop(webview_opt.take());
                media::shutdown(!is_detached);
                std::process::exit(0);
            }
            _ => {}
        }
    });
}

fn is_port_listening() -> bool {
    TcpStream::connect_timeout(
        &"127.0.0.1:8780".parse().unwrap(),
        Duration::from_millis(80),
    )
    .is_ok()
}

fn build_router() -> Router {
    store::init();
    memory_graph::init_memory_graph();
    std::thread::spawn(|| {
        let _ = store::fetch_agy_usage(true);
    });
    std::thread::spawn(|| {
        let _ = memory_graph::sync_vault_index();
    });
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(60));
        let _ = providers::reap_idle_procs(Duration::from_secs(600));
    });

    let (tx, _rx) = broadcast::channel::<Value>(256);
    let state = AppState {
        tx,
        tasks: Arc::new(Mutex::new(HashMap::new())),
        steps: Arc::new(Mutex::new(HashMap::new())),
        src_hashes: Arc::new(Mutex::new(HashMap::new())),
        mem_hashes: Arc::new(Mutex::new(HashMap::new())),
        auth_needed: Arc::new(AtomicBool::new(false)),
        auth_running: Arc::new(AtomicBool::new(false)),
        guard_pending: Arc::new(Mutex::new(HashMap::new())),
        guard_meta: Arc::new(Mutex::new(HashMap::new())),
        guard_grants: Arc::new(Mutex::new(HashMap::new())),
        guard_seq: Arc::new(AtomicU64::new(0)),
        focused_clients: Arc::new(Mutex::new(HashMap::new())),
        tts_worker: Arc::new(tokio::sync::Mutex::new(None)),
        tts_cache: Arc::new(Mutex::new(Vec::new())),
        vault_cache: Arc::new(Mutex::new(None)),
        vault_scan_lock: Arc::new(tokio::sync::Mutex::new(())),
    };

    let st_vault_warm = state.clone();
    tokio::spawn(async move {
        let _ = get_vault_cached(&st_vault_warm, false).await;
    });

    let frontend_dir = ROOT.join("frontend");
    Router::new()
        .route("/api/health", get(health_ep))
        .route("/api/ping", get(ping_ep))
        .route("/api/system/battery", get(system_battery_ep))
        .route("/api/system/setup-status", get(system_setup_status_ep))
        .route("/api/system/install-agy", post(system_install_agy_ep))
        .route("/api/system/update-check", get(system_update_check_ep))
        .route("/api/auth/login", post(auth_login_ep))
        .route("/api/ui_state", get(get_ui_state_ep).post(set_ui_state_ep))
        .route("/api/vault", get(get_vault_ep))
        .route("/api/vault/summary", get(get_vault_summary_ep))
        .route("/api/vault/move", post(move_vault_item_ep))
        .route("/api/vault/rename", post(rename_vault_item_ep))
        .route("/api/tts", post(tts_ep))
        .route("/api/tts/stream", get(tts_stream_ep))
        .route("/api/kasa", post(create_kasa_ep))
        .route("/api/kasa/update", post(update_kasa_ep))
        .route("/api/space", post(save_space_ep).delete(delete_space_ep))
        .route("/api/root_doc/space", post(update_root_doc_space_ep))
        .route("/api/folder", post(create_folder_ep))
        .route("/api/note", get(get_note_ep).post(save_note_ep).delete(delete_note_ep))
        .route("/api/note/create", post(create_note_ep))
        .route("/api/calendar", get(get_calendar_ep).post(post_calendar_ep))
        .route("/api/calendar/:ev_id", delete(delete_calendar_ep))
        .route(
            "/api/upload",
            post(upload_asset_ep).layer(DefaultBodyLimit::max(105 * 1024 * 1024)),
        )
        .route("/api/docx", get(get_docx_ep))
        .route("/api/docx_pdf", get(get_docx_pdf_ep).delete(delete_docx_pdf_ep))
        .route("/api/pptx", get(get_pptx_ep))
        .route("/api/pptx_pdf", get(get_pptx_pdf_ep).delete(delete_pptx_pdf_ep))
        .route("/api/xlsx", get(get_xlsx_ep))
        .route("/api/xlsx_pdf", get(get_xlsx_pdf_ep).delete(delete_xlsx_pdf_ep))
        .route("/api/pdf_info", get(get_pdf_info_ep))
        .route("/api/raw/*rel", get(raw_file_ep))
        .route("/api/local_raw", get(local_raw_file_ep))
        .route("/api/local_text", get(local_text_ep))
        .route("/api/chats", get(get_chats_ep).post(post_chat_ep))
        .route("/api/quota", get(quota_ep))
        .route("/api/log", get(get_log_ep).post(post_log_ep))
        .route("/api/events", get(events_ep))
        .route("/api/run", post(run_ep))
        .route("/api/stop", post(stop_ep))
        .route("/api/clear", post(clear_ep))
        .route("/api/compact", post(compact_ep))
        .route("/api/undo", post(undo_ep))
        .route("/api/guard/pending", get(guard_pending_ep))
        .route("/api/guard/approve", post(guard_approve_ep))
        .route("/api/guard/decide", post(guard_decide_ep))
        .route("/api/client/focus", post(client_focus_ep))
        .route("/api/media/status", get(media_status_ep))
        .route("/api/media/cmd", post(media_cmd_ep))
        .route("/api/media/open", post(media_open_ep))
        .route("/api/media/volume", post(media_volume_ep))
        .route("/api/open", post(open_target_ep))
        .route("/api/ext/md", get(ext_md_get_ep).post(ext_md_post_ep))
        .route("/api/ext/raw", get(ext_raw_get_ep))
        .route("/api/ext/reader/enqueue", post(ext_reader_enqueue_ep))
        .route("/api/ext/reader/poll", get(ext_reader_poll_ep))
        .route("/api/memory/stats", get(memory_stats_ep))
        .route("/api/memory/graph", get(memory_graph_ep))
        .route("/api/memory/reindex", post(memory_reindex_ep))
        .route("/api/memory/query", get(memory_query_ep))
        .route("/api/memory/doctor", get(memory_doctor_ep))
        .route("/api/memory/recent", get(memory_recent_ep))
        .route("/api/memory/pin", post(memory_pin_ep))
        .route("/api/memory/delete", post(memory_delete_ep))
        .route("/api/memory/block", post(memory_block_ep))
        .route("/api/memory/telemetry", get(memory_telemetry_get_ep).post(memory_telemetry_post_ep))
        .route("/api/memory/feedback", post(memory_feedback_ep))
        .route("/api/memory/adapt", get(memory_adapt_get_ep).post(memory_adapt_post_ep))
        .route("/api/memory/restore", post(memory_restore_ep))
        .fallback_service(ServeDir::new(frontend_dir).append_index_html_on_directories(true))
        .layer(DefaultBodyLimit::max(16 * 1024 * 1024))
        .layer(middleware::from_fn(no_cache_mw))
        .layer(middleware::from_fn(local_auth_mw))
        .layer(
            CorsLayer::new()
                .allow_origin([
                    HeaderValue::from_static("http://127.0.0.1:8780"),
                    HeaderValue::from_static("http://localhost:8780"),
                ])
                .allow_methods([
                    axum::http::Method::GET,
                    axum::http::Method::POST,
                    axum::http::Method::DELETE,
                    axum::http::Method::OPTIONS,
                ])
                .allow_headers([
                    header::CONTENT_TYPE,
                    header::HeaderName::from_static("x-agydesk-token"),
                    header::HeaderName::from_static("x-agydesk-guard-ui"),
                    header::HeaderName::from_static("x-agydesk-guard-key"),
                ]),
        )
        .with_state(state)
}

fn main() {
    let launch_cursor = get_cursor_screen_pos();
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--vault-guard") {
        std::process::exit(vault_guard::run_cli_guard());
    }
    init_windows_process_lifecycle();
    disable_windows_power_throttling();
    let _ = vault_guard::ensure_vault_guard_installed();
    let daemon_only = args.iter().any(|a| a == "--daemon-only");

    if !daemon_only && parse_detach_cli_args().is_none() {
        if let Some(ref ext_path) = parse_open_file_cli_arg() {
            if is_port_listening()
                && focus_existing_reader_window()
                && enqueue_file_to_existing_reader(ext_path)
            {
                return;
            }
        } else if focus_existing_agydesk_window() {
            return;
        }
    }

    if daemon_only {
        if is_port_listening() {
            return;
        }
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let app = build_router();
            if let Ok(listener) = tokio::net::TcpListener::bind("127.0.0.1:8780").await {
                config::write_ui_session_file();
                let _ = axum::serve(listener, app).await;
            }
        });
        return;
    }

    if !is_port_listening() {
        std::thread::spawn(|| {
            let rt = tokio::runtime::Runtime::new().unwrap();
            rt.block_on(async {
                let app = build_router();
                if let Ok(listener) = tokio::net::TcpListener::bind("127.0.0.1:8780").await {
                    config::write_ui_session_file();
                    let _ = axum::serve(listener, app).await;
                }
            });
        });
        for _ in 0..80 {
            if is_port_listening() {
                break;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
    }

    run_native_window(launch_cursor);
    providers::kill_all_procs();
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    #[tokio::test]
    async fn upload_large_chat_image_over_2mb_and_serve_raw() {
        let app = build_router();
        let mut payload = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        payload.resize(3 * 1024 * 1024 + 128, 0x42);

        let req = Request::builder()
            .method("POST")
            .uri("/api/upload?name=agydesk_test_large.png&note=.chat_images")
            .header("content-type", "image/png")
            .header("x-agydesk-token", &config::AUTH_TOKENS.session_token)
            .body(Body::from(payload.clone()))
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "upload >2MB must not hit 413");

        let body_bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let json_val: Value = serde_json::from_slice(&body_bytes).unwrap();
        let rel = json_val["rel"].as_str().expect("rel field").to_string();
        assert!(rel.starts_with(".chat_images/"));

        let get_req = Request::builder()
            .method("GET")
            .uri(format!("/api/raw/{}", rel))
            .header("x-agydesk-token", &config::AUTH_TOKENS.session_token)
            .body(Body::empty())
            .unwrap();
        let get_resp = app.oneshot(get_req).await.unwrap();
        assert_eq!(get_resp.status(), StatusCode::OK, "raw serve must return 200");
        let served = axum::body::to_bytes(get_resp.into_body(), 4 * 1024 * 1024)
            .await
            .unwrap();
        assert_eq!(served.len(), payload.len());

        if let Ok(p) = vault::safe_path(&rel) {
            let _ = std::fs::remove_file(p);
        }
    }

    #[tokio::test]
    async fn client_focus_tracks_active_windows() {
        let app = build_router();
        let req_on = Request::builder()
            .method("POST")
            .uri("/api/client/focus")
            .header("content-type", "application/json")
            .header("x-agydesk-token", &config::AUTH_TOKENS.session_token)
            .body(Body::from(r#"{"win_id":"w_test_1","focused":true}"#))
            .unwrap();
        let resp_on = app.clone().oneshot(req_on).await.unwrap();
        assert_eq!(resp_on.status(), StatusCode::OK);
        let b_on = axum::body::to_bytes(resp_on.into_body(), 4096).await.unwrap();
        let v_on: Value = serde_json::from_slice(&b_on).unwrap();
        assert_eq!(v_on["focused_count"], 1);

        let req_off = Request::builder()
            .method("POST")
            .uri("/api/client/focus")
            .header("content-type", "application/json")
            .header("x-agydesk-token", &config::AUTH_TOKENS.session_token)
            .body(Body::from(r#"{"win_id":"w_test_1","focused":false}"#))
            .unwrap();
        let resp_off = app.oneshot(req_off).await.unwrap();
        assert_eq!(resp_off.status(), StatusCode::OK);
        let b_off = axum::body::to_bytes(resp_off.into_body(), 4096).await.unwrap();
        let v_off: Value = serde_json::from_slice(&b_off).unwrap();
        assert_eq!(v_off["focused_count"], 0);
    }

    #[tokio::test]
    async fn blocks_cross_origin_unauthenticated_and_guard_self_approval() {
        let app = build_router();

        // 1. Unauthenticated /api/open must be rejected (403).
        let unauth_open = Request::builder()
            .method("POST")
            .uri("/api/open")
            .header("content-type", "application/json")
            .body(Body::from(r#"{"target":"calc.exe","reveal":false}"#))
            .unwrap();
        assert_eq!(
            app.clone().oneshot(unauth_open).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );

        // 2. Cross-origin request must be rejected even with session token.
        let evil_origin = Request::builder()
            .method("GET")
            .uri("/api/vault")
            .header("origin", "https://evil.example")
            .header("x-agydesk-token", &config::AUTH_TOKENS.session_token)
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(evil_origin).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );

        // 3. Cross-site Sec-Fetch-Site must be rejected.
        let cross_site = Request::builder()
            .method("POST")
            .uri("/api/open")
            .header("sec-fetch-site", "cross-site")
            .header("x-agydesk-token", &config::AUTH_TOKENS.session_token)
            .header("content-type", "application/json")
            .body(Body::from(r#"{"target":"https://example.com","reveal":false}"#))
            .unwrap();
        assert_eq!(
            app.clone().oneshot(cross_site).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );

        // 4. DNS rebinding Host header must be rejected.
        let rebind = Request::builder()
            .method("GET")
            .uri("/api/vault")
            .header("host", "attacker-rebind.example:8780")
            .header("x-agydesk-token", &config::AUTH_TOKENS.session_token)
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(rebind).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );

        // 5. /api/guard/decide without UI-only guard token must be rejected (prevents sandbox self-approval).
        let self_approve = Request::builder()
            .method("POST")
            .uri("/api/guard/decide")
            .header("content-type", "application/json")
            .header("x-agydesk-token", &config::AUTH_TOKENS.session_token)
            .body(Body::from(r#"{"id":"g_1","allow":true,"remember":true}"#))
            .unwrap();
        assert_eq!(
            app.clone().oneshot(self_approve).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );

        // 6. /api/guard/decide WITH both session token and UI-only guard token succeeds.
        let legit_decide = Request::builder()
            .method("POST")
            .uri("/api/guard/decide")
            .header("content-type", "application/json")
            .header("x-agydesk-token", &config::AUTH_TOKENS.session_token)
            .header("x-agydesk-guard-ui", &config::AUTH_TOKENS.guard_ui_token)
            .body(Body::from(r#"{"id":"g_1","allow":false,"remember":false}"#))
            .unwrap();
        assert_eq!(
            app.clone().oneshot(legit_decide).await.unwrap().status(),
            StatusCode::OK
        );

        // 7. Spoofed Sec-Fetch-Dest: document WITHOUT boot_token must NOT receive session cookie.
        let spoof_doc = Request::builder()
            .method("GET")
            .uri("/")
            .header("sec-fetch-dest", "document")
            .body(Body::empty())
            .unwrap();
        let spoof_resp = app.clone().oneshot(spoof_doc).await.unwrap();
        assert!(
            spoof_resp.headers().get(header::SET_COOKIE).is_none(),
            "untrusted local process must not obtain session cookie via Sec-Fetch-Dest header"
        );

        // 8. Authentic WebView navigation WITH boot_token receives HttpOnly session cookie + strict CSP.
        let boot_doc = Request::builder()
            .method("GET")
            .uri(format!("/?v=1&boot={}", config::AUTH_TOKENS.boot_token))
            .header("sec-fetch-dest", "document")
            .body(Body::empty())
            .unwrap();
        let boot_resp = app.clone().oneshot(boot_doc).await.unwrap();
        let set_ck = boot_resp
            .headers()
            .get(header::SET_COOKIE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        assert!(set_ck.contains("agydesk_session=") && set_ck.contains("HttpOnly"));
        let csp = boot_resp
            .headers()
            .get(header::CONTENT_SECURITY_POLICY)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        assert!(csp.contains("default-src 'self'"));
    }

    #[tokio::test]
    async fn raw_html_and_svg_are_sandboxed_in_vault_and_local_raw() {
        let app = build_router();
        let saved_rel = ".chat_images/agydesk_sec_test_sandbox.html";
        let abs_p = vault::safe_path(saved_rel).expect("safe vault test path");
        if let Some(parent) = abs_p.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(
            &abs_p,
            b"<!doctype html><html><body><script>fetch('/api/vault')</script></body></html>",
        )
        .unwrap();

        let raw_req = Request::builder()
            .method("GET")
            .uri(format!("/api/raw/{}", saved_rel))
            .header("x-agydesk-token", &config::AUTH_TOKENS.session_token)
            .body(Body::empty())
            .unwrap();
        let raw_resp = app.clone().oneshot(raw_req).await.unwrap();
        assert_eq!(raw_resp.status(), StatusCode::OK);
        let raw_csp = raw_resp
            .headers()
            .get(header::CONTENT_SECURITY_POLICY)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        assert!(raw_csp.contains("sandbox") && raw_csp.contains("connect-src 'none'"));
        assert_eq!(
            raw_resp
                .headers()
                .get(header::X_CONTENT_TYPE_OPTIONS)
                .and_then(|v| v.to_str().ok()),
            Some("nosniff")
        );

        let enc = percent_encode_query(&abs_p.display().to_string());
        let loc_req = Request::builder()
            .method("GET")
            .uri(format!("/api/local_raw?path={}", enc))
            .header("x-agydesk-token", &config::AUTH_TOKENS.session_token)
            .body(Body::empty())
            .unwrap();
        let loc_resp = app.oneshot(loc_req).await.unwrap();
        assert_eq!(loc_resp.status(), StatusCode::OK);
        let loc_csp = loc_resp
            .headers()
            .get(header::CONTENT_SECURITY_POLICY)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        assert!(loc_csp.contains("sandbox") && loc_csp.contains("connect-src 'none'"));
        let _ = std::fs::remove_file(&abs_p);
    }

    #[test]
    fn win_bounds_multi_monitor_and_fallback() {
        let laptop = MonitorBox {
            x: 0,
            y: 0,
            w: 1920,
            h: 1080,
            scale: 1.25,
        };
        let ext = MonitorBox {
            x: -1920,
            y: -60,
            w: 1920,
            h: 1080,
            scale: 1.0,
        };
        let dual = [ext, laptop];

        // 1. Saved on external monitor (negative X & negative Y) restores on external monitor.
        let saved_ext = r#"{"w":1340,"h":840,"x":-1620,"y":-40,"max":true,"phys":true}"#;
        let b = resolve_win_bounds(Some(saved_ext), laptop, &dual);
        assert_eq!(b.x, -1620);
        assert_eq!(b.y, -40);
        assert_eq!(b.w, 1340);
        assert_eq!(b.h, 840);
        assert!(b.max);

        // 2. When external monitor is unplugged, falls back cleanly onto laptop screen.
        let single = [laptop];
        let b_unplugged = resolve_win_bounds(Some(saved_ext), laptop, &single);
        assert!(b_unplugged.x >= 0 && b_unplugged.x < laptop.w);
        assert!(b_unplugged.y >= 0 && b_unplugged.y < laptop.h);
        assert!(b_unplugged.max);

        // 3. Moving maximized window from laptop to external monitor relocates restore rect to external monitor.
        let mut b_live = default_bounds_on_monitor(laptop);
        b_live.max = true;
        relocate_bounds_if_monitor_changed(&mut b_live, ext);
        let mid_x = b_live.x + b_live.w / 2;
        let mid_y = b_live.y + b_live.h / 2;
        assert!(mid_x >= ext.x && mid_x < ext.x + ext.w);
        assert!(mid_y >= ext.y && mid_y < ext.y + ext.h);

        // 4. Resize direction parser covers all 8 edges/corners.
        for code in ["n", "s", "e", "w", "nw", "ne", "sw", "se"] {
            assert!(WinResizeDir::from_code(code).is_some());
        }
        assert!(WinResizeDir::from_code("invalid").is_none());

        // 5. Taskbar cursor launch: opens on whichever monitor's taskbar was clicked,
        //    remembering each monitor's own saved position & size!
        let b_laptop_custom = WinBounds {
            w: 1200,
            h: 780,
            x: 220,
            y: 90,
            max: false,
        };
        let b_ext_custom = WinBounds {
            w: 1420,
            h: 920,
            x: -1700,
            y: -20,
            max: true,
        };
        let json1 = encode_win_bounds_json(None, &b_laptop_custom, &dual);
        let json2 = encode_win_bounds_json(Some(&json1), &b_ext_custom, &dual);

        // Last closed on external monitor, but user clicks Laptop taskbar at (520, 1060):
        let on_laptop = resolve_win_bounds_for_launch(Some(&json2), Some((520, 1060)), laptop, &dual);
        assert_eq!(on_laptop, b_laptop_custom);

        // User clicks External monitor taskbar at (-1200, 1005):
        let on_ext = resolve_win_bounds_for_launch(Some(&json2), Some((-1200, 1005)), laptop, &dual);
        assert_eq!(on_ext, b_ext_custom);

        // First-time launch on a monitor with no per-monitor history relocates cleanly onto clicked monitor:
        let only_ext_saved = r#"{"w":1340,"h":840,"x":-1620,"y":-40,"max":false,"phys":true}"#;
        let relocated = resolve_win_bounds_for_launch(Some(only_ext_saved), Some((600, 1060)), laptop, &dual);
        assert!(relocated.x >= laptop.x && relocated.x + relocated.w <= laptop.x + laptop.w);
        assert!(relocated.y >= laptop.y && relocated.y + relocated.h <= laptop.y + laptop.h);
    }
}
