use crate::config::{
    claude_model_for, effective_effort, is_restricted_session, is_study_session, model_for,
    provider_spec, resolve_live_model, AGY_BIN, CLAUDE_BIN, CLI_WORKSPACE, DRIVE_DIR,
    LLAMA_URL, OLLAMA_URL, PERSONAL_DIRS, VAULT_DIR, WORKSPACE,
};
use crate::router::CLOUD_CHAIN;
use crate::store;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};

const CREATE_NO_WINDOW: u32 = 0x08000000;

fn is_same_or_inside(child: &Path, parent: &Path) -> bool {
    let c = child
        .to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase();
    let p = parent
        .to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase();
    !p.is_empty() && (c == p || c.starts_with(&format!("{}\\", p)))
}

type StepCallback = Arc<dyn Fn(String) + Send + Sync>;

struct WarmAgyProc {
    child: Child,
    pid: u32,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    model: String,
    effort: String,
    mode: String,
    guard_backed: bool,
    restricted: bool,
    cwd: PathBuf,
    conv_id: Option<String>,
    last_used: Instant,
    stderr_lines: Arc<Mutex<Vec<String>>>,
    auth_cb: Arc<Mutex<Option<StepCallback>>>,
}

impl WarmAgyProc {
    fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    fn kill_now(mut self) {
        let _ = Command::new("taskkill")
            .args(["/F", "/T", "/PID", &self.pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

static PROCS: Lazy<Mutex<HashMap<String, u32>>> = Lazy::new(|| Mutex::new(HashMap::new()));
static WARM_PROCS: Lazy<Mutex<HashMap<String, WarmAgyProc>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));
static WARM_ACP_PROCS: Lazy<Mutex<HashMap<String, WarmAcpProc>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));
static LAST_ASK_QUESTIONS: Lazy<Mutex<HashMap<String, Value>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

fn clear_last_ask_questions(session: &str) {
    if let Ok(mut m) = LAST_ASK_QUESTIONS.lock() {
        m.remove(session);
    }
}

fn store_last_ask_questions(session: &str, args: Option<&Value>) {
    let Some(qs) = args.and_then(|a| a.get("questions")).and_then(|q| q.as_array()) else {
        return;
    };
    if qs.is_empty() {
        return;
    }
    if let Ok(mut m) = LAST_ASK_QUESTIONS.lock() {
        m.insert(session.to_string(), Value::Array(qs.clone()));
    }
}

pub fn take_last_ask_questions(session: &str) -> Option<Value> {
    LAST_ASK_QUESTIONS
        .lock()
        .ok()
        .and_then(|mut m| m.remove(session))
}
static RESET_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)Resets in (?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?").unwrap());

const MAX_WARM_PROCS: usize = 3;

struct WarmAcpProc {
    child: Child,
    pid: u32,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    session_id: String,
    current_model: String,
    restricted: bool,
    cwd: PathBuf,
    cumulative_tokens: i64,
    next_rpc_id: u64,
    last_used: Instant,
    stderr_lines: Arc<Mutex<Vec<String>>>,
    auth_cb: Arc<Mutex<Option<StepCallback>>>,
}

impl WarmAcpProc {
    fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    fn kill_now(mut self) {
        let _ = writeln!(
            self.stdin,
            "{}",
            json!({
                "jsonrpc": "2.0",
                "method": "session/cancel",
                "params": { "sessionId": self.session_id }
            })
        );
        let _ = self.stdin.flush();
        let _ = Command::new("taskkill")
            .args(["/F", "/T", "/PID", &self.pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn parse_reset_s(err: &str) -> i64 {
    let Some(cap) = RESET_RE.captures(err) else {
        return 3600;
    };
    let h: i64 = cap.get(1).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
    let mn: i64 = cap.get(2).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
    let s: i64 = cap.get(3).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
    (h * 3600 + mn * 60 + s).max(60)
}

pub fn resolve_session_work_dir(session: &str, restricted: bool) -> PathBuf {
    if restricted {
        return VAULT_DIR.clone();
    }
    if let Some(custom) = crate::store::get_session_cwd(session) {
        let p = PathBuf::from(&custom);
        if p.is_dir() {
            return p;
        }
    }
    CLI_WORKSPACE.clone()
}

pub fn agy_available() -> bool {
    let bin = &*AGY_BIN;
    Path::new(bin).exists() || bin == "agy"
}

pub fn agy_installed_exact() -> bool {
    Path::new(&*AGY_BIN).is_file()
}

pub fn claude_available() -> bool {
    let bin = &*CLAUDE_BIN;
    if Path::new(bin).is_file() {
        return true;
    }
    if bin == "claude" {
        if let Ok(out) = Command::new("where.exe")
            .arg("claude")
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            return out.status.success();
        }
    }
    false
}

pub async fn llama_alive() -> bool {
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_millis(900))
        .build()
    else {
        return false;
    };
    client
        .get(format!("{}/health", &*LLAMA_URL))
        .send()
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false)
}

/// True when any local backend (llama-server or Ollama) is reachable.
pub async fn ollama_alive() -> bool {
    llama_alive().await || ollama_alive_ollama().await
}

async fn ollama_alive_ollama() -> bool {
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_millis(900))
        .build()
    else {
        return false;
    };
    let url = format!("{}/api/tags", &*OLLAMA_URL);
    client
        .get(url)
        .send()
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false)
}

