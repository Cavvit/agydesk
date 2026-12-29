use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::env;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::RwLock;

#[derive(Clone, Debug)]
pub struct ProviderSpec {
    pub id: &'static str,
    pub label: &'static str,
    pub limit: Option<u32>,
    pub window_h: u64,
    pub cloud: bool,
}

pub const PROVIDERS: &[ProviderSpec] = &[
    ProviderSpec { id: "claude-opus",     label: "Claude Opus 5.5",   limit: Some(40),  window_h: 5,  cloud: true },
    ProviderSpec { id: "claude-sonnet",   label: "Claude Sonnet 5.5", limit: Some(150), window_h: 5,  cloud: true },
    ProviderSpec { id: "claude-haiku",    label: "Claude Haiku 4.5",  limit: Some(300), window_h: 5,  cloud: true },
    ProviderSpec { id: "gemini-argon",    label: "Gemini 4 Carbon",   limit: Some(100), window_h: 5,  cloud: true },
    ProviderSpec { id: "gemini-neon",     label: "Gemini 4 Neon",     limit: Some(300), window_h: 24, cloud: true },
    ProviderSpec { id: "gemini-helium",   label: "Gemini 4 Helium",   limit: Some(400), window_h: 24, cloud: true },
    ProviderSpec { id: "gemini-hydrogen", label: "Gemini 4 Hydrogen", limit: Some(500), window_h: 24, cloud: true },
    ProviderSpec { id: "local",           label: "Yerel (Ollama)",    limit: None,      window_h: 0,  cloud: false },
];

pub fn provider_spec(id: &str) -> &'static ProviderSpec {
    let norm = if id == "gemini-carbon" { "gemini-argon" } else { id };
    PROVIDERS.iter().find(|p| p.id == norm).unwrap_or(&PROVIDERS[6])
}

pub static ROOT: Lazy<PathBuf> = Lazy::new(|| {
    if let Ok(r) = env::var("AIWS_ROOT") {
        let p = PathBuf::from(r);
        if p.exists() {
            return p;
        }
    }
    if let Ok(exe) = env::current_exe() {
        let mut cur = exe.parent().map(|p| p.to_path_buf());
        while let Some(dir) = cur {
            if dir.join("frontend").join("index.html").exists() {
                return dir;
            }
            cur = dir.parent().map(|p| p.to_path_buf());
        }
    }
    env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
});

pub static DB_PATH: Lazy<PathBuf> = Lazy::new(|| {
    if let Ok(v) = env::var("AIWS_DB") {
        if !v.trim().is_empty() {
            return PathBuf::from(v);
        }
    }
    let new_db = ROOT.join("agydesk.db");
    let old_db = ROOT.join("atolye.db");
    if !new_db.exists() && old_db.exists() {
        let _ = std::fs::rename(&old_db, &new_db);
    }
    if new_db.exists() || !old_db.exists() {
        new_db
    } else {
        old_db
    }
});

pub static WORKSPACE: Lazy<PathBuf> = Lazy::new(|| {
    env::var("AIWS_WORKSPACE")
        .map(PathBuf::from)
        .unwrap_or_else(|_| ROOT.clone())
});

/// Full-access CLI workspace for AgyAI sessions (defaults to USERPROFILE so AgyAI can access all projects & system files).
pub static CLI_WORKSPACE: Lazy<PathBuf> = Lazy::new(|| {
    if let Ok(v) = env::var("AIWS_CLI_WORKSPACE") {
        if !v.trim().is_empty() {
            return PathBuf::from(v);
        }
    }
    if let Ok(up) = env::var("USERPROFILE") {
        let p = PathBuf::from(up);
        if p.exists() {
            return p;
        }
    }
    WORKSPACE.clone()
});

pub static VAULT_DIR: Lazy<PathBuf> = Lazy::new(|| {
    if let Ok(v) = env::var("AIWS_VAULT") {
        if !v.trim().is_empty() {
            return PathBuf::from(v);
        }
    }
    if let Ok(up) = env::var("USERPROFILE") {
        let desktop = Path::new(&up).join("Desktop");
        for name in ["AgyDesk_Belgeler", "Elektrik_Makinalari_Lab_Vault"] {
            let p = desktop.join(name);
            if p.exists() {
                return p;
            }
        }
    }
    ROOT.join("notes")
});