pub fn kill_session_proc(session: &str) -> bool {
    let warm = WARM_PROCS.lock().ok().and_then(|mut m| m.remove(session));
    let warm_acp = WARM_ACP_PROCS.lock().ok().and_then(|mut m| m.remove(session));
    let pid = PROCS.lock().ok().and_then(|mut m| m.remove(session));
    let mut killed = false;
    if let Some(wp) = warm {
        wp.kill_now();
        killed = true;
    }
    if let Some(ap) = warm_acp {
        ap.kill_now();
        killed = true;
    }
    if let Some(p) = pid {
        let _ = Command::new("taskkill")
            .args(["/F", "/T", "/PID", &p.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        killed = true;
    }
    killed
}

pub fn reap_idle_procs(max_idle: Duration) -> usize {
    let mut stale: Vec<(String, WarmAgyProc)> = Vec::new();
    if let Ok(mut map) = WARM_PROCS.lock() {
        let keys: Vec<String> = map
            .iter_mut()
            .filter_map(|(k, wp)| {
                if wp.last_used.elapsed() >= max_idle || !wp.is_alive() {
                    Some(k.clone())
                } else {
                    None
                }
            })
            .collect();
        for k in keys {
            if let Some(wp) = map.remove(&k) {
                stale.push((k, wp));
            }
        }
    }
    let mut stale_acp: Vec<(String, WarmAcpProc)> = Vec::new();
    if let Ok(mut map) = WARM_ACP_PROCS.lock() {
        let keys: Vec<String> = map
            .iter_mut()
            .filter_map(|(k, wp)| {
                if wp.last_used.elapsed() >= max_idle || !wp.is_alive() {
                    Some(k.clone())
                } else {
                    None
                }
            })
            .collect();
        for k in keys {
            if let Some(wp) = map.remove(&k) {
                stale_acp.push((k, wp));
            }
        }
    }
    let count = stale.len() + stale_acp.len();
    for (sess, wp) in stale {
        if let Ok(mut pm) = PROCS.lock() {
            if pm.get(&sess).copied() == Some(wp.pid) {
                pm.remove(&sess);
            }
        }
        wp.kill_now();
    }
    for (sess, ap) in stale_acp {
        if let Ok(mut pm) = PROCS.lock() {
            if pm.get(&sess).copied() == Some(ap.pid) {
                pm.remove(&sess);
            }
        }
        ap.kill_now();
    }
    count
}

pub fn kill_all_procs() {
    let all_warm: Vec<WarmAgyProc> = WARM_PROCS
        .lock()
        .ok()
        .map(|mut m| m.drain().map(|(_, v)| v).collect())
        .unwrap_or_default();
    for wp in all_warm {
        wp.kill_now();
    }
    let all_acp: Vec<WarmAcpProc> = WARM_ACP_PROCS
        .lock()
        .ok()
        .map(|mut m| m.drain().map(|(_, v)| v).collect())
        .unwrap_or_default();
    for ap in all_acp {
        ap.kill_now();
    }
    let all_pids: Vec<u32> = PROCS
        .lock()
        .ok()
        .map(|mut m| m.drain().map(|(_, v)| v).collect())
        .unwrap_or_default();
    for p in all_pids {
        let _ = Command::new("taskkill")
            .args(["/F", "/T", "/PID", &p.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
}

pub fn warm_pool_count() -> usize {
    let w = WARM_PROCS.lock().map(|m| m.len()).unwrap_or(0);
    let a = WARM_ACP_PROCS.lock().map(|m| m.len()).unwrap_or(0);
    w + a
}

fn evict_lru_warm_procs(keep_session: &str) {
    loop {
        let mut oldest: Option<(bool, String, Instant)> = None;
        let mut total = 0usize;
        if let Ok(map) = WARM_PROCS.lock() {
            total += map.len();
            for (k, wp) in map.iter() {
                if k == keep_session {
                    continue;
                }
                if oldest.as_ref().map(|o| wp.last_used < o.2).unwrap_or(true) {
                    oldest = Some((false, k.clone(), wp.last_used));
                }
            }
        }
        if let Ok(map) = WARM_ACP_PROCS.lock() {
            total += map.len();
            for (k, ap) in map.iter() {
                if k == keep_session {
                    continue;
                }
                if oldest.as_ref().map(|o| ap.last_used < o.2).unwrap_or(true) {
                    oldest = Some((true, k.clone(), ap.last_used));
                }
            }
        }
        if total <= MAX_WARM_PROCS {
            break;
        }
        let Some((is_acp, key, _)) = oldest else {
            break;
        };
        if is_acp {
            if let Some(ap) = WARM_ACP_PROCS.lock().ok().and_then(|mut m| m.remove(&key)) {
                if let Ok(mut pm) = PROCS.lock() {
                    if pm.get(&key).copied() == Some(ap.pid) {
                        pm.remove(&key);
                    }
                }
                ap.kill_now();
            }
        } else if let Some(wp) = WARM_PROCS.lock().ok().and_then(|mut m| m.remove(&key)) {
            if let Ok(mut pm) = PROCS.lock() {
                if pm.get(&key).copied() == Some(wp.pid) {
                    pm.remove(&key);
                }
            }
            wp.kill_now();
        }
    }
}

async fn mock_reply(provider: &str, prompt: &str, why: &str) -> (String, i64, bool, Option<String>) {
    tokio::time::sleep(Duration::from_millis(600)).await;
    let snippet: String = prompt.chars().take(160).collect();
    (
        format!("[DEMO · {}] {}. İstek: {}", provider, why, snippet),
        0,
        false,
        None,
    )
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
    }
    out
}

async fn llama_complete(prompt: &str) -> Option<(String, i64)> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .ok()?;
    let body = json!({
        "messages": [{"role": "user", "content": format!("/no_think {}", prompt)}],
        "stream": false
    });
    let resp = client
        .post(format!("{}/v1/chat/completions", &*LLAMA_URL))
        .json(&body)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let j = resp.json::<Value>().await.ok()?;
    let text = j["choices"][0]["message"]["content"].as_str()?.to_string();
    // Strip empty/leftover <think> block if the model emits one.
    let text = match (text.find("<think>"), text.find("</think>")) {
        (Some(a), Some(b)) if b > a => format!("{}{}", &text[..a], &text[b + 8..]).trim().to_string(),
        _ => text,
    };
    let tokens = j["usage"]["completion_tokens"].as_i64().unwrap_or(0);
    Some((text, tokens))
}

async fn local_complete(prompt: &str, image_paths: &[PathBuf]) -> (String, i64, bool, Option<String>) {
    // llama-server is text-only here; images still go to Ollama when present.
    if image_paths.is_empty() && llama_alive().await {
        if let Some((text, tokens)) = llama_complete(prompt).await {
            return (text, tokens, true, None);
        }
    }
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
    else {
        return mock_reply("local", prompt, "HTTP istemci hatası").await;
    };
    let url = format!("{}/api/generate", &*OLLAMA_URL);
    let mut body = json!({
        "model": model_for("local", "low"),
        "prompt": prompt,
        "think": false,
        "stream": false
    });
    if !image_paths.is_empty() {
        let b64s: Vec<String> = image_paths
            .iter()
            .filter_map(|p| std::fs::read(p).ok())
            .filter(|bytes| !bytes.is_empty() && bytes.len() <= 20 * 1024 * 1024)
            .map(|bytes| encode_base64(&bytes))
            .collect();
        if !b64s.is_empty() {
            if let Some(obj) = body.as_object_mut() {
                obj.insert("images".to_string(), json!(b64s));
            }
        }
    }
    if let Ok(resp) = client.post(url).json(&body).send().await {
        if resp.status().is_success() {
            if let Ok(j) = resp.json::<Value>().await {
                let text = j
                    .get("response")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let tokens = j.get("eval_count").and_then(|v| v.as_i64()).unwrap_or(0);
                return (text, tokens, true, None);
            }
        }
    }
    mock_reply("local", prompt, "Ollama çalışmıyor (yerel model kapalı)").await
}

pub fn strip_html_for_handoff(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(4096));
    let mut in_tag = false;
    let mut skip_block = false;
    let bytes = raw.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if !in_tag && bytes[i] == b'<' {
            let tail = &raw[i..];
            let lower_prefix: String = tail.chars().take(16).collect::<String>().to_ascii_lowercase();
            if lower_prefix.starts_with("<style") || lower_prefix.starts_with("<script") {
                skip_block = true;
            } else if lower_prefix.starts_with("</style") || lower_prefix.starts_with("</script") {
                skip_block = false;
            }
            in_tag = true;
            if !out.ends_with(' ') && !out.is_empty() {
                out.push(' ');
            }
            i += 1;
            continue;
        }
        if in_tag {
            if bytes[i] == b'>' {
                in_tag = false;
            }
            i += 1;
            continue;
        }
        if !skip_block {
            if let Some(ch) = raw[i..].chars().next() {
                out.push(ch);
                i += ch.len_utf8();
                continue;
            }
        }
        i += 1;
    }
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut it = s.chars();
    let taken: String = it.by_ref().take(max_chars).collect();
    if it.next().is_some() {
        format!("{}…", taken.trim_end())
    } else {
        taken
    }
}

fn extract_handoff_keywords(lines: &[(String, String)], max_kw: usize) -> Vec<String> {
    const STOP: &[&str] = &[
        "ve", "veya", "ile", "için", "ama", "fakat", "ancak", "gibi", "daha", "çok", "bir",
        "bu", "şu", "o", "da", "de", "mi", "mı", "mu", "mü", "ne", "nasıl", "neden", "zaman",
        "kadar", "olarak", "olan", "oldu", "olsun", "istiyorum", "isterim", "lütfen", "ben",
        "sen", "biz", "siz", "bana", "sana", "bunu", "şunu", "bunun", "aynı", "sadece",
        "ayrıca", "sonra", "önce", "şimdi", "burada", "orada", "var", "yok", "evet", "hayır",
        "tüm", "her", "hiç", "yap", "et", "ol", "the", "and", "for", "with", "that", "this",
    ];
    let mut freq: HashMap<String, (usize, String)> = HashMap::new();
    for (role, text) in lines {
        let weight = if role == "me" { 2usize } else { 1usize };
        for raw_tok in text.split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-' && c != '.') {
            let tok = raw_tok.trim_matches(|c: char| c == '.' || c == '-' || c == '_');
            if tok.chars().count() < 3 || tok.chars().count() > 36 {
                continue;
            }
            if tok.chars().all(|c| c.is_ascii_digit()) {
                continue;
            }
            let low = tok.to_lowercase();
            if STOP.contains(&low.as_str()) {
                continue;
            }
            let is_special = tok.chars().any(|c| c.is_uppercase())
                || tok.contains('.')
                || tok.contains('_')
                || tok.contains('-');
            let score = weight + if is_special { 2 } else { 0 };
            let entry = freq.entry(low).or_insert_with(|| (0, tok.to_string()));
            entry.0 += score;
        }
    }
    let mut ranked: Vec<(usize, String)> = freq.into_values().collect();
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    ranked.into_iter().take(max_kw).map(|(_, w)| w).collect()
}

pub fn build_deterministic_handoff(history: &[(String, String)]) -> String {
    let cleaned: Vec<(String, String)> = history
        .iter()
        .map(|(w, h)| (w.clone(), strip_html_for_handoff(h)))
        .filter(|(_, t)| !t.is_empty())
        .collect();
    if cleaned.is_empty() {
        return String::new();
    }
    let kws = extract_handoff_keywords(&cleaned, 10);
    let mut lines: Vec<String> = Vec::new();
    if !kws.is_empty() {
        lines.push(format!("Kilit kelimeler: {}", kws.join(", ")));
    }
    let tail_start = cleaned.len().saturating_sub(4);
    for (role, txt) in &cleaned[tail_start..] {
        let who = if role == "me" { "Kullanıcı" } else { "Önceki AI" };
        let cap = if role == "me" { 240 } else { 160 };
        lines.push(format!("- {}: {}", who, truncate_chars(txt, cap)));
    }
    truncate_chars(&lines.join("\n"), 950)
}

async fn local_quick_text(prompt: &str, max_tokens: u32, timeout_secs: u64) -> Option<String> {
    if llama_alive().await {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(timeout_secs))
            .build()
            .ok()?;
        let body = json!({
            "messages": [{"role": "user", "content": format!("/no_think {}", prompt)}],
            "max_tokens": max_tokens,
            "temperature": 0.1,
            "stream": false
        });
        if let Ok(resp) = client
            .post(format!("{}/v1/chat/completions", &*LLAMA_URL))
            .json(&body)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(j) = resp.json::<Value>().await {
                    if let Some(raw) = j["choices"][0]["message"]["content"].as_str() {
                        let cleaned = match (raw.find("<think>"), raw.find("</think>")) {
                            (Some(a), Some(b)) if b > a => {
                                format!("{}{}", &raw[..a], &raw[b + 8..]).trim().to_string()
                            }
                            _ => raw.trim().to_string(),
                        };
                        if !cleaned.is_empty() {
                            return Some(cleaned);
                        }
                    }
                }
            }
        }
    }
    if ollama_alive_ollama().await {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(timeout_secs))
            .build()
            .ok()?;
        let body = json!({
            "model": model_for("local", "low"),
            "prompt": prompt,
            "think": false,
            "stream": false,
            "options": { "num_predict": max_tokens, "temperature": 0.1 }
        });
        if let Ok(resp) = client
            .post(format!("{}/api/generate", &*OLLAMA_URL))
            .json(&body)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(j) = resp.json::<Value>().await {
                    if let Some(t) = j.get("response").and_then(|v| v.as_str()) {
                        let s = t.trim().to_string();
                        if !s.is_empty() {
                            return Some(s);
                        }
                    }
                }
            }
        }
    }
    None
}

/// Builds a compact, low-token handoff summary + keywords from prior chat messages
/// so switching models (e.g. local → Neon) continues seamlessly without replaying full history.
pub async fn summarize_handoff_local(history: &[(String, String)], current_req: &str) -> String {
    let cleaned: Vec<(String, String)> = history
        .iter()
        .map(|(w, h)| (w.clone(), strip_html_for_handoff(h)))
        .filter(|(_, t)| !t.is_empty())
        .collect();
    if cleaned.is_empty() {
        return String::new();
    }
    let tail_start = cleaned.len().saturating_sub(6);
    let mut transcript = String::new();
    for (role, txt) in &cleaned[tail_start..] {
        let who = if role == "me" { "Kullanıcı" } else { "Asistan" };
        let cap = if role == "me" { 360 } else { 220 };
        transcript.push_str(&format!("{}: {}\n", who, truncate_chars(txt, cap)));
    }
    let prompt = format!(
        "Aşağıdaki sohbet geçmişini başka bir AI modeline aktarmak için ÇOK KISA özetle.\n\
Sadece şu 3 satırı yaz, başka açıklama ekleme:\n\
Konu: <tek kısa cümle>\n\
Kilit kelimeler: <virgülle ayrılmış en önemli terimler/özellikler/dosyalar>\n\
Durum: <kullanıcının önceki isteği ve ne yapıldığı/eksik kaldığı, en fazla 2 kısa cümle>\n\n\
Sohbet geçmişi:\n{}\nYeni mesaj: {}",
        transcript,
        truncate_chars(current_req, 200)
    );
    if let Some(summary) = local_quick_text(&prompt, 170, 4).await {
        return truncate_chars(&summary, 900);
    }
    build_deterministic_handoff(&cleaned)
}

/// Fast local "traffic cop" for ambiguous auto-routed prompts across all sessions.
/// Returns Some("local" | "gemini-hydrogen" | "gemini-helium" | "gemini-neon") within ~3s, or None on timeout/offline.
pub async fn classify_route_local(
    user_text: &str,
    session: &str,
    source_count: usize,
    last_provider: Option<&str>,
) -> Option<&'static str> {
    let sess_hint = if is_study_session(session) {
        "AgyStudy (ders/kaynak çalışma)"
    } else if is_restricted_session(session) {
        "AgyNote (not/belge)"
    } else {
        "AgyAI (genel)"
    };
    let last_hint = last_provider.unwrap_or("yok");
    let prompt = format!(
        "Sen bir akıllı görev yönlendiricisin. Kelimelere değil kullanıcının GERÇEK NİYETİNE ve bağlama bakarak SADECE tek kelime yaz: LOCAL, FAST, BALANCED veya DEEP.\n\
- LOCAL: Araçsız ve kaynaksız çok basit çeviri, kısa özet, imla düzeltme veya basit genel bilgi.\n\
- FAST: Kısa/basit sohbet, hızlı tek adımlı bilgi veya basit uygulama/dosya işlemi.\n\
- BALANCED: Ders çalışma, soru/sınav hazırlama, kavram ve yöntem ayrımı, karşılaştırma, kaynaklar üzerinden sentez, orta düzey analiz veya çok adımlı sohbet.\n\
- DEEP: Ağır matematik/ispat, karmaşık mühendislik/mimari tasarım, derin çok katmanlı analiz veya zor hata ayıklama.\n\
Bağlam: sekme={sess_hint}, ekli_kaynak={source_count}, önceki_model={last_hint}\n\
İstek: {}\n\
Cevap (tek kelime):",
        truncate_chars(user_text, 450)
    );
    let raw = local_quick_text(&prompt, 12, 3).await?;
    let tok = raw
        .split_whitespace()
        .next()
        .unwrap_or("")
        .trim_matches(|c: char| !c.is_ascii_alphabetic())
        .to_ascii_uppercase();
    match tok.as_str() {
        "LOCAL" if source_count == 0 => Some("local"),
        "LOCAL" => Some("gemini-hydrogen"),
        "FAST" | "CLOUD" => Some("gemini-hydrogen"),
        "BALANCED" | "MEDIUM" | "HELIUM" => Some("gemini-helium"),
        "DEEP" | "NEON" => Some("gemini-neon"),
        _ => None,
    }
}

fn agy_command() -> Command {
    let bin = &*AGY_BIN;
    if bin.to_lowercase().ends_with(".cmd") || bin.to_lowercase().ends_with(".bat") {
        let mut c = Command::new("cmd.exe");
        c.args(["/C", bin]);
        c
    } else {
        Command::new(bin)
    }
}

pub fn detect_auth_hint(line: &str) -> Option<String> {
    let low = line.to_lowercase();
    let is_auth = low.contains("accounts.google.com")
        || low.contains("oauth")
        || low.contains("open your browser")
        || low.contains("sign in")
        || low.contains("authenticate")
        || low.contains("authentication")
        || low.contains("login");
    if !is_auth {
        return None;
    }
    if let Some(idx) = line.find("https://") {
        let url: String = line[idx..]
            .split_whitespace()
            .next()
            .unwrap_or("")
            .trim_end_matches(|c: char| matches!(c, ')' | ']' | '"' | '\'' | ','))
            .to_string();
        if !url.is_empty() {
            return Some(format!(
                "🔑 Tarayıcıda oturum açılması bekleniyor: {} (girişi tamamla veya ■ Dur ile iptal et)",
                url
            ));
        }
    }
    Some("🔑 Tarayıcıda Google oturumu açılması bekleniyor (Chrome penceresini tamamla veya ■ Dur ile iptal et)…".to_string())
}

pub fn is_auth_error(msg: &str) -> bool {
    let low = msg.to_lowercase();
    [
        "authentication failed",
        "auth_required",
        "unauthenticated",
        "unauthorized",
        "login required",
        "not logged in",
        "invalid_grant",
        "token expired",
    ]
    .iter()
    .any(|k| low.contains(k))
}

pub fn run_agy_login_sync() -> Result<(), String> {
    let mut cmd = agy_command();
    cmd.args([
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
    ])
    .current_dir(&*WORKSPACE)
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .creation_flags(CREATE_NO_WINDOW);

    let out = cmd.output().map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    for line in stdout.lines() {
        let t = line.trim();
        if t.starts_with('{') {
            if let Ok(v) = serde_json::from_str::<Value>(t) {
                let err = v
                    .get("error")
                    .or_else(|| v.get("result").and_then(|r| r.get("error")))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .trim();
                if !err.is_empty() {
                    return Err(err.to_string());
                }
            }
        }
    }
    if out.status.success() {
        return Ok(());
    }
    let msg = stderr.trim();
    if !msg.is_empty() {
        return Err(msg.to_string());
    }
    Err(format!(
        "agy giriş çıkış kodu: {}",
        out.status.code().unwrap_or(-1)
    ))
}