/// Optional Google Drive root (read-only for AgyNote/AgyStudy, full for AgyAI).
pub static DRIVE_DIR: Lazy<Option<PathBuf>> = Lazy::new(|| {
    if let Ok(v) = env::var("AIWS_DRIVE_DIR") {
        if !v.trim().is_empty() {
            let p = PathBuf::from(v);
            if p.exists() {
                return Some(p);
            }
        }
    }
    for candidate in [r"G:\Drive'ım", r"G:\My Drive"] {
        let p = PathBuf::from(candidate);
        if p.exists() {
            return Some(p);
        }
    }
    None
});

/// Google Drive mirror folder where AgyNote/AgyStudy may write/sync AgyDesk notes & documents.
pub static DRIVE_VAULT_DIR: Lazy<Option<PathBuf>> = Lazy::new(|| {
    if let Ok(v) = env::var("AIWS_DRIVE_VAULT") {
        if !v.trim().is_empty() {
            return Some(PathBuf::from(v));
        }
    }
    DRIVE_DIR.as_ref().map(|d| d.join("AgyDesk_Belgeler"))
});

/// Personal user folders eligible for approval-gated read/write in AgyStudy sessions.
pub static PERSONAL_DIRS: Lazy<Vec<(&'static str, &'static str, PathBuf)>> = Lazy::new(|| {
    let mut out = Vec::new();
    if let Ok(up) = env::var("USERPROFILE") {
        let home = Path::new(&up);
        for (key, label, sub) in [
            ("downloads", "İndirilenler", "Downloads"),
            ("desktop", "Masaüstü", "Desktop"),
            ("documents", "Belgeler", "Documents"),
            ("pictures", "Resimler", "Pictures"),
        ] {
            let p = home.join(sub);
            if p.exists() {
                out.push((key, label, p));
            }
        }
    }
    out
});

/// AgyStudy (`src_ai`, `src_ai__*`) runs in study scope (Vault/Drive auto + approval-gated personal folders).
pub fn is_study_session(session: &str) -> bool {
    session == "src_ai" || session.starts_with("src_ai__")
}

/// AgyNote (`side_ai`) and AgyStudy (`src_ai`, `src_ai__*`) run in restricted vault/Drive scope.
/// AgyAI (`ai1`, `ai2`, ...) runs in full CLI scope.
pub fn is_restricted_session(session: &str) -> bool {
    session == "side_ai" || is_study_session(session)
}

pub static AGY_BIN: Lazy<String> = Lazy::new(|| {
    if let Ok(b) = env::var("AGY_BIN") {
        if !b.is_empty() {
            return b;
        }
    }
    if let Ok(up) = env::var("USERPROFILE") {
        let home = Path::new(&up);
        let candidates = [
            home.join(r"AppData\Local\Programs\Antigravity\bin\agy.cmd"),
            home.join(r"AppData\Local\agy\bin\agy.exe"),
            home.join(r"AppData\Roaming\npm\agy.cmd"),
            home.join(r"AppData\Local\Programs\agy\agy.exe"),
            home.join(r".gemini\antigravity-cli\bin\agy.exe"),
        ];
        for c in candidates {
            if c.exists() {
                return c.to_string_lossy().to_string();
            }
        }
    }
    if let Ok(path_var) = env::var("PATH") {
        for dir in env::split_paths(&path_var) {
            for name in ["agy.exe", "agy.cmd", "agy.bat"] {
                let p = dir.join(name);
                if p.exists() {
                    return p.to_string_lossy().to_string();
                }
            }
        }
    }
    "agy".to_string()
});

pub static CLAUDE_BIN: Lazy<String> = Lazy::new(|| {
    if let Ok(b) = env::var("CLAUDE_BIN") {
        if !b.trim().is_empty() {
            return b;
        }
    }
    if let Ok(up) = env::var("USERPROFILE") {
        let home = Path::new(&up);
        let candidates = [
            home.join(r".local\bin\claude.exe"),
            home.join(r"AppData\Roaming\npm\claude.cmd"),
            home.join(r"AppData\Local\Programs\claude\claude.exe"),
            home.join(r"AppData\Local\claude\claude.exe"),
        ];
        for c in candidates {
            if c.exists() {
                return c.to_string_lossy().to_string();
            }
        }
    }
    if let Ok(path_var) = env::var("PATH") {
        for dir in env::split_paths(&path_var) {
            for name in ["claude.exe", "claude.cmd", "claude.bat"] {
                let p = dir.join(name);
                if p.exists() {
                    return p.to_string_lossy().to_string();
                }
            }
        }
    }
    "claude".to_string()
});