fn spawn_warm_proc(
    session: &str,
    model: &str,
    effort: &str,
    mode: &str,
    restricted: bool,
    conv_id: Option<&str>,
) -> Result<WarmAgyProc, String> {
    let mut cmd = agy_command();
    cmd.args([
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--model",
        model,
        "--effort",
        effort,
        "--print-timeout",
        "300s",
        "-p=",
    ]);

    let mut guard_backed = false;
    let work_dir = resolve_session_work_dir(session, restricted);
    if restricted {
        // Hard security boundary is enforced by PreToolUse hook (agydesk-guard.exe, matcher="*").
        // Fail-closed: only pass --dangerously-skip-permissions when the guard binary exists
        // and `<VAULT_DIR>/.agents/hooks.json` is verified on disk.
        let study = is_study_session(session);
        if crate::vault_guard::ensure_vault_guard_installed().is_ok() {
            cmd.arg("--dangerously-skip-permissions");
        } else {
            cmd.args(["--mode", "accept-edits"]);
        }
        cmd.env("AGYDESK_SCOPE", if study { "study" } else { "restricted" });
        cmd.env("AGYDESK_SESSION", session);
        cmd.env("AGYDESK_API_URL", "http://127.0.0.1:8780");
        cmd.env(
            "AGYDESK_GUARD_TOKEN",
            &crate::config::AUTH_TOKENS.guard_req_token,
        );
        if let Some(ref drive) = *DRIVE_DIR {
            if drive.exists() {
                cmd.arg("--add-dir").arg(drive);
            }
        }
        if study {
            for (_, _, pdir) in PERSONAL_DIRS.iter() {
                if pdir.exists() {
                    cmd.arg("--add-dir").arg(pdir);
                }
            }
        }
        cmd.current_dir(&work_dir);
    } else {
        let cli_scope = crate::vault_guard::mode_to_cli_scope(mode);
        let guard_installed = crate::vault_guard::ensure_cli_guard_installed().is_ok();
        if guard_installed {
            // Always route CLI permissions through live agydesk-guard.exe so switching
            // Onaylı (g) / Akıllı (y) / Tam otomatik (r) keeps the warm agy process alive.
            guard_backed = true;
            cmd.arg("--dangerously-skip-permissions");
            cmd.env("AGYDESK_SCOPE", cli_scope);
            cmd.env("AGYDESK_SESSION", session);
            cmd.env("AGYDESK_API_URL", "http://127.0.0.1:8780");
            cmd.env(
                "AGYDESK_GUARD_TOKEN",
                &crate::config::AUTH_TOKENS.guard_req_token,
            );
        } else {
            if mode == "r" {
                cmd.arg("--dangerously-skip-permissions");
            } else if mode == "y" {
                cmd.args(["--mode", "auto"]);
            } else {
                cmd.args(["--mode", "accept-edits"]);
            }
            cmd.env("AGYDESK_SCOPE", cli_scope);
        }
        if !is_same_or_inside(&CLI_WORKSPACE, &work_dir) && CLI_WORKSPACE.exists() {
            cmd.arg("--add-dir").arg(&*CLI_WORKSPACE);
        }
        if !is_same_or_inside(&VAULT_DIR, &work_dir)
            && !is_same_or_inside(&VAULT_DIR, &CLI_WORKSPACE)
            && VAULT_DIR.exists()
        {
            cmd.arg("--add-dir").arg(&*VAULT_DIR);
        }
        if let Some(ref drive) = *DRIVE_DIR {
            if drive.exists() && !is_same_or_inside(drive, &work_dir) {
                cmd.arg("--add-dir").arg(drive);
            }
        }
        cmd.current_dir(&work_dir);
    }
    if let Some(cid) = conv_id {
        if !cid.is_empty() {
            cmd.args(["--conversation", cid]);
        }
    }

    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let pid = child.id();
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "agy stdin alınamadı".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "agy stdout alınamadı".to_string())?;
    let stderr_pipe = child.stderr.take();

    if let Ok(mut m) = PROCS.lock() {
        m.insert(session.to_string(), pid);
    }

    let stderr_lines: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let auth_cb: Arc<Mutex<Option<StepCallback>>> = Arc::new(Mutex::new(None));

    if let Some(se) = stderr_pipe {
        let se_lines = Arc::clone(&stderr_lines);
        let se_cb = Arc::clone(&auth_cb);
        std::thread::spawn(move || {
            let reader = BufReader::new(se);
            for line in reader.lines().flatten() {
                let t = line.trim().to_string();
                if t.is_empty() {
                    continue;
                }
                if let Some(hint) = detect_auth_hint(&t) {
                    if let Ok(guard) = se_cb.lock() {
                        if let Some(ref cb) = *guard {
                            cb(hint);
                        }
                    }
                }
                if let Ok(mut buf) = se_lines.lock() {
                    if buf.len() >= 60 {
                        buf.remove(0);
                    }
                    buf.push(t);
                }
            }
        });
    }

    Ok(WarmAgyProc {
        child,
        pid,
        stdin,
        stdout: BufReader::new(stdout),
        model: model.to_string(),
        effort: effort.to_string(),
        mode: mode.to_string(),
        guard_backed,
        restricted,
        cwd: work_dir,
        conv_id: conv_id.map(|s| s.to_string()),
        last_used: Instant::now(),
        stderr_lines,
        auth_cb,
    })
}

fn run_turn_on_warm<F, FD>(
    session: &str,
    wp: &mut WarmAgyProc,
    prompt: &str,
    on_step: &F,
    on_delta: &FD,
) -> (Result<(String, i64, bool, Option<String>), String>, bool, bool)
where
    F: Fn(String) + Send + Sync + Clone + 'static,
    FD: Fn(String) + Send + Sync,
{
    if let Ok(mut buf) = wp.stderr_lines.lock() {
        buf.clear();
    }
    let step_arc: StepCallback = Arc::new(on_step.clone());
    if let Ok(mut guard) = wp.auth_cb.lock() {
        *guard = Some(Arc::clone(&step_arc));
    }

    let payload = json!({
        "event": "user",
        "message": { "content": prompt }
    });
    let write_res = writeln!(wp.stdin, "{}", payload).and_then(|_| wp.stdin.flush());
    if let Err(e) = write_res {
        if let Ok(mut guard) = wp.auth_cb.lock() {
            *guard = None;
        }
        return (Err(format!("agy stdin hatası: {}", e)), false, true);
    }

    let mut new_conv = wp.conv_id.clone();
    let mut chunks: Vec<String> = Vec::new();
    let mut tool_logs: Vec<String> = Vec::new();
    let mut final_resp: Option<String> = None;
    let mut agy_err: Option<String> = None;
    let mut tokens: i64 = 0;
    let mut last_step_label = String::new();
    let mut got_result = false;

    let got_json = Arc::new(AtomicBool::new(false));
    let done_flag = Arc::new(AtomicBool::new(false));

    std::thread::scope(|scope| {
        let wd_got = Arc::clone(&got_json);
        let wd_done = Arc::clone(&done_flag);
        scope.spawn(move || {
            for _ in 0..24 {
                if wd_done.load(Ordering::Relaxed) || wd_got.load(Ordering::Relaxed) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(500));
            }
            if !wd_done.load(Ordering::Relaxed) && !wd_got.load(Ordering::Relaxed) {
                on_step(
                    "⏳ agy CLI bekleniyor — Chrome'da oturum açma ekranı açıldıysa girişi tamamla (veya ■ Dur ile iptal et)…".to_string(),
                );
            }
        });

        let mut line = String::new();
        loop {
            line.clear();
            match wp.stdout.read_line(&mut line) {
                Ok(0) => break, // EOF
                Err(_) => break,
                Ok(_) => {}
            }
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if !trimmed.starts_with('{') {
                if let Some(hint) = detect_auth_hint(trimmed) {
                    got_json.store(true, Ordering::Relaxed);
                    on_step(hint);
                }
                continue;
            }
            let Ok(ev) = serde_json::from_str::<Value>(trimmed) else {
                continue;
            };
            got_json.store(true, Ordering::Relaxed);
            let etype = ev.get("event").and_then(|v| v.as_str()).unwrap_or("");
            match etype {
                "init" => {
                    if let Some(cid) = ev.get("conversation_id").and_then(|v| v.as_str()) {
                        new_conv = Some(cid.to_string());
                    }
                }
                "step_update" => {
                    if let Some(su) = ev.get("step_update") {
                        if let Some(cid) = su.get("conversation_id").and_then(|v| v.as_str()) {
                            new_conv = Some(cid.to_string());
                        }
                        let stype = su.get("step_type").and_then(|v| v.as_str()).unwrap_or("");
                        let mut has_delta = false;
                        if let Some(delta) = su.get("text_delta").and_then(|v| v.as_str()) {
                            if !delta.is_empty() {
                                has_delta = true;
                                chunks.push(delta.to_string());
                                on_delta(delta.to_string());
                            }
                        }
                        if let Some(err) = su.get("error").and_then(|v| v.as_str()) {
                            if !err.trim().is_empty() {
                                agy_err = Some(err.trim().to_string());
                            }
                        } else if let Some(terr) = su
                            .get("tool_info")
                            .and_then(|ti| ti.get("error"))
                            .and_then(|e| e.get("message"))
                            .and_then(|v| v.as_str())
                        {
                            let t = terr.trim();
                            if !t.is_empty() {
                                let msg = format!("⚠ Araç engellendi/hata: {}", t);
                                if !tool_logs.contains(&msg) {
                                    tool_logs.push(msg);
                                }
                            }
                        }
                        let mut tlabel = String::new();
                        let pick_label = |tname: &str, obj: Option<&Value>| {
                            let tsum = obj
                                .and_then(|o| {
                                    o.get("toolSummary")
                                        .or_else(|| o.get("Path"))
                                        .and_then(|v| v.as_str())
                                })
                                .unwrap_or(tname)
                                .trim_matches('"');
                            format!("🛠 {}: {}", tname, tsum)
                        };
                        if let Some(t0) = su
                            .get("tool_calls")
                            .and_then(|v| v.as_array())
                            .and_then(|a| a.first())
                        {
                            let tname = t0.get("name").and_then(|v| v.as_str()).unwrap_or("tool");
                            if tname == "ask_question" {
                                store_last_ask_questions(session, t0.get("args"));
                            }
                            tlabel = pick_label(tname, t0.get("args"));
                        } else if let Some(tname) = su.get("tool_name").and_then(|v| v.as_str()) {
                            let params = su.get("tool_info").and_then(|i| i.get("parameters"));
                            if tname == "ask_question" {
                                store_last_ask_questions(session, params);
                            }
                            tlabel = pick_label(tname, params);
                        }
                        if !tlabel.is_empty() {
                            if !tool_logs.contains(&tlabel) {
                                tool_logs.push(tlabel.clone());
                            }
                            if last_step_label != tlabel {
                                last_step_label = tlabel.clone();
                                on_step(tlabel);
                            }
                        } else if !has_delta && !stype.is_empty() {
                            let sidx = su.get("step_index").and_then(|v| v.as_i64()).unwrap_or(0);
                            let lbl = format!("agy ({}) · adım #{}: {}", wp.model, sidx, stype);
                            if last_step_label != lbl {
                                last_step_label = lbl.clone();
                                on_step(lbl);
                            }
                        }
                        if let Some(u) = su.get("usage") {
                            let tot = u
                                .get("total_tokens")
                                .and_then(|v| v.as_i64())
                                .unwrap_or_else(|| {
                                    u.get("input_tokens").and_then(|v| v.as_i64()).unwrap_or(0)
                                        + u.get("output_tokens").and_then(|v| v.as_i64()).unwrap_or(0)
                                });
                            if tot > 0 && tot != tokens {
                                tokens = tot;
                                on_step(format!("\x1eTOK:{}", tot));
                            }
                        }
                    }
                }
                "result" => {
                    got_result = true;
                    if let Some(res) = ev.get("result") {
                        if let Some(cid) = res.get("conversation_id").and_then(|v| v.as_str()) {
                            new_conv = Some(cid.to_string());
                        }
                        if let Some(rtxt) = res.get("response").and_then(|v| v.as_str()) {
                            final_resp = Some(rtxt.to_string());
                        }
                        if let Some(err) = res.get("error").and_then(|v| v.as_str()) {
                            if !err.trim().is_empty() {
                                agy_err = Some(err.trim().to_string());
                            }
                        } else if res
                            .get("status")
                            .and_then(|v| v.as_str())
                            .map(|s| s != "SUCCESS")
                            .unwrap_or(false)
                        {
                            let st = res.get("status").and_then(|v| v.as_str()).unwrap_or("ERROR");
                            if agy_err.is_none() {
                                agy_err = Some(format!("agy durum: {}", st));
                            }
                        }
                        if let Some(tot) = res
                            .get("usage")
                            .and_then(|u| u.get("total_tokens"))
                            .and_then(|v| v.as_i64())
                        {
                            tokens = tot;
                        }
                    }
                    break;
                }
                _ => {}
            }
        }
        done_flag.store(true, Ordering::Relaxed);
    });

    if let Ok(mut guard) = wp.auth_cb.lock() {
        *guard = None;
    }

    let keep_alive = got_result && agy_err.is_none() && wp.is_alive();
    wp.conv_id = new_conv.clone();
    wp.last_used = Instant::now();

    let mut text = final_resp
        .unwrap_or_else(|| chunks.join(""))
        .trim()
        .to_string();
    if text.is_empty() && agy_err.is_some() {
        return (Err(agy_err.unwrap()), keep_alive, false);
    }
    if text.is_empty() && !tool_logs.is_empty() {
        let start = tool_logs.len().saturating_sub(8);
        let items: Vec<String> = tool_logs[start..]
            .iter()
            .map(|x| format!("• {}", x))
            .collect();
        let has_err = tool_logs.iter().any(|x| x.starts_with("⚠"));
        let header = if has_err {
            "⚠ İşlem tamamlanamadı / izin reddedildi:"
        } else {
            "✓ Tamamlanan işlemler:"
        };
        text = format!("{}\n{}", header, items.join("\n"));
    }
    if text.is_empty() {
        let code = wp.child.try_wait().ok().flatten().and_then(|s| s.code()).unwrap_or(-1);
        let err_str = wp
            .stderr_lines
            .lock()
            .map(|v| v.join("\n"))
            .unwrap_or_default();
        let msg = err_str.trim();
        if !got_result || code != 0 || !msg.is_empty() {
            return (
                Err(if msg.is_empty() {
                    format!("agy çıkış kodu: {}", code)
                } else {
                    msg.to_string()
                }),
                false,
                !got_result && chunks.is_empty(),
            );
        }
    }
    (Ok((text, tokens, true, new_conv)), keep_alive, false)
}