pub static FALLBACK_THRESHOLD: Lazy<u32> = Lazy::new(|| {
    env::var("AIWS_FALLBACK_PCT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(85)
});

pub static OLLAMA_URL: Lazy<String> = Lazy::new(|| {
    env::var("OLLAMA_URL").unwrap_or_else(|_| "http://127.0.0.1:11434".to_string())
});

/// llama.cpp `llama-server` (OpenAI-compatible) – used as local backend when running.
pub static LLAMA_URL: Lazy<String> = Lazy::new(|| {
    env::var("LLAMA_URL").unwrap_or_else(|_| "http://127.0.0.1:8081".to_string())
});

pub fn normalize_effort(effort: &str) -> &'static str {
    match effort.trim().to_ascii_lowercase().as_str() {
        "medium" => "medium",
        "high" => "high",
        "xhigh" => "xhigh",
        _ => "low",
    }
}

/// Deterministic rule-based effort selector when user chooses `auto`.
/// Scales effort by both task complexity and the routed model tier:
/// - Hydrogen/quick turns stay fast (`low`), escalating to `medium`/`high` when needed.
/// - Helium/Sonnet floor at `medium`, Neon/Opus/Carbon floor at `medium`/`high`.
pub fn resolve_effort_for_provider(
    provider: &str,
    requested: &str,
    text: &str,
    skill: Option<&str>,
    has_images: bool,
    sources_count: usize,
) -> &'static str {
    let req = requested.trim().to_ascii_lowercase();
    if req != "auto" {
        return normalize_effort(&req);
    }
    let trimmed = text.trim();
    let lower = trimmed.to_lowercase();
    let char_len = trimmed.chars().count();
    let sk = skill.unwrap_or("").trim().to_ascii_lowercase();

    let high_skill = matches!(
        sk.as_str(),
        "plan"
            | "review"
            | "architect"
            | "refactor"
            | "boost"
            | "llm-council"
            | "investigate-first"
            | "surgical-patch"
            | "safe-refactor"
            | "lean-build"
    );
    let high_kw = [
        "mimari",
        "derin analiz",
        "detaylı analiz",
        "kapsamlı analiz",
        "refactor",
        "hata ayıkla",
        "debug",
        "ispat",
        "kanıtla",
        "tasarım kararı",
        "transfer fonksiyonu",
        "diferansiyel",
        "elektromanyetik",
    ]
    .iter()
    .any(|k| lower.contains(k));
    if high_skill || high_kw || matches!(provider, "claude-opus" | "gemini-argon" | "gemini-carbon") {
        return "high";
    }

    let is_browser = sk == "browser" || lower.starts_with("/browser");
    let med_kw = [
        "birleştir",
        "dosyala",
        "sırala",
        "pdf",
        "kod",
        "implement",
        "düzelt",
        "oluştur",
        "karşılaştır",
        "tablo",
        "hesapla",
        "çöz",
        "ödev",
        "sınav",
        "proje",
        "script",
        "tasarla",
        "analiz",
        "araştır",
        "incele",
        "rapor",
        "hata",
        "bug",
        "sorun",
        "senkron",
        "sync",
        "oauth",
        "kurulum",
        "derle",
        "build",
        "git",
        "sql",
        "api",
        "anlat",
        "açıkla",
        "nasıl",
        "neden",
        "plan",
        "soru",
        "örnek",
    ]
    .iter()
    .any(|k| lower.contains(k));

    let has_medium_signal = is_browser
        || has_images
        || sources_count >= 1
        || char_len >= 120
        || trimmed.contains("```")
        || med_kw;

    if provider == "gemini-neon" {
        return if has_medium_signal || char_len >= 80 {
            "high"
        } else {
            "medium"
        };
    }

    if matches!(provider, "gemini-helium" | "claude-sonnet") || has_medium_signal {
        return "medium";
    }
    "low"
}

pub fn resolve_effort(
    requested: &str,
    text: &str,
    skill: Option<&str>,
    has_images: bool,
    sources_count: usize,
) -> &'static str {
    resolve_effort_for_provider("gemini-hydrogen", requested, text, skill, has_images, sources_count)
}

/// Resolves effective effort using the live CLI model catalog when available,
/// falling back to known xhigh-capable Gemini families before the first scan finishes.
pub fn effective_effort(provider: &str, effort: &str) -> &'static str {
    let norm = normalize_effort(effort);
    let lookup_id = if provider == "gemini-argon" { "gemini-carbon" } else { provider };
    if let Ok(cat) = MODEL_CATALOG.read() {
        if let Some(fam) = cat
            .families
            .iter()
            .find(|f| f.id == lookup_id || f.base == lookup_id)
        {
            if fam.efforts.iter().any(|e| e == norm) {
                return norm;
            }
            for fb in ["high", "medium", "low", "xhigh"] {
                if fam.efforts.iter().any(|e| e == fb) {
                    return fb;
                }
            }
        }
    }
    if !matches!(provider, "gemini-hydrogen" | "gemini-helium" | "gemini-neon") && norm == "xhigh" {
        "high"
    } else {
        norm
    }
}

pub fn model_for(provider: &str, effort: &str) -> String {
    if provider == "local" {
        return env::var("AIWS_LOCAL_MODEL").unwrap_or_else(|_| "qwen2.5:14b".to_string());
    }
    let eff = effective_effort(provider, effort);
    let (env_key, base) = match provider {
        "gemini-hydrogen" => ("AGY_HYDROGEN_MODEL", "gemini-4-hydrogen"),
        "gemini-helium" => ("AGY_HELIUM_MODEL", "gemini-4-helium"),
        "gemini-neon" => ("AGY_NEON_MODEL", "gemini-4-neon"),
        "gemini-argon" | "gemini-carbon" => ("AGY_ARGON_MODEL", "gemini-4-carbon"),
        "claude-sonnet" => ("AGY_SONNET_MODEL", "claude-sonnet-5-5"),
        "claude-opus" => ("AGY_OPUS_MODEL", "claude-opus-5-5"),
        "claude-haiku" => ("AGY_HAIKU_MODEL", "claude-haiku-4-5"),
        other => {
            if other.contains('-') && !other.is_empty() {
                return format!("{}-{}", other, eff);
            }
            ("AGY_HYDROGEN_MODEL", "gemini-4-hydrogen")
        }
    };
    if let Ok(v) = env::var(env_key) {
        if !v.trim().is_empty() {
            return v;
        }
    }
    format!("{}-{}", base, eff)
}

/// Maps AgyDesk provider IDs to Claude Code CLI `--model` aliases (`opus`, `sonnet`, `haiku`).
pub fn claude_model_for(provider: &str) -> &'static str {
    match provider {
        "claude-opus" => "opus",
        "claude-sonnet" | "gemini-neon" | "gemini-argon" | "gemini-carbon" => "sonnet",
        _ => "haiku",
    }
}

#[derive(Clone, Debug)]
pub struct ModelFamily {
    pub id: String,
    pub base: String,
    pub label: String,
    pub short: String,
    pub efforts: Vec<String>,
    pub exact_ids: HashMap<String, String>,
    pub restricted_allowed: bool,
}

#[derive(Clone, Debug, Default)]
struct ModelCatalog {
    families: Vec<ModelFamily>,
    updated_ts: u64,
}

static MODEL_CATALOG: Lazy<RwLock<ModelCatalog>> = Lazy::new(|| RwLock::new(ModelCatalog::default()));
static MODEL_REFRESH_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

pub fn model_refresh_in_flight() -> bool {
    MODEL_REFRESH_IN_FLIGHT.load(Ordering::Acquire)
}

pub fn model_catalog_is_stale(max_age_secs: u64) -> bool {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(cat) = MODEL_CATALOG.read() {
        if cat.families.is_empty() || cat.updated_ts == 0 {
            return true;
        }
        return now.saturating_sub(cat.updated_ts) >= max_age_secs;
    }
    true
}

fn split_model_effort(model_id: &str) -> (String, String) {
    for suffix in ["-xhigh", "-high", "-medium", "-low", "-max", "-none"] {
        if let Some(base) = model_id.strip_suffix(suffix) {
            return (base.to_string(), suffix.trim_start_matches('-').to_string());
        }
    }
    (model_id.to_string(), "medium".to_string())
}