fn acp_send_rpc(wp: &mut WarmAcpProc, method: &str, params: Value) -> Result<u64, String> {
    let id = wp.next_rpc_id;
    wp.next_rpc_id += 1;
    let payload = json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": method,
        "params": params,
    });
    writeln!(wp.stdin, "{}", payload)
        .and_then(|_| wp.stdin.flush())
        .map_err(|e| format!("agy acp stdin hatası: {}", e))?;
    Ok(id)
}

fn acp_wait_response(wp: &mut WarmAcpProc, target_id: u64) -> Result<Value, String> {
    let mut line = String::new();
    loop {
        line.clear();
        match wp.stdout.read_line(&mut line) {
            Ok(0) => return Err("agy acp beklenmeden kapandı".to_string()),
            Err(e) => return Err(format!("agy acp okuma hatası: {}", e)),
            Ok(_) => {}
        }
        let trimmed = line.trim();
        if trimmed.is_empty() || !trimmed.starts_with('{') {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        if v.get("id").and_then(|x| x.as_u64()) == Some(target_id) {
            if let Some(err) = v.get("error") {
                let msg = err
                    .get("message")
                    .and_then(|s| s.as_str())
                    .unwrap_or("agy acp hata döndürdü");
                return Err(msg.to_string());
            }
            return Ok(v.get("result").cloned().unwrap_or_else(|| json!({})));
        }
    }
}

fn spawn_acp_proc(
    session: &str,
    model: &str,
    mode: &str,
    restricted: bool,
    conv_id: Option<&str>,
) -> Result<WarmAcpProc, String> {
    let mut cmd = agy_command();
    cmd.args(["acp", "--stdio", "--dangerously-skip-permissions"]);
    let work_dir = resolve_session_work_dir(session, restricted);
    if restricted {
        // Hard security boundary is enforced by PreToolUse hook (agydesk-guard.exe, matcher="*").
        if crate::vault_guard::ensure_vault_guard_installed().is_err() {
            return Err("vault guard kurulu değil".to_string());
        }
        let study = is_study_session(session);
        cmd.env("AGYDESK_SCOPE", if study { "study" } else { "restricted" });
        cmd.env("AGYDESK_SESSION", session);
        cmd.env("AGYDESK_API_URL", "http://127.0.0.1:8780");
        cmd.env(
            "AGYDESK_GUARD_TOKEN",
            &crate::config::AUTH_TOKENS.guard_req_token,
        );
        if let Some(ref drive) = *DRIVE_DIR {
            if drive.exists() {
                cmd.arg("--add-dir").arg(drive);
            }
        }
        if study {
            for (_, _, pdir) in PERSONAL_DIRS.iter() {
                if pdir.exists() {
                    cmd.arg("--add-dir").arg(pdir);
                }
            }
        }
    } else {
        if crate::vault_guard::ensure_cli_guard_installed().is_err() {
            return Err("guard kurulu değil".to_string());
        }
        let cli_scope = crate::vault_guard::mode_to_cli_scope(mode);
        cmd.env("AGYDESK_SCOPE", cli_scope);
        cmd.env("AGYDESK_SESSION", session);
        cmd.env("AGYDESK_API_URL", "http://127.0.0.1:8780");
        cmd.env(
            "AGYDESK_GUARD_TOKEN",
            &crate::config::AUTH_TOKENS.guard_req_token,
        );
        if !is_same_or_inside(&CLI_WORKSPACE, &work_dir) && CLI_WORKSPACE.exists() {
            cmd.arg("--add-dir").arg(&*CLI_WORKSPACE);
        }
        if !is_same_or_inside(&VAULT_DIR, &work_dir)
            && !is_same_or_inside(&VAULT_DIR, &CLI_WORKSPACE)
            && VAULT_DIR.exists()
        {
            cmd.arg("--add-dir").arg(&*VAULT_DIR);
        }
        if let Some(ref drive) = *DRIVE_DIR {
            if drive.exists() && !is_same_or_inside(drive, &work_dir) {
                cmd.arg("--add-dir").arg(drive);
            }
        }
    }
    cmd.current_dir(&work_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let pid = child.id();
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "agy acp stdin alınamadı".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "agy acp stdout alınamadı".to_string())?;
    let stderr_pipe = child.stderr.take();

    if let Ok(mut m) = PROCS.lock() {
        m.insert(session.to_string(), pid);
    }

    let stderr_lines: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let auth_cb: Arc<Mutex<Option<StepCallback>>> = Arc::new(Mutex::new(None));
    if let Some(se) = stderr_pipe {
        let se_lines = Arc::clone(&stderr_lines);
        let se_cb = Arc::clone(&auth_cb);
        std::thread::spawn(move || {
            let reader = BufReader::new(se);
            for line in reader.lines().flatten() {
                let t = line.trim().to_string();
                if t.is_empty() {
                    continue;
                }
                if let Some(hint) = detect_auth_hint(&t) {
                    if let Ok(guard) = se_cb.lock() {
                        if let Some(ref cb) = *guard {
                            cb(hint);
                        }
                    }
                }
                if let Ok(mut buf) = se_lines.lock() {
                    if buf.len() >= 60 {
                        buf.remove(0);
                    }
                    buf.push(t);
                }
            }
        });
    }

    let mut wp = WarmAcpProc {
        child,
        pid,
        stdin,
        stdout: BufReader::new(stdout),
        session_id: String::new(),
        current_model: String::new(),
        restricted,
        cwd: work_dir.clone(),
        cumulative_tokens: 0,
        next_rpc_id: 1,
        last_used: Instant::now(),
        stderr_lines,
        auth_cb,
    };

    let init_id = acp_send_rpc(
        &mut wp,
        "initialize",
        json!({ "protocolVersion": 1, "clientCapabilities": {} }),
    )?;
    if let Err(e) = acp_wait_response(&mut wp, init_id) {
        wp.kill_now();
        return Err(e);
    }

    let cwd_str = work_dir.to_string_lossy().to_string();
    let mut sess_res: Option<Value> = None;
    if let Some(cid) = conv_id.filter(|s| !s.trim().is_empty()) {
        if let Ok(rid) = acp_send_rpc(
            &mut wp,
            "session/resume",
            json!({ "sessionId": cid, "cwd": cwd_str, "mcpServers": [] }),
        ) {
            if let Ok(res) = acp_wait_response(&mut wp, rid) {
                wp.session_id = res
                    .get("sessionId")
                    .and_then(|s| s.as_str())
                    .unwrap_or(cid)
                    .to_string();
                sess_res = Some(res);
            }
        }
    }
    if sess_res.is_none() {
        let nid = acp_send_rpc(
            &mut wp,
            "session/new",
            json!({ "cwd": cwd_str, "mcpServers": [] }),
        )?;
        match acp_wait_response(&mut wp, nid) {
            Ok(res) => {
                wp.session_id = res
                    .get("sessionId")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_string();
                sess_res = Some(res);
            }
            Err(e) => {
                wp.kill_now();
                return Err(e);
            }
        }
    }

    // Persist session_id immediately so stopping a turn mid-flight never loses conversation context.
    if !wp.session_id.is_empty() {
        crate::store::set_conv_id(session, Some(&wp.session_id));
    }

    if let Some(ref res) = sess_res {
        if let Some(arr) = res
            .get("models")
            .and_then(|m| m.get("availableModels"))
            .and_then(|a| a.as_array())
        {
            crate::config::update_model_catalog_from_acp(arr);
        }
        if let Some(cur) = res
            .get("models")
            .and_then(|m| m.get("currentModelId"))
            .and_then(|s| s.as_str())
        {
            wp.current_model = cur.to_string();
        }
    }

    if wp.session_id.is_empty() {
        wp.kill_now();
        return Err("agy acp sessionId alınamadı".to_string());
    }

    if wp.current_model != model {
        let sid = wp.session_id.clone();
        let mid = acp_send_rpc(
            &mut wp,
            "session/set_model",
            json!({ "sessionId": sid, "modelId": model }),
        )?;
        if acp_wait_response(&mut wp, mid).is_ok() {
            wp.current_model = model.to_string();
        }
    }

    Ok(wp)
}

fn run_turn_on_acp<F, FD>(
    session: &str,
    wp: &mut WarmAcpProc,
    model: &str,
    prompt: &str,
    on_step: &F,
    on_delta: &FD,
) -> (Result<(String, i64, bool, Option<String>), String>, bool, bool)
where
    F: Fn(String) + Send + Sync + Clone + 'static,
    FD: Fn(String) + Send + Sync,
{
    if let Ok(mut buf) = wp.stderr_lines.lock() {
        buf.clear();
    }
    let step_arc: StepCallback = Arc::new(on_step.clone());
    if let Ok(mut guard) = wp.auth_cb.lock() {
        *guard = Some(Arc::clone(&step_arc));
    }

    if wp.current_model != model {
        let sid = wp.session_id.clone();
        match acp_send_rpc(
            wp,
            "session/set_model",
            json!({ "sessionId": sid, "modelId": model }),
        )
        .and_then(|id| acp_wait_response(wp, id))
        {
            Ok(_) => {
                wp.current_model = model.to_string();
            }
            Err(e) => {
                if let Ok(mut guard) = wp.auth_cb.lock() {
                    *guard = None;
                }
                return (Err(format!("model geçiş hatası: {}", e)), false, true);
            }
        }
    }

    let sid = wp.session_id.clone();
    let req_id = match acp_send_rpc(
        wp,
        "session/prompt",
        json!({
            "sessionId": sid,
            "prompt": [{ "type": "text", "text": prompt }],
        }),
    ) {
        Ok(id) => id,
        Err(e) => {
            if let Ok(mut guard) = wp.auth_cb.lock() {
                *guard = None;
            }
            return (Err(e), false, true);
        }
    };

    let mut chunks: Vec<String> = Vec::new();
    let mut last_step_label = String::new();
    let mut turn_tokens: i64 = 0;
    let mut rpc_err: Option<String> = None;
    let mut got_response = false;

    let mut line = String::new();
    loop {
        line.clear();
        match wp.stdout.read_line(&mut line) {
            Ok(0) => break,
            Err(_) => break,
            Ok(_) => {}
        }
        let trimmed = line.trim();
        if trimmed.is_empty() || !trimmed.starts_with('{') {
            continue;
        }
        let Ok(ev) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };

        if ev.get("id").and_then(|x| x.as_u64()) == Some(req_id) {
            got_response = true;
            if let Some(err) = ev.get("error") {
                let msg = err
                    .get("message")
                    .and_then(|s| s.as_str())
                    .unwrap_or("agy acp prompt hatası");
                rpc_err = Some(msg.to_string());
            } else if let Some(res) = ev.get("result") {
                if let Some(u) = res.get("usage") {
                    let inp = u.get("inputTokens").and_then(|x| x.as_i64()).unwrap_or(0);
                    let out = u.get("outputTokens").and_then(|x| x.as_i64()).unwrap_or(0);
                    let tot = u.get("totalTokens").and_then(|x| x.as_i64()).unwrap_or(0);
                    let t = if inp + out > 0 { inp + out } else { tot };
                    if t > 0 {
                        turn_tokens = t;
                    }
                }
            }
            break;
        }

        if ev.get("method").and_then(|m| m.as_str()) == Some("session/update") {
            if let Some(upd) = ev.get("params").and_then(|p| p.get("update")) {
                let kind = upd
                    .get("sessionUpdate")
                    .and_then(|s| s.as_str())
                    .unwrap_or("");
                match kind {
                    "agent_message_chunk" => {
                        if let Some(txt) = upd
                            .get("content")
                            .and_then(|c| c.get("text"))
                            .and_then(|s| s.as_str())
                        {
                            if !txt.is_empty() {
                                chunks.push(txt.to_string());
                                on_delta(txt.to_string());
                            }
                        }
                    }
                    "tool_call" | "tool_call_update" => {
                        let tname = upd.get("name").and_then(|s| s.as_str()).unwrap_or("");
                        let raw_in = upd.get("args").or_else(|| upd.get("rawInput"));
                        if tname == "ask_question" {
                            store_last_ask_questions(session, raw_in);
                        }
                        let title = upd
                            .get("title")
                            .or_else(|| upd.get("name"))
                            .and_then(|s| s.as_str())
                            .unwrap_or("")
                            .trim();
                        let path_hint = raw_in
                            .and_then(|v| {
                                v.get("Path")
                                    .or_else(|| v.get("path"))
                                    .or_else(|| v.get("TargetFile"))
                                    .or_else(|| v.get("target_file"))
                                    .and_then(|p| p.as_str())
                            })
                            .map(|s| s.trim())
                            .filter(|s| !s.is_empty());
                        if !title.is_empty() {
                            let label = match path_hint {
                                Some(ph) if !title.contains(ph) => format!("🔧 {} · {}", title, ph),
                                _ => format!("🔧 {}", title),
                            };
                            if label != last_step_label {
                                last_step_label = label.clone();
                                on_step(label);
                            }
                        }
                    }
                    "usage_update" => {
                        if let Some(used) = upd.get("used").and_then(|x| x.as_i64()) {
                            if used > 0 && used != turn_tokens {
                                turn_tokens = used;
                                let live_tot = wp.cumulative_tokens.saturating_add(used);
                                on_step(format!("\x1eTOK:{}", live_tot));
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    if let Ok(mut guard) = wp.auth_cb.lock() {
        *guard = None;
    }
    wp.last_used = Instant::now();

    if let Some(err) = rpc_err {
        return (Err(err), got_response && wp.is_alive(), false);
    }
    if !got_response {
        let err_str = wp
            .stderr_lines
            .lock()
            .map(|b| b.join("\n"))
            .unwrap_or_default();
        let msg = err_str.trim();
        return (
            Err(if msg.is_empty() {
                "agy acp oturumu beklenmeden kesildi".to_string()
            } else {
                msg.to_string()
            }),
            false,
            chunks.is_empty(),
        );
    }

    if turn_tokens > 0 {
        wp.cumulative_tokens = wp.cumulative_tokens.saturating_add(turn_tokens);
    }
    let text = chunks.join("");
    let cid = wp.session_id.clone();
    let keep_alive = wp.is_alive();
    (
        Ok((text, wp.cumulative_tokens, true, Some(cid))),
        keep_alive,
        false,
    )
}

fn run_agy_acp_sync<F, FD>(
    session: &str,
    model: &str,
    mode: &str,
    restricted: bool,
    prompt: &str,
    conv_id: Option<&str>,
    on_step: &F,
    on_delta: &FD,
) -> Result<(String, i64, bool, Option<String>), String>
where
    F: Fn(String) + Send + Sync + Clone + 'static,
    FD: Fn(String) + Send + Sync,
{
    let target_cwd = resolve_session_work_dir(session, restricted);
    let mut reused = false;
    let mut wp = if let Some(mut existing) = WARM_ACP_PROCS
        .lock()
        .ok()
        .and_then(|mut m| m.remove(session))
    {
        let conv_match = conv_id
            .filter(|s| !s.is_empty())
            .map(|cid| existing.session_id == cid)
            .unwrap_or(false);
        if conv_match
            && existing.restricted == restricted
            && existing.cwd == target_cwd
            && existing.is_alive()
        {
            reused = true;
            existing
        } else {
            existing.kill_now();
            spawn_acp_proc(session, model, mode, restricted, conv_id)?
        }
    } else {
        spawn_acp_proc(session, model, mode, restricted, conv_id)?
    };

    clear_last_ask_questions(session);
    let (mut res, mut keep_alive, retryable) =
        run_turn_on_acp(session, &mut wp, model, prompt, on_step, on_delta);

    if reused && retryable && res.is_err() {
        clear_last_ask_questions(session);
        wp.kill_now();
        wp = spawn_acp_proc(session, model, mode, restricted, conv_id)?;
        let (r2, ka2, _) = run_turn_on_acp(session, &mut wp, model, prompt, on_step, on_delta);
        res = r2;
        keep_alive = ka2;
    }

    if keep_alive {
        if let Ok(mut m) = WARM_ACP_PROCS.lock() {
            m.insert(session.to_string(), wp);
        } else {
            wp.kill_now();
        }
        evict_lru_warm_procs(session);
    } else {
        if let Ok(mut pm) = PROCS.lock() {
            if pm.get(session).copied() == Some(wp.pid) {
                pm.remove(session);
            }
        }
        wp.kill_now();
    }

    res
}

fn run_agy_sync<F, FD>(
    session: &str,
    model: &str,
    effort: &str,
    prompt: &str,
    mode: &str,
    conv_id: Option<&str>,
    on_step: &F,
    on_delta: &FD,
) -> Result<(String, i64, bool, Option<String>), String>
where
    F: Fn(String) + Send + Sync + Clone + 'static,
    FD: Fn(String) + Send + Sync,
{
    let restricted = is_restricted_session(session);
    let acp_guard_ok = if restricted {
        crate::vault_guard::ensure_vault_guard_installed().is_ok()
    } else {
        crate::vault_guard::ensure_cli_guard_installed().is_ok()
    };
    if acp_guard_ok {
        return run_agy_acp_sync(
            session, model, mode, restricted, prompt, conv_id, on_step, on_delta,
        );
    }
    let target_cwd = resolve_session_work_dir(session, restricted);
    let mut reused = false;

    let mut wp = if let Some(mut existing) = WARM_PROCS.lock().ok().and_then(|mut m| m.remove(session)) {
        let mode_ok = existing.guard_backed || existing.mode == mode;
        let config_match = existing.model == model
            && existing.effort == effort
            && mode_ok
            && existing.restricted == restricted
            && existing.cwd == target_cwd
            && conv_id.is_some()
            && existing.conv_id.as_deref() == conv_id;
        if config_match && existing.is_alive() {
            reused = true;
            existing.mode = mode.to_string();
            existing
        } else {
            existing.kill_now();
            spawn_warm_proc(session, model, effort, mode, restricted, conv_id)?
        }
    } else {
        spawn_warm_proc(session, model, effort, mode, restricted, conv_id)?
    };

    clear_last_ask_questions(session);
    let (mut res, mut keep_alive, retryable) =
        run_turn_on_warm(session, &mut wp, prompt, on_step, on_delta);

    // If a reused warm process died before producing output, transparently respawn once.
    if reused && retryable && res.is_err() {
        clear_last_ask_questions(session);
        wp.kill_now();
        wp = spawn_warm_proc(session, model, effort, mode, restricted, conv_id)?;
        let (r2, ka2, _) = run_turn_on_warm(session, &mut wp, prompt, on_step, on_delta);
        res = r2;
        keep_alive = ka2;
    }

    if keep_alive {
        if let Ok(mut m) = WARM_PROCS.lock() {
            m.insert(session.to_string(), wp);
        } else {
            wp.kill_now();
        }
        evict_lru_warm_procs(session);
    } else {
        if let Ok(mut pm) = PROCS.lock() {
            if pm.get(session).copied() == Some(wp.pid) {
                pm.remove(session);
            }
        }
        wp.kill_now();
    }

    res
}

enum ClaudeStreamEvent {
    SessionId(String),
    Delta(String),
    Step(String),
    Result {
        text: String,
        tokens: i64,
        session_id: Option<String>,
        is_error: bool,
    },
}

fn parse_claude_stream_line(line: &str) -> Option<ClaudeStreamEvent> {
    let trimmed = line.trim();
    if trimmed.is_empty() || !trimmed.starts_with('{') {
        return None;
    }
    let v: Value = serde_json::from_str(trimmed).ok()?;
    let typ = v.get("type").and_then(|t| t.as_str()).unwrap_or("");
    match typ {
        "system" => {
            let sid = v.get("session_id").and_then(|s| s.as_str())?;
            Some(ClaudeStreamEvent::SessionId(sid.to_string()))
        }
        "stream_event" => {
            let ev = v.get("event")?;
            if ev.get("type").and_then(|t| t.as_str()) == Some("content_block_delta") {
                let delta = ev.get("delta")?;
                if delta.get("type").and_then(|t| t.as_str()) == Some("text_delta") {
                    if let Some(txt) = delta.get("text").and_then(|t| t.as_str()) {
                        if !txt.is_empty() {
                            return Some(ClaudeStreamEvent::Delta(txt.to_string()));
                        }
                    }
                }
            }
            None
        }
        "assistant" => {
            let content = v.get("message")?.get("content")?.as_array()?;
            for item in content {
                if item.get("type").and_then(|t| t.as_str()) == Some("tool_use") {
                    let name = item.get("name").and_then(|n| n.as_str()).unwrap_or("tool");
                    return Some(ClaudeStreamEvent::Step(format!("🔧 {} çalışıyor…", name)));
                }
            }
            None
        }
        "result" => {
            let text = v
                .get("result")
                .and_then(|r| r.as_str())
                .unwrap_or("")
                .to_string();
            let is_error = v.get("is_error").and_then(|b| b.as_bool()).unwrap_or(false);
            let session_id = v
                .get("session_id")
                .and_then(|s| s.as_str())
                .map(|s| s.to_string());
            let usage = v.get("usage");
            let in_tok = usage
                .and_then(|u| u.get("input_tokens"))
                .and_then(|n| n.as_i64())
                .unwrap_or(0);
            let out_tok = usage
                .and_then(|u| u.get("output_tokens"))
                .and_then(|n| n.as_i64())
                .unwrap_or(0);
            Some(ClaudeStreamEvent::Result {
                text,
                tokens: in_tok + out_tok,
                session_id,
                is_error,
            })
        }
        _ => None,
    }
}

fn run_claude_sync<F, FD>(
    session: &str,
    provider: &str,
    prompt: &str,
    image_paths: &[PathBuf],
    mode: &str,
    conv_id: Option<&str>,
    on_step: &F,
    on_delta: &FD,
) -> Result<(String, i64, bool, Option<String>), String>
where
    F: Fn(String) + Send + Sync + Clone + 'static,
    FD: Fn(String) + Send + Sync,
{
    let restricted = is_restricted_session(session);
    let cwd = resolve_session_work_dir(session, restricted);
    let claude_model = claude_model_for(provider);

    let mut full_prompt = String::new();
    if !image_paths.is_empty() {
        full_prompt.push_str("Ekli görsel dosyalarını Read aracıyla incele:\n");
        for p in image_paths {
            full_prompt.push_str(&format!("- {}\n", p.to_string_lossy()));
        }
        full_prompt.push('\n');
    }
    full_prompt.push_str(prompt);

    let mut cmd = Command::new(&*CLAUDE_BIN);
    cmd.current_dir(&cwd)
        .args([
            "-p",
            &full_prompt,
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--model",
            claude_model,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW);

    if let Some(cid) = conv_id {
        if let Some(uuid) = cid.strip_prefix("claude:") {
            if !uuid.trim().is_empty() {
                cmd.args(["--resume", uuid.trim()]);
            }
        }
    }

    if restricted {
        cmd.args([
            "--permission-mode",
            if mode == "ask" { "plan" } else { "acceptEdits" },
            "--allowedTools",
            "Read,Glob,Grep,Edit,Write",
            "--disallowedTools",
            "Bash,WebFetch,WebSearch",
            "--add-dir",
            &VAULT_DIR.to_string_lossy(),
        ]);
        if let Some(drv) = DRIVE_DIR.as_ref() {
            cmd.args(["--add-dir", &drv.to_string_lossy()]);
        }
    } else if mode == "ask" {
        cmd.args(["--permission-mode", "plan"]);
    } else {
        cmd.args(["--permission-mode", "bypassPermissions"]);
    }

    on_step(format!("🤖 Claude Code ({}) başlatılıyor…", claude_model));

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Claude Code CLI başlatılamadı: {}", e))?;
    let pid = child.id();
    if let Ok(mut pm) = PROCS.lock() {
        pm.insert(session.to_string(), pid);
    }

    let stderr_lines = Arc::new(Mutex::new(Vec::<String>::new()));
    if let Some(err_pipe) = child.stderr.take() {
        let err_buf = Arc::clone(&stderr_lines);
        std::thread::spawn(move || {
            let reader = BufReader::new(err_pipe);
            for line in reader.lines().map_while(Result::ok) {
                if let Ok(mut v) = err_buf.lock() {
                    if v.len() < 40 {
                        v.push(line);
                    }
                }
            }
        });
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Claude stdout alınamadı".to_string())?;
    let reader = BufReader::new(stdout);

    let mut streamed = String::new();
    let mut final_result: Option<(String, i64, bool)> = None;
    let mut captured_sid: Option<String> = None;

    for line in reader.lines().map_while(Result::ok) {
        if let Some(ev) = parse_claude_stream_line(&line) {
            match ev {
                ClaudeStreamEvent::SessionId(sid) => {
                    captured_sid = Some(sid);
                }
                ClaudeStreamEvent::Delta(d) => {
                    streamed.push_str(&d);
                    on_delta(d);
                }
                ClaudeStreamEvent::Step(s) => {
                    on_step(s);
                }
                ClaudeStreamEvent::Result {
                    text,
                    tokens,
                    session_id,
                    is_error,
                } => {
                    if session_id.is_some() {
                        captured_sid = session_id;
                    }
                    final_result = Some((text, tokens, is_error));
                }
            }
        }
    }

    let status = child.wait().map_err(|e| e.to_string())?;
    if let Ok(mut pm) = PROCS.lock() {
        if pm.get(session).copied() == Some(pid) {
            pm.remove(session);
        }
    }

    if let Some((res_text, tokens, is_error)) = final_result {
        if is_error {
            return Err(if res_text.trim().is_empty() {
                "Claude Code CLI hata döndürdü".to_string()
            } else {
                res_text
            });
        }
        let out_text = if !streamed.is_empty() {
            streamed
        } else {
            res_text
        };
        let next_conv = captured_sid.map(|s| format!("claude:{}", s));
        return Ok((out_text, tokens, true, next_conv));
    }

    if !streamed.is_empty() {
        let next_conv = captured_sid.map(|s| format!("claude:{}", s));
        return Ok((streamed, 0, true, next_conv));
    }

    let err_tail = stderr_lines
        .lock()
        .map(|v| v.join("\n"))
        .unwrap_or_default();
    if !status.success() {
        return Err(if err_tail.trim().is_empty() {
            format!("Claude Code CLI çıkış kodu: {:?}", status.code())
        } else {
            err_tail
        });
    }
    Err("Claude Code CLI boş yanıt döndürdü".to_string())
}

pub async fn complete<FS, FD, FF>(
    mut provider: String,
    prompt: String,
    image_paths: Vec<PathBuf>,
    session: String,
    mode: String,
    effort: String,
    conv_id: Option<String>,
    cli_engine: String,
    on_step: FS,
    on_delta: FD,
    mut on_failover: FF,
) -> Result<(String, i64, bool, Option<String>), String>
where
    FS: Fn(String) + Send + Sync + Clone + 'static,
    FD: Fn(String) + Send + Sync + Clone + 'static,
    FF: FnMut(String, String) + Send,
{
    if provider == "local" {
        if ollama_alive().await {
            return Ok(local_complete(&prompt, &image_paths).await);
        }
        if agy_available() {
            provider = "gemini-hydrogen".to_string();
            on_failover(
                provider.clone(),
                "Yerel Ollama kapalı → Gemini 4 Hydrogen (agy CLI)".to_string(),
            );
        } else {
            return Ok(local_complete(&prompt, &image_paths).await);
        }
    }

    let use_claude = match cli_engine.trim().to_ascii_lowercase().as_str() {
        "claude" => true,
        "agy" => false,
        _ => !agy_installed_exact() && claude_available(),
    };

    if use_claude {
        if !claude_available() {
            return Ok(mock_reply(&provider, &prompt, "claude CLI bulunamadı").await);
        }
        let sess_c = session.clone();
        let prov_c = provider.clone();
        let prompt_c = prompt.clone();
        let imgs_c = image_paths.clone();
        let mode_c = mode.clone();
        let conv_c = conv_id.clone();
        let step_cb = on_step.clone();
        let delta_cb = on_delta.clone();
        return tokio::task::spawn_blocking(move || {
            run_claude_sync(
                &sess_c,
                &prov_c,
                &prompt_c,
                &imgs_c,
                &mode_c,
                conv_c.as_deref(),
                &step_cb,
                &delta_cb,
            )
        })
        .await
        .map_err(|e| e.to_string())?;
    }

    if !agy_available() {
        return Ok(mock_reply(&provider, &prompt, "agy CLI bulunamadı").await);
    }

    let mut chain = vec![provider.clone()];
    for &p in CLOUD_CHAIN {
        if p != provider && !crate::router::is_scarce_provider(p) {
            chain.push(p.to_string());
        }
    }

    let mut cur_conv = conv_id;
    let mut last_err: Option<String> = None;

    for (idx, prov) in chain.iter().enumerate() {
        let eff = effective_effort(prov, &effort);
        let model = resolve_live_model(prov, eff);
        let sess_c = session.clone();
        let prompt_c = prompt.clone();
        let mode_c = mode.clone();
        let conv_c = cur_conv.clone();
        let step_cb = on_step.clone();
        let delta_cb = on_delta.clone();

        let res = tokio::task::spawn_blocking(move || {
            run_agy_sync(
                &sess_c,
                &model,
                eff,
                &prompt_c,
                &mode_c,
                conv_c.as_deref(),
                &step_cb,
                &delta_cb,
            )
        })
        .await
        .map_err(|e| e.to_string())?;

        match res {
            Ok(out) => {
                if idx > 0 {
                    let orig_lbl = provider_spec(&provider).label;
                    let new_lbl = provider_spec(prov).label;
                    on_failover(
                        prov.clone(),
                        format!("{} kotası doldu → {}", orig_lbl, new_lbl),
                    );
                }
                return Ok(out);
            }
            Err(msg) => {
                last_err = Some(msg.clone());
                if msg.contains("RESOURCE_EXHAUSTED")
                    || msg.contains("Individual quota reached")
                    || msg.contains("\"error_code\":429")
                {
                    store::mark_exhausted(prov, parse_reset_s(&msg));
                    cur_conv = None;
                    if idx + 1 < chain.len() {
                        let cur_lbl = provider_spec(prov).label;
                        let nxt_lbl = provider_spec(&chain[idx + 1]).label;
                        on_step(format!(
                            "⚠ {} kotası doldu → {} modeline geçiliyor…",
                            cur_lbl, nxt_lbl
                        ));
                    }
                    continue;
                }
                return Err(msg);
            }
        }
    }

    if last_err.is_some() {
        return Ok(local_complete(&prompt, &image_paths).await);
    }
    Ok(mock_reply(&provider, &prompt, "beklenmeyen durum").await)
}

#[cfg(test)]
mod tests {
    use super::{detect_auth_hint, encode_base64, is_auth_error};

    #[test]
    fn base64_encodes_standard_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn auth_error_and_hint_detection() {
        assert!(is_auth_error("authentication failed or timed out"));
        assert!(is_auth_error("Error: INVALID_GRANT token expired"));
        assert!(!is_auth_error("RESOURCE_EXHAUSTED quota reached"));
        let hint = detect_auth_hint("Open your browser to sign in: https://accounts.google.com/o/oauth2/auth?foo=1");
        assert!(hint.as_deref().unwrap_or("").contains("https://accounts.google.com/o/oauth2/auth?foo=1"));
        assert!(detect_auth_hint("normal info line").is_none());
    }

    #[test]
    fn claude_stream_json_parses_events() {
        use super::{parse_claude_stream_line, ClaudeStreamEvent};

        match parse_claude_stream_line(r#"{"type":"system","subtype":"init","session_id":"abc-123"}"#) {
            Some(ClaudeStreamEvent::SessionId(s)) => assert_eq!(s, "abc-123"),
            _ => panic!("expected SessionId"),
        }
        match parse_claude_stream_line(
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Merhaba"}}}"#,
        ) {
            Some(ClaudeStreamEvent::Delta(d)) => assert_eq!(d, "Merhaba"),
            _ => panic!("expected Delta"),
        }
        match parse_claude_stream_line(
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read"}]}}"#,
        ) {
            Some(ClaudeStreamEvent::Step(s)) => assert!(s.contains("Read")),
            _ => panic!("expected Step"),
        }
        match parse_claude_stream_line(
            r#"{"type":"result","is_error":false,"result":"Tamam","session_id":"abc-123","usage":{"input_tokens":12,"output_tokens":8}}"#,
        ) {
            Some(ClaudeStreamEvent::Result {
                text,
                tokens,
                session_id,
                is_error,
            }) => {
                assert_eq!(text, "Tamam");
                assert_eq!(tokens, 20);
                assert_eq!(session_id.as_deref(), Some("abc-123"));
                assert!(!is_error);
            }
            _ => panic!("expected Result"),
        }
    }
}