fn canonical_family_id(base: &str) -> String {
    let low = base.to_ascii_lowercase();
    if low.starts_with("gemini-") && low.contains("hydrogen") {
        "gemini-hydrogen".to_string()
    } else if low.starts_with("gemini-") && low.contains("helium") {
        "gemini-helium".to_string()
    } else if low.starts_with("gemini-") && low.contains("neon") {
        "gemini-neon".to_string()
    } else if low.starts_with("gemini-") && (low.contains("carbon") || low.contains("argon")) {
        "gemini-carbon".to_string()
    } else if low.starts_with("claude-sonnet") {
        "claude-sonnet".to_string()
    } else if low.starts_with("claude-opus") {
        "claude-opus".to_string()
    } else {
        low
    }
}

fn clean_family_label(display: &str, base: &str) -> String {
    let trimmed = display.trim();
    if let Some(idx) = trimmed.rfind(" (") {
        if trimmed.ends_with(')') {
            let head = trimmed[..idx].trim();
            if !head.is_empty() {
                return head.to_string();
            }
        }
    }
    if !trimmed.is_empty() {
        trimmed.to_string()
    } else {
        base.to_string()
    }
}

fn short_family_label(id: &str, label: &str) -> String {
    match id {
        "gemini-hydrogen" => "Hydrogen".to_string(),
        "gemini-helium" => "Helium".to_string(),
        "gemini-neon" => "Neon".to_string(),
        "gemini-carbon" => "Carbon".to_string(),
        "claude-sonnet" => "Sonnet".to_string(),
        "claude-opus" => "Opus".to_string(),
        _ => label
            .split_whitespace()
            .last()
            .unwrap_or(id)
            .to_string(),
    }
}

fn effort_rank(eff: &str) -> usize {
    match eff {
        "low" => 0,
        "medium" => 1,
        "high" => 2,
        "xhigh" => 3,
        "max" => 4,
        _ => 5,
    }
}

fn family_sort_rank(id: &str) -> usize {
    match id {
        "gemini-hydrogen" => 0,
        "gemini-helium" => 1,
        "gemini-neon" => 2,
        "gemini-carbon" => 3,
        s if s.starts_with("gemini-") => 4,
        "claude-sonnet" => 5,
        "claude-opus" => 6,
        s if s.starts_with("claude-") => 7,
        _ => 10,
    }
}

pub fn parse_model_entries(entries: &[(String, String)]) -> Vec<ModelFamily> {
    let mut map: HashMap<String, ModelFamily> = HashMap::new();
    for (raw_id, raw_name) in entries {
        let mid = raw_id.trim();
        if mid.is_empty() || mid.to_ascii_lowercase().contains("orchestrator") {
            continue;
        }
        let (base, eff) = split_model_effort(mid);
        if !matches!(eff.as_str(), "low" | "medium" | "high" | "xhigh") {
            continue;
        }
        let fam_id = canonical_family_id(&base);
        let label = clean_family_label(raw_name, &base);
        let short = short_family_label(&fam_id, &label);
        let restricted_allowed = fam_id.starts_with("gemini-")
            && !fam_id.contains("carbon")
            && !fam_id.contains("argon")
            && !fam_id.contains("ultra");
        let entry = map.entry(fam_id.clone()).or_insert_with(|| ModelFamily {
            id: fam_id,
            base: base.clone(),
            label,
            short,
            efforts: Vec::new(),
            exact_ids: HashMap::new(),
            restricted_allowed,
        });
        entry.exact_ids.insert(eff.clone(), mid.to_string());
        if !entry.efforts.contains(&eff) {
            entry.efforts.push(eff);
        }
    }
    let mut out: Vec<ModelFamily> = map.into_values().collect();
    for f in &mut out {
        f.efforts.sort_by_key(|e| effort_rank(e));
    }
    out.sort_by(|a, b| {
        family_sort_rank(&a.id)
            .cmp(&family_sort_rank(&b.id))
            .then_with(|| a.label.cmp(&b.label))
    });
    out
}

fn store_model_families(families: Vec<ModelFamily>) -> usize {
    let n = families.len();
    if n == 0 {
        return 0;
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut cat) = MODEL_CATALOG.write() {
        cat.families = families;
        cat.updated_ts = now;
    }
    n
}

pub fn update_model_catalog_from_acp(available_models: &[Value]) -> usize {
    let mut entries = Vec::new();
    for m in available_models {
        let id = m.get("modelId").and_then(|v| v.as_str()).unwrap_or("").trim();
        let name = m.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
        if !id.is_empty() {
            entries.push((id.to_string(), name.to_string()));
        }
    }
    store_model_families(parse_model_entries(&entries))
}

#[cfg(target_os = "windows")]
pub fn refresh_model_catalog_from_cli() -> usize {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    if MODEL_REFRESH_IN_FLIGHT
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return 0;
    }
    struct RefreshGuard;
    impl Drop for RefreshGuard {
        fn drop(&mut self) {
            MODEL_REFRESH_IN_FLIGHT.store(false, Ordering::Release);
        }
    }
    let _guard = RefreshGuard;

    let bin = AGY_BIN.as_str();
    let mut cmd = if bin.to_ascii_lowercase().ends_with(".cmd") || bin.to_ascii_lowercase().ends_with(".bat") {
        let mut c = Command::new("cmd");
        c.args(["/C", bin, "models"]);
        c
    } else {
        let mut c = Command::new(bin);
        c.arg("models");
        c
    };
    let Ok(out) = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    else {
        return 0;
    };
    if !out.status.success() {
        return 0;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut entries = Vec::new();
    for line in text.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with("Fetching") {
            continue;
        }
        if let Some((id, name)) = t.split_once('\t') {
            entries.push((id.trim().to_string(), name.trim().to_string()));
        } else if let Some(id) = t.split_whitespace().next() {
            if id.contains('-') {
                entries.push((id.to_string(), String::new()));
            }
        }
    }
    store_model_families(parse_model_entries(&entries))
}

#[cfg(not(target_os = "windows"))]
pub fn refresh_model_catalog_from_cli() -> usize {
    0
}

pub fn resolve_live_model(provider: &str, effort: &str) -> String {
    if provider == "local" {
        return model_for(provider, effort);
    }
    let lookup_id = if provider == "gemini-argon" {
        "gemini-carbon"
    } else {
        provider
    };
    let eff = normalize_effort(effort);
    if let Ok(cat) = MODEL_CATALOG.read() {
        if let Some(fam) = cat
            .families
            .iter()
            .find(|f| f.id == lookup_id || f.base == lookup_id)
        {
            if let Some(exact) = fam.exact_ids.get(eff) {
                return exact.clone();
            }
            // Clamp to nearest supported effort (e.g. xhigh -> high -> medium -> low)
            for fb in ["high", "medium", "low", "xhigh"] {
                if let Some(exact) = fam.exact_ids.get(fb) {
                    return exact.clone();
                }
            }
        }
    }
    model_for(provider, effort)
}

pub fn resolve_provider_choice(id: &str, restricted: bool) -> Option<(String, String)> {
    if id == "local" {
        return Some(("local".to_string(), "Yerel (Ollama)".to_string()));
    }
    let lookup_id = if id == "gemini-argon" { "gemini-carbon" } else { id };
    if let Ok(cat) = MODEL_CATALOG.read() {
        if let Some(fam) = cat
            .families
            .iter()
            .find(|f| f.id == lookup_id || f.base == lookup_id)
        {
            if !restricted || fam.restricted_allowed {
                return Some((fam.id.clone(), fam.label.clone()));
            }
            return None;
        }
    }
    let allowed = match id {
        "gemini-hydrogen" | "gemini-neon" | "claude-haiku" => true,
        "gemini-argon" | "gemini-carbon" | "claude-sonnet" | "claude-opus" => !restricted,
        _ => false,
    };
    if allowed {
        let spec = provider_spec(if id == "gemini-carbon" { "gemini-argon" } else { id });
        Some((id.to_string(), spec.label.to_string()))
    } else {
        None
    }
}

pub fn list_model_families_json() -> Value {
    if let Ok(cat) = MODEL_CATALOG.read() {
        if !cat.families.is_empty() {
            let items: Vec<Value> = cat
                .families
                .iter()
                .map(|f| {
                    json!({
                        "id": f.id,
                        "base": f.base,
                        "label": f.label,
                        "short": f.short,
                        "efforts": f.efforts,
                        "restricted_allowed": f.restricted_allowed,
                    })
                })
                .collect();
            return json!({
                "source": "live",
                "updated_ts": cat.updated_ts,
                "refreshing": model_refresh_in_flight(),
                "models": items,
            });
        }
    }
    json!({
        "source": "fallback",
        "updated_ts": 0,
        "refreshing": model_refresh_in_flight(),
        "models": [
            { "id": "gemini-hydrogen", "base": "gemini-4-hydrogen", "label": "Gemini 4 Hydrogen", "short": "Hydrogen", "efforts": ["low","medium","high","xhigh"], "restricted_allowed": true },
            { "id": "gemini-neon",     "base": "gemini-4-neon",     "label": "Gemini 4 Neon",     "short": "Neon",     "efforts": ["low","medium","high","xhigh"], "restricted_allowed": true },
            { "id": "gemini-carbon",   "base": "gemini-4-carbon",   "label": "Gemini 4 Carbon",   "short": "Carbon",   "efforts": ["low","medium","high"],         "restricted_allowed": false },
            { "id": "claude-sonnet",   "base": "claude-sonnet-5-5", "label": "Claude Sonnet 5.5", "short": "Sonnet",   "efforts": ["low","medium","high"],         "restricted_allowed": false },
            { "id": "claude-opus",     "base": "claude-opus-5-5",   "label": "Claude Opus 5.5",   "short": "Opus",     "efforts": ["low","medium","high"],         "restricted_allowed": false },
        ]
    })
}

#[derive(Clone, Debug)]
pub struct LocalAuthTokens {
    pub session_token: String,
    pub guard_ui_token: String,
    pub guard_req_token: String,
    pub boot_token: String,
}

#[cfg(target_os = "windows")]
fn fill_os_random(buf: &mut [u8]) -> bool {
    #[link(name = "advapi32")]
    extern "system" {
        fn SystemFunction036(RandomBuffer: *mut u8, RandomBufferLength: u32) -> u8;
    }
    unsafe { SystemFunction036(buf.as_mut_ptr(), buf.len() as u32) != 0 }
}

#[cfg(not(target_os = "windows"))]
fn fill_os_random(buf: &mut [u8]) -> bool {
    use std::io::Read;
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        f.read_exact(buf).is_ok()
    } else {
        false
    }
}

pub fn generate_random_hex_256() -> String {
    let mut bytes = [0u8; 32];
    if !fill_os_random(&mut bytes) {
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        for chunk in bytes.chunks_mut(8) {
            let mut h = RandomState::new().build_hasher();
            h.write_u32(std::process::id());
            if let Ok(d) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
                h.write_u128(d.as_nanos());
            }
            let val = h.finish().to_le_bytes();
            chunk.copy_from_slice(&val[..chunk.len()]);
        }
    }
    let mut out = String::with_capacity(64);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{:02x}", b);
    }
    out
}

pub fn ct_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() || ab.is_empty() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub static AUTH_TOKENS: Lazy<LocalAuthTokens> = Lazy::new(|| LocalAuthTokens {
    session_token: generate_random_hex_256(),
    guard_ui_token: generate_random_hex_256(),
    guard_req_token: generate_random_hex_256(),
    boot_token: generate_random_hex_256(),
});

pub fn ui_session_file_path() -> PathBuf {
    env::var_os("LOCALAPPDATA")
        .map(|d| PathBuf::from(d).join("AgyDesk").join("ui_session.json"))
        .unwrap_or_else(|| env::temp_dir().join("agydesk_ui_session.json"))
}

pub fn write_ui_session_file() {
    let p = ui_session_file_path();
    if let Some(parent) = p.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let body = serde_json::json!({
        "session_token": AUTH_TOKENS.session_token,
        "guard_ui_token": AUTH_TOKENS.guard_ui_token,
        "boot_token": AUTH_TOKENS.boot_token,
    });
    let _ = std::fs::write(&p, body.to_string());
}

pub fn read_ui_session_tokens() -> (String, String) {
    let (st, gt, _) = read_ui_session_bundle();
    (st, gt)
}

pub fn read_ui_session_bundle() -> (String, String, String) {
    let p = ui_session_file_path();
    if let Ok(raw) = std::fs::read_to_string(&p) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
            let st = val
                .get("session_token")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let gt = val
                .get("guard_ui_token")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let bt = val
                .get("boot_token")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if st.len() >= 32 && gt.len() >= 32 {
                let boot = if bt.len() >= 32 {
                    bt.to_string()
                } else {
                    AUTH_TOKENS.boot_token.clone()
                };
                return (st.to_string(), gt.to_string(), boot);
            }
        }
    }
    (
        AUTH_TOKENS.session_token.clone(),
        AUTH_TOKENS.guard_ui_token.clone(),
        AUTH_TOKENS.boot_token.clone(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_hydrogen_and_clamps_non_hydrogen_xhigh() {
        assert_eq!(model_for("gemini-hydrogen", "low"), "gemini-4-hydrogen-low");
        assert_eq!(model_for("gemini-hydrogen", "medium"), "gemini-4-hydrogen-medium");
        assert_eq!(model_for("gemini-hydrogen", "high"), "gemini-4-hydrogen-high");
        assert_eq!(model_for("gemini-hydrogen", "xhigh"), "gemini-4-hydrogen-xhigh");
        assert_eq!(model_for("gemini-hydrogen", "unknown"), "gemini-4-hydrogen-low");
        assert_eq!(model_for("gemini-neon", "medium"), "gemini-4-neon-medium");
        assert_eq!(model_for("gemini-neon", "xhigh"), "gemini-4-neon-xhigh");
        assert_eq!(model_for("gemini-argon", "xhigh"), "gemini-4-carbon-high");
        assert_eq!(model_for("gemini-carbon", "medium"), "gemini-4-carbon-medium");
        assert_eq!(model_for("claude-sonnet", "xhigh"), "claude-sonnet-5-5-high");
        assert_eq!(model_for("claude-opus", "medium"), "claude-opus-5-5-medium");
    }

    #[test]
    fn parses_live_model_catalog_and_resolves_aliases() {
        let entries = vec![
            ("gemini-4-hydrogen-low".to_string(), "Gemini 4 Hydrogen (Low)".to_string()),
            ("gemini-4-hydrogen-xhigh".to_string(), "Gemini 4 Hydrogen (XHigh)".to_string()),
            ("gemini-helium-medium".to_string(), "Gemini Helium (Medium)".to_string()),
            ("gemini-helium-xhigh".to_string(), "Gemini Helium (XHigh)".to_string()),
            ("gemini-4-carbon-medium".to_string(), "Gemini 4 Carbon (Medium)".to_string()),
            ("gemini-4-carbon-high".to_string(), "Gemini 4 Carbon (High)".to_string()),
            ("gemini-pro-orchestrator".to_string(), "Orchestrator (Carbon)".to_string()),
            ("claude-sonnet-5-5-high".to_string(), "Claude Sonnet 5.5 (High)".to_string()),
        ];
        let fams = parse_model_entries(&entries);
        assert_eq!(fams.len(), 4);
        assert_eq!(fams[0].id, "gemini-hydrogen");
        assert_eq!(fams[0].efforts, vec!["low", "xhigh"]);
        assert_eq!(fams[1].id, "gemini-helium");
        assert_eq!(fams[1].short, "Helium");
        assert!(fams[1].restricted_allowed);
        assert_eq!(fams[1].efforts, vec!["medium", "xhigh"]);
        assert_eq!(fams[2].id, "gemini-carbon");
        assert_eq!(fams[2].label, "Gemini 4 Carbon");
        assert!(!fams[2].restricted_allowed);
        assert_eq!(fams[3].id, "claude-sonnet");
        store_model_families(fams);
        assert_eq!(effective_effort("gemini-helium", "xhigh"), "xhigh");
        assert_eq!(resolve_live_model("gemini-helium", "xhigh"), "gemini-helium-xhigh");
    }

    #[test]
    fn auto_effort_scales_with_complexity() {
        assert_eq!(resolve_effort("low", "mimari analiz", Some("plan"), true, 3), "low");
        assert_eq!(resolve_effort("medium", "selam", None, false, 0), "medium");
        assert_eq!(resolve_effort("auto", "Drive'daki dosyayı da değiştirdin mi?", None, false, 0), "low");
        assert_eq!(resolve_effort("auto", "2+2 kaç eder?", None, false, 0), "low");
        assert_eq!(resolve_effort("auto", "Bu iki PDF'i birleştir ve sırala", None, false, 0), "medium");
        assert_eq!(resolve_effort("auto", "Şu görseli oku", None, true, 0), "medium");
        assert_eq!(resolve_effort("auto", "Kısa bak", None, false, 1), "medium");
        assert_eq!(resolve_effort("auto", "Mimari plan yap", Some("plan"), false, 0), "high");
        assert_eq!(resolve_effort("auto", "bu denklemi ispatla", None, false, 0), "high");
        assert_eq!(resolve_effort_for_provider("gemini-helium", "auto", "indirdim dosyayı bak", None, false, 0), "medium");
        assert_eq!(resolve_effort_for_provider("gemini-neon", "auto", "bu problemi detaylı analiz et", None, false, 0), "high");
        assert_eq!(resolve_effort_for_provider("claude-opus", "auto", "buna bak", None, false, 0), "high");
    }
}
