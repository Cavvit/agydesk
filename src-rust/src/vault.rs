use crate::config::{ROOT, VAULT_DIR};
use once_cell::sync::Lazy;
use quick_xml::events::Event;
use quick_xml::Reader;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const CREATE_NO_WINDOW: u32 = 0x08000000;
const MAX_ASSET: usize = 100 * 1024 * 1024;

const IMG_EXT: &[&str] = &[".png", ".jpg", ".jpeg", ".jfif", ".gif", ".webp", ".bmp", ".svg", ".avif"];
const DOC_EXT: &[&str] = &[".pdf", ".docx", ".doc", ".pptx", ".ppsx", ".ppt", ".xlsx", ".xlsm", ".xls", ".csv", ".txt"];
const VIDEO_EXT: &[&str] = &[".mp4", ".webm", ".mov", ".m4v", ".mkv", ".ogv", ".avi"];

fn is_img_ext(ext: &str) -> bool {
    IMG_EXT.contains(&ext)
}

fn is_doc_ext(ext: &str) -> bool {
    DOC_EXT.contains(&ext)
}

fn is_video_ext(ext: &str) -> bool {
    VIDEO_EXT.contains(&ext)
}

fn is_asset_ext(ext: &str) -> bool {
    is_img_ext(ext) || is_doc_ext(ext) || is_video_ext(ext)
}

#[derive(Clone)]
pub struct FolderMeta {
    pub label: String,
    pub icon: String,
    pub accent: String,
    pub tag: String,
    pub desc: String,
}

static CUSTOM_FOLDERS: Lazy<Mutex<HashMap<String, FolderMeta>>> = Lazy::new(|| {
    let mut m = HashMap::new();
    m.insert(
        "Difransiyel_Denklemler".to_string(),
        FolderMeta {
            label: "Diferansiyel Denklemler".to_string(),
            icon: "∫".to_string(),
            accent: "#d2a8ff".to_string(),
            tag: "Matematik · Diferansiyel & Operatör".to_string(),
            desc: "1. mertebe (ayrılabilir, tam, integral çarpanı, homojen, lineer, Bernoulli, Riccati), yüksek mertebe operatör metodu ve Cauchy-Euler diferansiyel denklemler.".to_string(),
        },
    );
    m.insert(
        "Elektrik_Makineleri_Lab".to_string(),
        FolderMeta {
            label: "Elektrik Makinaları Lab".to_string(),
            icon: "⚡".to_string(),
            accent: "#e0a458".to_string(),
            tag: "EEM Lab · Deney & Trafo".to_string(),
            desc: "DC Şönt Motor, Tek ve Üç Fazlı Transformatör deney föyleri, eşdeğer devreler ve sözlü/quiz soru bankası.".to_string(),
        },
    );
    m.insert(
        "Kontrol_Sistemlerine_Giris".to_string(),
        FolderMeta {
            label: "Kontrol Sistemlerine Giriş".to_string(),
            icon: "∿".to_string(),
            accent: "#79c0ff".to_string(),
            tag: "Kontrol · Laplace & Blok".to_string(),
            desc: "Açık/kapalı çevrim sistemler, Laplace dönüşümü, transfer fonksiyonu modelleme ve blok diyagram indirgeme.".to_string(),
        },
    );
    m.insert(
        "Yuksek_Gerilim_Teknigi".to_string(),
        FolderMeta {
            label: "Yüksek Gerilim Tekniği".to_string(),
            icon: "🌩".to_string(),
            accent: "#f0883e".to_string(),
            tag: "Yüksek Gerilim · Şalt & Deşarj".to_string(),
            desc: "Trafo merkezi ekipmanları, kesici-ayırıcı manevra sıraları, izolatörler, deşarj olayları ve elektrot sistemleri.".to_string(),
        },
    );
    m.insert(
        "Secmeli_Tasarim".to_string(),
        FolderMeta {
            label: "Seçmeli Tasarım".to_string(),
            icon: "🛰".to_string(),
            accent: "#7bc47f".to_string(),
            tag: "SAYZEK · İHA & Termal".to_string(),
            desc: "Termal kamera görüntü analizi, İHA verileriyle arazi sınıflandırma, değişim tespiti ve 5N1K proje raporları.".to_string(),
        },
    );
    m.insert(
        "Haberlesme_Lab".to_string(),
        FolderMeta {
            label: "Haberleşme Laboratuvarı".to_string(),
            icon: "📡".to_string(),
            accent: "#58a6ff".to_string(),
            tag: "Haberleşme · Modülasyon & Fiber".to_string(),
            desc: "AM/FM/PWM/FSK modülasyonu, spektrum analizi, fiber optik verici-alıcı ve anten deneyleri.".to_string(),
        },
    );
    m.insert(
        "Kontrol_Lab".to_string(),
        FolderMeta {
            label: "Kontrol Laboratuvarı".to_string(),
            icon: "🎛️".to_string(),
            accent: "#3fb950".to_string(),
            tag: "Kontrol Lab · PID & Tank".to_string(),
            desc: "İkili su tankı seviye kontrolü, ısı akış sistemleri, araç hız kontrolü ve DC motor PID regülasyonu.".to_string(),
        },
    );
    m.insert(
        "Katihal_Elektronigi".to_string(),
        FolderMeta {
            label: "Katıhal Elektroniği".to_string(),
            icon: "⚛️".to_string(),
            accent: "#bc8cff".to_string(),
            tag: "Fizik & Yarıiletken · Kuantum & Bant".to_string(),
            desc: "Kristal örgüler, Miller indisleri, Drude iletkenlik modeli, Fermi-Dirac dağılımı ve p-n eklem fiziği.".to_string(),
        },
    );
    m.insert(
        "Universite_Secmeli_Beslenme".to_string(),
        FolderMeta {
            label: "Beslenme ve Sağlıklı Yaşam".to_string(),
            icon: "🥑".to_string(),
            accent: "#f1e05a".to_string(),
            tag: "Üni Seçmeli · Beslenme & Metabolizma".to_string(),
            desc: "Makro/mikro besin ögeleri, CHO, lipidler, proteinler, vitaminler ve sporcu beslenmesi rehberleri.".to_string(),
        },
    );
    m.insert(
        "Mikrodalga".to_string(),
        FolderMeta {
            label: "Mikrodalga".to_string(),
            icon: "〰️".to_string(),
            accent: "#ff7b72".to_string(),
            tag: "Mikrodalga · İletim & Kılavuz".to_string(),
            desc: "İletim hatları, Smith abağı, çoklu yansıma ve dikdörtgen/dairesel dalga kılavuzları.".to_string(),
        },
    );
    Mutex::new(m)
});

const SPACES_FILENAME: &str = ".agydesk_spaces.json";

const DEFAULT_D7_KEYS: &[&str] = &[
    "Difransiyel_Denklemler",
    "Elektrik_Makineleri_Lab",
    "Haberlesme_Lab",
    "Katihal_Elektronigi",
    "Kontrol_Lab",
    "Kontrol_Sistemlerine_Giris",
    "Mikrodalga",
    "Secmeli_Tasarim",
    "Universite_Secmeli_Beslenme",
    "Yuksek_Gerilim_Teknigi",
];

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SpaceDef {
    pub id: String,
    pub title: String,
    #[serde(default = "def_space_icon")]
    pub icon: String,
    #[serde(default = "def_accent")]
    pub accent: String,
    #[serde(default = "def_space_tag")]
    pub tag: String,
    #[serde(default)]
    pub desc: String,
}

fn def_space_icon() -> String {
    "🗂".to_string()
}
fn def_accent() -> String {
    "#e0a458".to_string()
}
fn def_space_tag() -> String {
    "Çalışma Alanı".to_string()
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct KasaOverride {
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub accent: Option<String>,
    #[serde(default)]
    pub tag: Option<String>,
    #[serde(default)]
    pub desc: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum RootDocScopeCfg {
    Single(String),
    Multiple(Vec<String>),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResolvedRootScope {
    pub space: String,
    pub spaces: Vec<String>,
    pub global: bool,
    pub source: &'static str,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SpacesCfg {
    #[serde(default = "def_version")]
    pub version: u32,
    #[serde(default)]
    pub spaces: Vec<SpaceDef>,
    #[serde(default)]
    pub assignments: HashMap<String, String>,
    #[serde(default)]
    pub root_doc_spaces: HashMap<String, RootDocScopeCfg>,
    #[serde(default)]
    pub kasa_meta: HashMap<String, KasaOverride>,
    #[serde(default)]
    pub tree_order: HashMap<String, Vec<String>>,
}

fn def_version() -> u32 {
    1
}

fn default_spaces_list() -> Vec<SpaceDef> {
    vec![
        SpaceDef {
            id: "donem_7".to_string(),
            title: "Dönem 7".to_string(),
            icon: "🎓".to_string(),
            accent: "#e0a458".to_string(),
            tag: "EEM · 7. Dönem".to_string(),
            desc: "7. dönem zorunlu ve seçmeli dersler, laboratuvar föyleri ve vize/final notları.".to_string(),
        },
        SpaceDef {
            id: "donem_8".to_string(),
            title: "Dönem 8".to_string(),
            icon: "🚀".to_string(),
            accent: "#79c0ff".to_string(),
            tag: "EEM · 8. Dönem".to_string(),
            desc: "8. dönem ders kasaları, bitirme projesi ve bahar dönemi çalışma alanları.".to_string(),
        },
        SpaceDef {
            id: "belgeler".to_string(),
            title: "Belgeler & Arşiv".to_string(),
            icon: "🗂".to_string(),
            accent: "#7bc47f".to_string(),
            tag: "Belgeler · Genel & Proje".to_string(),
            desc: "Ders dışı belgeler, CV, sertifikalar, resmi evraklar ve kişisel projeler.".to_string(),
        },
    ]
}

fn load_spaces_cfg() -> SpacesCfg {
    let mut cfg = SpacesCfg {
        version: 1,
        spaces: default_spaces_list(),
        assignments: DEFAULT_D7_KEYS
            .iter()
            .map(|k| ((*k).to_string(), "donem_7".to_string()))
            .collect(),
        root_doc_spaces: HashMap::new(),
        kasa_meta: HashMap::new(),
        tree_order: HashMap::new(),
    };
    let p = VAULT_DIR.join(SPACES_FILENAME);
    if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(parsed) = serde_json::from_str::<SpacesCfg>(&raw) {
            let valid_spaces: Vec<SpaceDef> = parsed
                .spaces
                .into_iter()
                .filter(|s| !s.id.trim().is_empty() && !s.title.trim().is_empty())
                .collect();
            if !valid_spaces.is_empty() {
                cfg.spaces = valid_spaces;
            }
            for (k, v) in parsed.assignments {
                if !k.trim().is_empty() && !v.trim().is_empty() {
                    cfg.assignments.insert(k, v);
                }
            }
            for (k, v) in parsed.root_doc_spaces {
                let ck = k.trim().to_string();
                if ck.is_empty() {
                    continue;
                }
                match v {
                    RootDocScopeCfg::Single(s) => {
                        let cs = s.trim().to_string();
                        if !cs.is_empty() {
                            cfg.root_doc_spaces.insert(ck, RootDocScopeCfg::Single(cs));
                        }
                    }
                    RootDocScopeCfg::Multiple(list) => {
                        let clean: Vec<String> = list
                            .into_iter()
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                            .collect();
                        if clean.len() == 1 {
                            cfg.root_doc_spaces
                                .insert(ck, RootDocScopeCfg::Single(clean[0].clone()));
                        } else if !clean.is_empty() {
                            cfg.root_doc_spaces
                                .insert(ck, RootDocScopeCfg::Multiple(clean));
                        }
                    }
                }
            }
            cfg.kasa_meta = parsed.kasa_meta;
            for (k, v) in parsed.tree_order {
                let clean_v: Vec<String> = v.into_iter().filter(|s| !s.is_empty()).collect();
                if !clean_v.is_empty() {
                    cfg.tree_order.insert(k, clean_v);
                }
            }
        }
    }
    cfg
}

fn order_rank_map(order_names: Option<&Vec<String>>) -> HashMap<&str, usize> {
    match order_names {
        Some(list) if !list.is_empty() => list
            .iter()
            .enumerate()
            .map(|(i, s)| (s.as_str(), i))
            .collect(),
        _ => HashMap::new(),
    }
}

fn sort_entries_with_order(entries: &mut [PathBuf], order_names: Option<&Vec<String>>, dirs_last: bool) {
    let rank = order_rank_map(order_names);
    entries.sort_by(|a, b| {
        let an = a.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let bn = b.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let ra = rank.get(an).copied();
        let rb = rank.get(bn).copied();
        match (ra, rb) {
            (Some(ia), Some(ib)) => ia.cmp(&ib),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => {
                let da = if dirs_last { a.is_dir() } else { false };
                let db = if dirs_last { b.is_dir() } else { false };
                da.cmp(&db).then_with(|| an.to_lowercase().cmp(&bn.to_lowercase()))
            }
        }
    });
}

fn sort_named_items<T>(items: &mut Vec<(String, bool, T)>, order_names: Option<&Vec<String>>, dirs_last: bool) {
    let rank = order_rank_map(order_names);
    items.sort_by(|a, b| {
        let ra = rank.get(a.0.as_str()).copied();
        let rb = rank.get(b.0.as_str()).copied();
        match (ra, rb) {
            (Some(ia), Some(ib)) => ia.cmp(&ib),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => {
                let da = if dirs_last { a.1 } else { false };
                let db = if dirs_last { b.1 } else { false };
                da.cmp(&db).then_with(|| a.0.to_lowercase().cmp(&b.0.to_lowercase()))
            }
        }
    });
}

fn save_spaces_cfg(cfg: &SpacesCfg) -> Result<(), String> {
    fs::create_dir_all(&*VAULT_DIR).map_err(|e| e.to_string())?;
    let p = VAULT_DIR.join(SPACES_FILENAME);
    let body = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(&p, body.as_bytes()).map_err(|e| e.to_string())
}

fn resolve_kasa_space(key: &str, cfg: &SpacesCfg) -> String {
    let valid: std::collections::HashSet<&str> = cfg.spaces.iter().map(|s| s.id.as_str()).collect();
    if let Some(a) = cfg.assignments.get(key) {
        if valid.contains(a.as_str()) {
            return a.clone();
        }
    }
    if DEFAULT_D7_KEYS.contains(&key) && valid.contains("donem_7") {
        return "donem_7".to_string();
    }
    if valid.contains("belgeler") {
        return "belgeler".to_string();
    }
    cfg.spaces
        .first()
        .map(|s| s.id.clone())
        .unwrap_or_else(|| "donem_7".to_string())
}

fn strip_yaml_frontmatter(text: &str) -> (&str, Option<&str>) {
    let s = text.strip_prefix('\u{feff}').unwrap_or(text);
    let after_open = if let Some(rest) = s.strip_prefix("---\r\n") {
        rest
    } else if let Some(rest) = s.strip_prefix("---\n") {
        rest
    } else {
        return (text, None);
    };
    let mut offset = 0usize;
    let mut has_kv = false;
    let mut line_count = 0usize;
    for chunk in after_open.split_inclusive('\n') {
        line_count += 1;
        if line_count > 64 {
            return (text, None);
        }
        let trimmed = chunk.trim();
        if trimmed == "---" || trimmed == "..." {
            if !has_kv {
                return (text, None);
            }
            let fm = &after_open[..offset];
            let body = &after_open[offset + chunk.len()..];
            return (body, Some(fm));
        }
        if !trimmed.is_empty() && !trimmed.starts_with('#') && trimmed.contains(':') {
            has_kv = true;
        }
        offset += chunk.len();
    }
    (text, None)
}

fn is_global_scope_token(tok: &str) -> bool {
    matches!(
        tok.trim().to_lowercase().as_str(),
        "all" | "global" | "*" | "tum" | "tüm" | "herkes"
    )
}

fn match_space_token(tok: &str, cfg: &SpacesCfg) -> Option<String> {
    let clean = tok
        .trim()
        .trim_matches(|c| c == '"' || c == '\'')
        .trim();
    if clean.is_empty() {
        return None;
    }
    if is_global_scope_token(clean) {
        return Some("all".to_string());
    }
    let low = clean.to_lowercase();
    if let Some(sp) = cfg.spaces.iter().find(|s| s.id.to_lowercase() == low) {
        return Some(sp.id.clone());
    }
    let slug = slugify(clean).to_lowercase();
    if let Some(sp) = cfg.spaces.iter().find(|s| {
        s.id.to_lowercase() == slug || slugify(&s.title).to_lowercase() == slug
    }) {
        return Some(sp.id.clone());
    }
    None
}

fn normalize_scope_tokens(
    tokens: &[String],
    cfg: &SpacesCfg,
    source: &'static str,
) -> Option<ResolvedRootScope> {
    let mut matched: Vec<String> = Vec::new();
    for t in tokens {
        if let Some(m) = match_space_token(t, cfg) {
            if m == "all" {
                return Some(ResolvedRootScope {
                    space: "all".to_string(),
                    spaces: vec!["all".to_string()],
                    global: true,
                    source,
                });
            }
            if !matched.contains(&m) {
                matched.push(m);
            }
        }
    }
    if matched.is_empty() {
        None
    } else {
        Some(ResolvedRootScope {
            space: matched[0].clone(),
            spaces: matched,
            global: false,
            source,
        })
    }
}

fn parse_yaml_inline_values(val: &str) -> Vec<String> {
    let mut s = val.trim();
    if let Some(inner) = s.strip_prefix('[').and_then(|x| x.strip_suffix(']')) {
        s = inner;
    }
    s.split(',')
        .map(|part| {
            part.trim()
                .trim_matches(|c| c == '"' || c == '\'')
                .trim()
                .to_string()
        })
        .filter(|part| !part.is_empty())
        .collect()
}

fn extract_frontmatter_scope_tokens(md_text: &str) -> Option<Vec<String>> {
    let (_, Some(fm)) = strip_yaml_frontmatter(md_text) else {
        return None;
    };
    let mut tokens: Vec<String> = Vec::new();
    let mut collecting_list = false;
    for raw_line in fm.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if collecting_list {
            if let Some(item) = trimmed.strip_prefix('-') {
                let v = item
                    .trim()
                    .trim_matches(|c| c == '"' || c == '\'')
                    .trim();
                if !v.is_empty() {
                    tokens.push(v.to_string());
                }
                continue;
            }
            if !raw_line.starts_with(' ') && !raw_line.starts_with('\t') {
                collecting_list = false;
            }
        }
        let Some((k_raw, v_raw)) = trimmed.split_once(':') else {
            continue;
        };
        let key = k_raw.trim().to_lowercase();
        let val = v_raw.trim();
        match key.as_str() {
            "global" => {
                if matches!(val.to_lowercase().as_str(), "true" | "yes" | "1") {
                    return Some(vec!["all".to_string()]);
                }
            }
            "space" | "spaces" | "workspace" | "workspaces" | "scope" | "donem" | "dönem" => {
                if val.is_empty() {
                    collecting_list = true;
                } else {
                    tokens.extend(parse_yaml_inline_values(val));
                }
            }
            _ => {}
        }
    }
    if tokens.is_empty() {
        None
    } else {
        Some(tokens)
    }
}

fn root_doc_cfg_key_match(key: &str, fname: &str, stem: &str) -> bool {
    key.eq_ignore_ascii_case(fname) || (!stem.is_empty() && key.eq_ignore_ascii_case(stem))
}

fn lookup_root_doc_cfg<'a>(fname: &str, cfg: &'a SpacesCfg) -> Option<&'a RootDocScopeCfg> {
    if let Some(v) = cfg.root_doc_spaces.get(fname) {
        return Some(v);
    }
    let stem = Path::new(fname)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(fname);
    cfg.root_doc_spaces
        .iter()
        .find(|(k, _)| root_doc_cfg_key_match(k, fname, stem))
        .map(|(_, v)| v)
}

fn remove_root_doc_cfg(fname: &str, cfg: &mut SpacesCfg) -> bool {
    let stem = Path::new(fname)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(fname);
    let keys: Vec<String> = cfg
        .root_doc_spaces
        .keys()
        .filter(|k| root_doc_cfg_key_match(k, fname, stem))
        .cloned()
        .collect();
    let changed = !keys.is_empty();
    for k in keys {
        cfg.root_doc_spaces.remove(&k);
    }
    changed
}

pub fn resolve_root_doc_scope(
    fname: &str,
    md_text: &str,
    cfg: &SpacesCfg,
) -> ResolvedRootScope {
    if let Some(entry) = lookup_root_doc_cfg(fname, cfg) {
        let raw_tokens: Vec<String> = match entry {
            RootDocScopeCfg::Single(s) => vec![s.clone()],
            RootDocScopeCfg::Multiple(list) => list.clone(),
        };
        if let Some(res) = normalize_scope_tokens(&raw_tokens, cfg, "config") {
            return res;
        }
    }
    if !md_text.is_empty() {
        if let Some(fm_tokens) = extract_frontmatter_scope_tokens(md_text) {
            if let Some(res) = normalize_scope_tokens(&fm_tokens, cfg, "frontmatter") {
                return res;
            }
        }
    }
    let stem = Path::new(fname)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(fname);
    if stem.eq_ignore_ascii_case("00_LAB_ORTAK_TAKVIM")
        && cfg.spaces.iter().any(|s| s.id == "donem_7")
    {
        return ResolvedRootScope {
            space: "donem_7".to_string(),
            spaces: vec!["donem_7".to_string()],
            global: false,
            source: "default",
        };
    }
    ResolvedRootScope {
        space: "all".to_string(),
        spaces: vec!["all".to_string()],
        global: true,
        source: "default",
    }
}

static H1_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^#\s+(.+)$").unwrap());
static WIKI_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[\[([^\]|]+)(?:\|[^\]]+)?\]\]").unwrap());
static NUM_PREFIX_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\d+_").unwrap());
static HTML_TAG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").unwrap());

fn folder_meta_for(key: &str, cfg: Option<&SpacesCfg>) -> FolderMeta {
    let mut base = if let Ok(map) = CUSTOM_FOLDERS.lock() {
        map.get(key).cloned()
    } else {
        None
    }
    .unwrap_or_else(|| {
        let label = key.replace('_', " ");
        FolderMeta {
            label: label.clone(),
            icon: "📘".to_string(),
            accent: "#e0a458".to_string(),
            tag: "Çalışma Kasası".to_string(),
            desc: format!("{} ders notları, deney raporları ve kaynak belgeleri.", label),
        }
    });
    if let Some(c) = cfg {
        if let Some(ov) = c.kasa_meta.get(key) {
            if let Some(v) = &ov.label {
                if !v.trim().is_empty() {
                    base.label = v.trim().to_string();
                }
            }
            if let Some(v) = &ov.icon {
                if !v.trim().is_empty() {
                    base.icon = v.trim().to_string();
                }
            }
            if let Some(v) = &ov.accent {
                if !v.trim().is_empty() {
                    base.accent = v.trim().to_string();
                }
            }
            if let Some(v) = &ov.tag {
                if !v.trim().is_empty() {
                    base.tag = v.trim().to_string();
                }
            }
            if let Some(v) = &ov.desc {
                if !v.trim().is_empty() {
                    base.desc = v.trim().to_string();
                }
            }
        }
    }
    base
}

fn clean_title(p: &Path, text: &str) -> String {
    if !text.is_empty() {
        let (body, _) = strip_yaml_frontmatter(text);
        if let Some(cap) = H1_RE.captures(body) {
            if let Some(m) = cap.get(1) {
                let raw = m.as_str().trim();
                let trimmed = raw
                    .trim_start_matches(|c: char| !c.is_alphanumeric())
                    .trim();
                if !trimmed.is_empty() {
                    return trimmed.to_string();
                }
            }
        }
    }
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("Not");
    let stripped = NUM_PREFIX_RE.replace(stem, "");
    stripped.replace('_', " ")
}

fn mtime_of(p: &Path) -> f64 {
    fs::metadata(p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

fn ext_lower(p: &Path) -> String {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|s| format!(".{}", s.to_lowercase()))
        .unwrap_or_default()
}

pub const NOTLAR_DIR: &str = "AgyDesk_Notlar";
pub const DOKUMAN_DIR: &str = "AgyDesk_Dokuman";
pub const ALANLAR_DIR: &str = "Alanlar";
pub const ORTAK_DIR: &str = "_Ortak";

pub fn is_alanlar_vault() -> bool {
    VAULT_DIR.join(ALANLAR_DIR).is_dir()
}

pub fn is_split_vault() -> bool {
    if is_alanlar_vault() {
        return false;
    }
    VAULT_DIR.join(NOTLAR_DIR).is_dir() || VAULT_DIR.join(DOKUMAN_DIR).is_dir()
}

fn space_dir_name_for(space_id: &str, cfg: &SpacesCfg) -> String {
    let known = match space_id {
        "donem_7" => Some("Donem_7"),
        "donem_6" => Some("Donem_6"),
        "donem_8" => Some("Donem_8"),
        "pcb_tasarim" => Some("PCB_ve_Devre_Tasarimi"),
        "belgeler" => Some("Belgeler_ve_Arsiv"),
        _ => None,
    };
    if let Some(k) = known {
        return k.to_string();
    }
    if let Some(sp) = cfg.spaces.iter().find(|s| s.id == space_id) {
        let s = slugify(&sp.title);
        if !s.is_empty() {
            return s;
        }
    }
    slugify(space_id)
}

fn space_id_for_dir_name(dir_name: &str, cfg: &SpacesCfg) -> String {
    let low = dir_name.to_lowercase();
    for sp in &cfg.spaces {
        if sp.id.to_lowercase() == low
            || space_dir_name_for(&sp.id, cfg).to_lowercase() == low
            || slugify(&sp.title).to_lowercase() == low
        {
            return sp.id.clone();
        }
    }
    slugify(dir_name).to_lowercase()
}

fn find_kasa_in_alanlar(kasa: &str) -> Option<PathBuf> {
    let alanlar = VAULT_DIR.join(ALANLAR_DIR);
    let rd = fs::read_dir(&alanlar).ok()?;
    for ent in rd.flatten() {
        let sp_path = ent.path();
        if !sp_path.is_dir() {
            continue;
        }
        let nm = sp_path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if nm.starts_with('.') {
            continue;
        }
        let cand = sp_path.join(kasa);
        if cand.exists() {
            return Some(cand);
        }
    }
    None
}

fn find_ortak_file_in_alanlar(fname: &str) -> Option<PathBuf> {
    let alanlar = VAULT_DIR.join(ALANLAR_DIR);
    let rd = fs::read_dir(&alanlar).ok()?;
    for ent in rd.flatten() {
        let sp_path = ent.path();
        if !sp_path.is_dir() {
            continue;
        }
        let cand = sp_path.join(ORTAK_DIR).join(fname);
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}

fn strip_alanlar_prefix(clean: &str) -> String {
    let Some(rest) = clean.strip_prefix(&format!("{}/", ALANLAR_DIR)) else {
        return clean.to_string();
    };
    let Some((_space_dir, after_space)) = rest.split_once('/') else {
        return String::new();
    };
    if let Some(ortak_rest) = after_space.strip_prefix(&format!("{}/", ORTAK_DIR)) {
        return ortak_rest.to_string();
    }
    after_space.to_string()
}

fn strip_split_prefix(clean: &str) -> &str {
    if let Some(rest) = clean.strip_prefix(&format!("{}/", NOTLAR_DIR)) {
        return rest;
    }
    if clean == NOTLAR_DIR {
        return "";
    }
    if let Some(rest) = clean.strip_prefix(&format!("{}/", DOKUMAN_DIR)) {
        return rest;
    }
    if clean == DOKUMAN_DIR {
        return "";
    }
    clean
}

fn split_bucket_for_rel(clean: &str) -> &'static str {
    if clean.to_lowercase().ends_with(".md") {
        NOTLAR_DIR
    } else {
        DOKUMAN_DIR
    }
}

fn join_rel_parts(base: &Path, clean: &str) -> PathBuf {
    let mut p = base.to_path_buf();
    for seg in clean.split('/').filter(|s| !s.is_empty()) {
        p.push(seg);
    }
    p
}

fn normalize_rel_input(rel: &str) -> String {
    let mut clean = rel.trim().to_string();
    let low_init = clean.to_lowercase();
    if low_init.starts_with("file:///") {
        clean = clean[8..].to_string();
    } else if low_init.starts_with("file://") {
        clean = clean[7..].to_string();
    }
    clean = clean.replace('\\', "/").trim_start_matches('/').to_string();
    let low = clean.to_lowercase();
    for marker in ["/agydesk_dokuman/", "/agydesk_notlar/", "/agydesk_belgeler/"] {
        if let Some(idx) = low.rfind(marker) {
            clean = clean[idx + marker.len()..].to_string();
            break;
        }
    }
    while clean.starts_with("../") || clean.starts_with("./") {
        if clean.starts_with("../") {
            clean = clean[3..].to_string();
        } else {
            clean = clean[2..].to_string();
        }
    }
    clean.trim_start_matches('/').to_string()
}

pub fn safe_path(rel: &str) -> Result<PathBuf, String> {
    let clean = normalize_rel_input(rel);
    if clean.contains("..") {
        return Err("Geçersiz dosya yolu".to_string());
    }
    if clean.is_empty() || clean.starts_with('.') {
        return Ok(join_rel_parts(&VAULT_DIR, &clean));
    }
    if is_alanlar_vault() {
        if clean == ALANLAR_DIR || clean.starts_with(&format!("{}/", ALANLAR_DIR)) {
            return Ok(join_rel_parts(&VAULT_DIR, &clean));
        }
        let stripped = strip_split_prefix(&clean);
        if stripped.is_empty() {
            return Ok(VAULT_DIR.join(ALANLAR_DIR));
        }
        if !stripped.contains('/') {
            if let Some(kasa_dir) = find_kasa_in_alanlar(stripped) {
                return Ok(kasa_dir);
            }
            if let Some(ortak_file) = find_ortak_file_in_alanlar(stripped) {
                return Ok(ortak_file);
            }
            let direct = join_rel_parts(&VAULT_DIR, stripped);
            if direct.exists() {
                return Ok(direct);
            }
            let cfg = load_spaces_cfg();
            let sp_id = resolve_kasa_space(stripped, &cfg);
            let sp_dir = space_dir_name_for(&sp_id, &cfg);
            return Ok(VAULT_DIR.join(ALANLAR_DIR).join(sp_dir).join(stripped));
        }
        let (first, rest) = stripped.split_once('/').unwrap_or((stripped, ""));
        if let Some(kasa_dir) = find_kasa_in_alanlar(first) {
            return Ok(join_rel_parts(&kasa_dir, rest));
        }
        let direct = join_rel_parts(&VAULT_DIR, stripped);
        if direct.exists() {
            return Ok(direct);
        }
        let cfg = load_spaces_cfg();
        let sp_id = resolve_kasa_space(first, &cfg);
        let sp_dir = space_dir_name_for(&sp_id, &cfg);
        return Ok(join_rel_parts(&VAULT_DIR.join(ALANLAR_DIR).join(sp_dir), stripped));
    }
    if !is_split_vault() {
        return Ok(join_rel_parts(&VAULT_DIR, &clean));
    }
    let direct = join_rel_parts(&VAULT_DIR, &clean);
    if direct.exists() {
        return Ok(direct);
    }
    let stripped = strip_split_prefix(&clean);
    if stripped.is_empty() {
        return Ok(direct);
    }
    let primary_bucket = split_bucket_for_rel(stripped);
    let other_bucket = if primary_bucket == NOTLAR_DIR {
        DOKUMAN_DIR
    } else {
        NOTLAR_DIR
    };
    let primary = join_rel_parts(&VAULT_DIR.join(primary_bucket), stripped);
    if primary.exists() {
        return Ok(primary);
    }
    let secondary = join_rel_parts(&VAULT_DIR.join(other_bucket), stripped);
    if secondary.exists() {
        return Ok(secondary);
    }
    Ok(primary)
}

fn percent_decode_str(input: &str) -> String {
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

pub fn vault_rel_if_inside(path: &Path) -> Option<String> {
    let v_canon = fs::canonicalize(&*VAULT_DIR).unwrap_or_else(|_| VAULT_DIR.to_path_buf());
    let p_canon = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let v_str = v_canon.to_string_lossy().replace('\\', "/");
    let p_str = p_canon.to_string_lossy().replace('\\', "/");
    let v_low = v_str.trim_end_matches('/').to_lowercase();
    let p_low = p_str.to_lowercase();
    if p_low.starts_with(&(v_low.clone() + "/")) {
        let tail = p_str[v_low.len() + 1..].to_string();
        if is_alanlar_vault() {
            Some(strip_alanlar_prefix(&tail))
        } else if is_split_vault() {
            Some(strip_split_prefix(&tail).to_string())
        } else {
            Some(tail)
        }
    } else {
        None
    }
}

pub fn resolve_preview_path(rel_or_abs: &str) -> Result<PathBuf, String> {
    let raw = rel_or_abs
        .trim()
        .trim_matches(|c| c == '<' || c == '>' || c == '"' || c == '\'');
    if raw.is_empty() {
        return Err("Boş dosya yolu".to_string());
    }
    let low = raw.to_ascii_lowercase();
    let mut cleaned = if low.starts_with("file:///") {
        percent_decode_str(&raw[8..])
    } else if low.starts_with("file://") {
        percent_decode_str(&raw[7..])
    } else {
        raw.to_string()
    };
    if let Some(idx) = cleaned.find('#') {
        cleaned.truncate(idx);
    }
    if cleaned.starts_with("~/") || cleaned.starts_with("~\\") {
        if let Ok(home) = std::env::var("USERPROFILE") {
            cleaned = format!("{}{}", home, &cleaned[1..]);
        }
    }
    let trimmed_lead = cleaned.trim_start_matches('/');
    let looks_win_abs = trimmed_lead.len() >= 3
        && trimmed_lead.as_bytes()[0].is_ascii_alphabetic()
        && trimmed_lead.as_bytes()[1] == b':'
        && (trimmed_lead.as_bytes()[2] == b'\\' || trimmed_lead.as_bytes()[2] == b'/');
    let looks_unc = cleaned.starts_with("\\\\");
    if looks_win_abs || looks_unc {
        let win_str = if looks_win_abs {
            trimmed_lead.replace('/', "\\")
        } else {
            cleaned.replace('/', "\\")
        };
        let pb = PathBuf::from(&win_str);
        if pb
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err("Geçersiz dosya yolu".to_string());
        }
        if pb.is_file() {
            return Ok(pb);
        }
        if let Some(rel) = vault_rel_if_inside(&pb) {
            if let Ok(vp) = safe_path(&rel) {
                if vp.is_file() {
                    return Ok(vp);
                }
            }
        }
        return Err(format!("Dosya bulunamadı: {}", pb.display()));
    }
    safe_path(&cleaned)
}

pub fn read_preview_text(rel_or_abs: &str) -> Result<Value, String> {
    let p = resolve_preview_path(rel_or_abs)?;
    if !p.exists() || p.is_dir() {
        return Err(format!("Dosya bulunamadı: {}", rel_or_abs));
    }
    let meta = fs::metadata(&p).map_err(|e| e.to_string())?;
    if meta.len() > 2 * 1024 * 1024 {
        return Err("Metin önizleme için dosya çok büyük (>2 MB)".to_string());
    }
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    let content = String::from_utf8_lossy(&bytes).into_owned();
    let title = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    let ext = ext_lower(&p);
    let rel = vault_rel_if_inside(&p);
    Ok(json!({
        "path": p.to_string_lossy(),
        "rel": rel,
        "in_vault": rel.is_some(),
        "title": title,
        "ext": ext,
        "content": content
    }))
}

fn split_target_dir(clean_dir_rel: &str, for_md: bool) -> Result<PathBuf, String> {
    if clean_dir_rel.contains("..") {
        return Err("Geçersiz dosya yolu".to_string());
    }
    let stripped = strip_split_prefix(clean_dir_rel.trim_matches('/'));
    if is_alanlar_vault() {
        return safe_path(stripped);
    }
    if !is_split_vault() {
        return Ok(join_rel_parts(&VAULT_DIR, stripped));
    }
    let bucket = if for_md { NOTLAR_DIR } else { DOKUMAN_DIR };
    Ok(join_rel_parts(&VAULT_DIR.join(bucket), stripped))
}

fn rel_posix(p: &Path) -> String {
    let raw = p
        .strip_prefix(&*VAULT_DIR)
        .unwrap_or(p)
        .to_string_lossy()
        .replace('\\', "/");
    if is_alanlar_vault() {
        strip_alanlar_prefix(&raw)
    } else if is_split_vault() {
        strip_split_prefix(&raw).to_string()
    } else {
        raw
    }
}

struct ScanDirCtx<'a> {
    f_key: &'a str,
    f_label: &'a str,
    space_id: &'a str,
    cfg: &'a SpacesCfg,
    n_notes: &'a mut usize,
    n_docs: &'a mut usize,
    n_imgs: &'a mut usize,
    latest_mtime: &'a mut f64,
    preview_items: &'a mut Vec<Value>,
    index_id: &'a mut Option<String>,
    pages: &'a mut serde_json::Map<String, Value>,
    wikimap: &'a mut serde_json::Map<String, Value>,
    sources: &'a mut Vec<Value>,
    md_links_raw: &'a mut HashMap<String, Vec<String>>,
}

const MAX_DIR_FILES_IN_VAULT_SCAN: usize = 300;

fn should_skip_vault_dir(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    low.starts_with('.')
        || matches!(
            low.as_str(),
            "node_modules" | "target" | "__pycache__" | "venv" | ".venv" | "dist" | "build"
        )
}

fn scan_dirs_merged(
    dirs: &[PathBuf],
    cur_rel: &str,
    is_asset_bucket: bool,
    ctx: &mut ScanDirCtx<'_>,
) -> Vec<Value> {
    let mut items: Vec<Value> = Vec::new();
    let mut dir_groups: HashMap<String, Vec<PathBuf>> = HashMap::new();
    let mut merged: Vec<(String, bool, Option<PathBuf>)> = Vec::new();
    let mut file_count: usize = 0;
    let mut skip_bulk_files = false;

    for cur_dir in dirs {
        let Ok(rd) = fs::read_dir(cur_dir) else {
            continue;
        };
        for entry in rd.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            let is_dir = ft.is_dir() || (ft.is_symlink() && entry.path().is_dir());
            if !is_dir {
                if skip_bulk_files {
                    continue;
                }
                let raw_name = entry.file_name();
                let fname = raw_name.to_string_lossy();
                if fname.is_empty() || fname.starts_with('.') {
                    continue;
                }
                file_count += 1;
                if file_count > MAX_DIR_FILES_IN_VAULT_SCAN {
                    skip_bulk_files = true;
                    merged.retain(|(_, d, _)| *d);
                    continue;
                }
                merged.push((fname.into_owned(), false, Some(entry.path())));
            } else {
                let raw_name = entry.file_name();
                let fname = raw_name.to_string_lossy();
                if fname.is_empty() || fname.starts_with('.') || should_skip_vault_dir(&fname) {
                    continue;
                }
                let fname = fname.into_owned();
                let is_new = !dir_groups.contains_key(&fname);
                dir_groups.entry(fname.clone()).or_default().push(entry.path());
                if is_new {
                    merged.push((fname, true, None));
                }
            }
        }
    }

    sort_named_items(&mut merged, ctx.cfg.tree_order.get(cur_rel), true);

    for (fname, is_dir, file_opt) in merged {
        if is_dir {
            let sub_dirs = dir_groups.remove(&fname).unwrap_or_default();
            let special_bucket = fname == "_gorseller" || fname == "_ekler" || fname == "assets";
            let sub_rel = if cur_rel.is_empty() {
                fname.clone()
            } else {
                format!("{}/{}", cur_rel, fname)
            };
            let sub_kids = scan_dirs_merged(&sub_dirs, &sub_rel, is_asset_bucket || special_bucket, ctx);
            if special_bucket && sub_kids.is_empty() {
                continue;
            }
            let mt = sub_dirs.iter().map(|d| mtime_of(d)).fold(0.0_f64, f64::max);
            if mt > *ctx.latest_mtime {
                *ctx.latest_mtime = mt;
            }
            let sub_label = if fname == "_ekler" {
                format!("📎 Kaynak Belgeler ({})", sub_kids.len())
            } else if fname == "_gorseller" {
                format!("🖼 Görseller ({})", sub_kids.len())
            } else if fname == "assets" {
                format!("📁 Ekler ({})", sub_kids.len())
            } else {
                let raw_lbl = folder_meta_for(&fname, Some(ctx.cfg)).label;
                if sub_kids.is_empty() {
                    raw_lbl
                } else {
                    format!("{} ({})", raw_lbl, sub_kids.len())
                }
            };
            items.push(json!({
                "n": sub_label,
                "i": "📁",
                "open": false,
                "k": sub_kids,
                "kasa": ctx.f_key,
                "space": ctx.space_id,
                "rel": sub_rel
            }));
            continue;
        }

        let Some(f) = file_opt else {
            continue;
        };

        let ext = ext_lower(&f);
        if ext != ".md" && ext != ".html" && !is_asset_ext(&ext) {
            continue;
        }

        let rel = rel_posix(&f);
        let nid = format!("note:{}", rel);
        let mt = mtime_of(&f);
        if mt > *ctx.latest_mtime {
            *ctx.latest_mtime = mt;
        }
        let mut head = String::new();
        let mut full_md = String::new();
        if ext == ".md" {
            *ctx.n_notes += 1;
            if let Ok(bytes) = fs::read(&f) {
                full_md = String::from_utf8_lossy(&bytes).to_string();
                head = full_md.chars().take(400).collect();
            }
        } else if ext == ".html" {
            *ctx.n_notes += 1;
        } else if is_img_ext(&ext) {
            *ctx.n_imgs += 1;
        } else {
            *ctx.n_docs += 1;
        }

        let title = if is_asset_bucket {
            fname.clone()
        } else {
            clean_title(&f, &head)
        };
        if ext == ".md" && !full_md.is_empty() {
            let links: Vec<String> = WIKI_RE
                .captures_iter(&full_md)
                .filter_map(|c| c.get(1).map(|m| m.as_str().trim().to_string()))
                .collect();
            ctx.md_links_raw.insert(nid.clone(), links);
        }
        let icon = if ext == ".md" {
            "📝"
        } else if ext == ".html" {
            "🌐"
        } else if is_img_ext(&ext) {
            "🖼"
        } else if is_video_ext(&ext) {
            "🎬"
        } else if ext == ".docx" || ext == ".doc" {
            "📘"
        } else {
            "📄"
        };
        items.push(json!({
            "n": title,
            "id": nid,
            "i": icon,
            "rel": rel,
            "ext": ext,
            "kasa": ctx.f_key,
            "space": ctx.space_id
        }));
        ctx.pages.insert(
            nid.clone(),
            json!({
                "t": title,
                "i": icon,
                "rel": rel,
                "folder": ctx.f_label,
                "kasa": ctx.f_key,
                "space": ctx.space_id,
                "ext": ext,
                "mtime": mt
            }),
        );
        let stem = f.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        ctx.wikimap.insert(fname.to_lowercase(), json!(nid));
        ctx.wikimap.insert(stem.to_lowercase(), json!(nid));
        ctx.wikimap.insert(title.to_lowercase(), json!(nid));
        ctx.wikimap
            .insert(stem.to_lowercase().replace('_', " "), json!(nid));

        if !is_asset_bucket && (ctx.index_id.is_none() || stem.starts_with("00_")) {
            *ctx.index_id = Some(nid.clone());
        }
        if !is_asset_bucket
            && (ext == ".md" || ext == ".html" || ext == ".pdf")
            && ctx.preview_items.len() < 4
        {
            ctx.preview_items.push(json!({
                "id": nid,
                "title": title,
                "icon": icon,
                "ext": ext
            }));
        }
        let checked = !is_asset_bucket
            && (stem.starts_with("00_")
                || stem.contains("TEK_PARCA")
                || stem.contains("Deney_1"));
        ctx.sources.push(json!({
            "id": nid,
            "rel": rel,
            "title": format!("{} · {}", ctx.f_label, title),
            "short_title": title,
            "kasa": ctx.f_key,
            "space": ctx.space_id,
            "folder": ctx.f_label,
            "ext": ext,
            "icon": icon,
            "checked": checked
        }));
    }
    items
}

pub fn scan_vault_summary() -> Value {
    let cfg = load_spaces_cfg();
    if !VAULT_DIR.exists() {
        let spaces_empty: Vec<Value> = cfg
            .spaces
            .iter()
            .map(|s| {
                json!({
                    "id": s.id,
                    "title": s.title,
                    "icon": s.icon,
                    "accent": s.accent,
                    "tag": s.tag,
                    "desc": s.desc,
                    "count_kasas": 0,
                    "counts": { "notes": 0, "docs": 0, "images": 0, "total": 0 },
                    "mtime": 0.0,
                    "kasalar": []
                })
            })
            .collect();
        return json!({
            "vault_path": VAULT_DIR.to_string_lossy(),
            "partial": true,
            "spaces": spaces_empty,
            "kasalar": []
        });
    }

    let alanlar = is_alanlar_vault();
    let split = is_split_vault();
    let mut kasa_disk_space: HashMap<String, String> = HashMap::new();
    let mut kasa_seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut kasa_keys: Vec<(String, bool, ())> = Vec::new();

    if alanlar {
        let alanlar_root = VAULT_DIR.join(ALANLAR_DIR);
        if let Ok(sp_rd) = fs::read_dir(&alanlar_root) {
            for sp_e in sp_rd.flatten() {
                let Ok(sp_ft) = sp_e.file_type() else {
                    continue;
                };
                if !sp_ft.is_dir() {
                    continue;
                }
                let sp_nm = sp_e.file_name().to_string_lossy().into_owned();
                if sp_nm.is_empty() || sp_nm.starts_with('.') {
                    continue;
                }
                let sp_id = space_id_for_dir_name(&sp_nm, &cfg);
                if let Ok(k_rd) = fs::read_dir(sp_e.path()) {
                    for k_e in k_rd.flatten() {
                        let Ok(k_ft) = k_e.file_type() else {
                            continue;
                        };
                        if !k_ft.is_dir() {
                            continue;
                        }
                        let nm = k_e.file_name().to_string_lossy().into_owned();
                        if nm.is_empty() || nm.starts_with('.') || nm == ORTAK_DIR {
                            continue;
                        }
                        kasa_disk_space.entry(nm.clone()).or_insert_with(|| sp_id.clone());
                        if kasa_seen.insert(nm.clone()) {
                            kasa_keys.push((nm, true, ()));
                        }
                    }
                }
            }
        }
    } else {
        let roots: Vec<PathBuf> = if split {
            [VAULT_DIR.join(NOTLAR_DIR), VAULT_DIR.join(DOKUMAN_DIR)]
                .into_iter()
                .filter(|p| p.is_dir())
                .collect()
        } else {
            vec![VAULT_DIR.clone()]
        };
        for root_dir in roots {
            if let Ok(rd) = fs::read_dir(&root_dir) {
                for e in rd.flatten() {
                    let Ok(ft) = e.file_type() else {
                        continue;
                    };
                    if !ft.is_dir() {
                        continue;
                    }
                    let nm = e.file_name().to_string_lossy().into_owned();
                    if nm.is_empty() || nm.starts_with('.') {
                        continue;
                    }
                    if !split && (nm == NOTLAR_DIR || nm == DOKUMAN_DIR || nm == ALANLAR_DIR) {
                        continue;
                    }
                    if kasa_seen.insert(nm.clone()) {
                        kasa_keys.push((nm, true, ()));
                    }
                }
            }
        }
    }

    sort_named_items(&mut kasa_keys, cfg.tree_order.get("__kasas__"), false);

    let mut kasalar: Vec<Value> = Vec::with_capacity(kasa_keys.len());
    for (f_key, _, _) in kasa_keys {
        let meta = folder_meta_for(&f_key, Some(&cfg));
        let space_id = kasa_disk_space
            .remove(&f_key)
            .unwrap_or_else(|| resolve_kasa_space(&f_key, &cfg));
        kasalar.push(json!({
            "key": f_key,
            "space": space_id,
            "title": meta.label,
            "icon": meta.icon,
            "accent": meta.accent,
            "tag": meta.tag,
            "desc": meta.desc,
            "mtime": 0.0,
            "index_id": Value::Null,
            "counts": {
                "notes": 0,
                "docs": 0,
                "images": 0,
                "total": 0
            },
            "previews": []
        }));
    }

    let spaces_out: Vec<Value> = cfg
        .spaces
        .iter()
        .map(|sp| {
            let mut sp_list: Vec<Value> = Vec::new();
            for k in &kasalar {
                if k.get("space").and_then(|v| v.as_str()) == Some(sp.id.as_str()) {
                    sp_list.push(json!({
                        "key": k.get("key").and_then(|v| v.as_str()).unwrap_or(""),
                        "title": k.get("title").and_then(|v| v.as_str()).unwrap_or(""),
                        "icon": k.get("icon").and_then(|v| v.as_str()).unwrap_or("📘"),
                        "accent": k.get("accent").and_then(|v| v.as_str()).unwrap_or("#e0a458"),
                        "total": 0
                    }));
                }
            }
            json!({
                "id": sp.id,
                "title": sp.title,
                "icon": sp.icon,
                "accent": sp.accent,
                "tag": sp.tag,
                "desc": sp.desc,
                "count_kasas": sp_list.len(),
                "counts": {
                    "notes": 0,
                    "docs": 0,
                    "images": 0,
                    "total": 0
                },
                "mtime": 0.0,
                "kasalar": sp_list
            })
        })
        .collect();

    json!({
        "vault_path": VAULT_DIR.to_string_lossy(),
        "partial": true,
        "spaces": spaces_out,
        "kasalar": kasalar
    })
}

pub fn scan_vault() -> Value {
    let cfg = load_spaces_cfg();
    if !VAULT_DIR.exists() {
        let spaces_empty: Vec<Value> = cfg
            .spaces
            .iter()
            .map(|s| {
                json!({
                    "id": s.id,
                    "title": s.title,
                    "icon": s.icon,
                    "accent": s.accent,
                    "tag": s.tag,
                    "desc": s.desc,
                    "count_kasas": 0,
                    "counts": { "notes": 0, "docs": 0, "images": 0, "total": 0 },
                    "mtime": 0.0,
                    "kasalar": []
                })
            })
            .collect();
        return json!({
            "vault_path": VAULT_DIR.to_string_lossy(),
            "spaces": spaces_empty,
            "tree": [],
            "kasalar": [],
            "root_docs": [],
            "pages": {},
            "wikimap": {},
            "sources": [],
            "backlinks": {}
        });
    }

    let mut tree: Vec<Value> = Vec::new();
    let mut kasalar: Vec<Value> = Vec::new();
    let mut root_docs: Vec<Value> = Vec::new();
    let mut pages: serde_json::Map<String, Value> = serde_json::Map::new();
    let mut wikimap: serde_json::Map<String, Value> = serde_json::Map::new();
    let mut sources: Vec<Value> = Vec::new();
    let mut md_links_raw: HashMap<String, Vec<String>> = HashMap::new();

    let alanlar = is_alanlar_vault();
    let split = is_split_vault();
    let mut kasa_groups: HashMap<String, Vec<PathBuf>> = HashMap::new();
    let mut kasa_disk_space: HashMap<String, String> = HashMap::new();
    let mut kasa_keys: Vec<(String, bool, ())> = Vec::new();
    let mut alanlar_ortak_files: Vec<(PathBuf, String)> = Vec::new();
    let kasa_roots: Vec<PathBuf> = if alanlar {
        Vec::new()
    } else if split {
        [VAULT_DIR.join(NOTLAR_DIR), VAULT_DIR.join(DOKUMAN_DIR)]
            .into_iter()
            .filter(|p| p.is_dir())
            .collect()
    } else {
        vec![VAULT_DIR.clone()]
    };
    if alanlar {
        let alanlar_root = VAULT_DIR.join(ALANLAR_DIR);
        for sp_path in fs::read_dir(&alanlar_root)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
        {
            let sp_nm = sp_path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
            if sp_nm.is_empty() || sp_nm.starts_with('.') || !sp_path.is_dir() {
                continue;
            }
            let sp_id = space_id_for_dir_name(&sp_nm, &cfg);
            for p in fs::read_dir(&sp_path)
                .ok()
                .into_iter()
                .flatten()
                .flatten()
                .map(|e| e.path())
            {
                let nm = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
                if nm.is_empty() || nm.starts_with('.') {
                    continue;
                }
                if p.is_dir() && nm == ORTAK_DIR {
                    for of in fs::read_dir(&p)
                        .ok()
                        .into_iter()
                        .flatten()
                        .flatten()
                        .map(|e| e.path())
                    {
                        if of.is_file()
                            && !of
                                .file_name()
                                .and_then(|n| n.to_str())
                                .unwrap_or("")
                                .starts_with('.')
                        {
                            alanlar_ortak_files.push((of, sp_id.clone()));
                        }
                    }
                    continue;
                }
                if !p.is_dir() {
                    continue;
                }
                let is_new = !kasa_groups.contains_key(&nm);
                kasa_groups.entry(nm.clone()).or_default().push(p);
                kasa_disk_space.entry(nm.clone()).or_insert_with(|| sp_id.clone());
                if is_new {
                    kasa_keys.push((nm, true, ()));
                }
            }
        }
    } else {
        for root_dir in &kasa_roots {
            for p in fs::read_dir(root_dir)
                .ok()
                .into_iter()
                .flatten()
                .flatten()
                .map(|e| e.path())
            {
                let nm = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
                if nm.is_empty() || nm.starts_with('.') || !p.is_dir() {
                    continue;
                }
                if !split && (nm == NOTLAR_DIR || nm == DOKUMAN_DIR || nm == ALANLAR_DIR) {
                    continue;
                }
                let is_new = !kasa_groups.contains_key(&nm);
                kasa_groups.entry(nm.clone()).or_default().push(p);
                if is_new {
                    kasa_keys.push((nm, true, ()));
                }
            }
        }
    }
    sort_named_items(&mut kasa_keys, cfg.tree_order.get("__kasas__"), false);

    for (idx, (f_key, _, _)) in kasa_keys.into_iter().enumerate() {
        let kasa_dirs = kasa_groups.remove(&f_key).unwrap_or_default();
        let meta = folder_meta_for(&f_key, Some(&cfg));
        let f_label = meta.label.clone();
        let space_id = kasa_disk_space
            .remove(&f_key)
            .unwrap_or_else(|| resolve_kasa_space(&f_key, &cfg));

        let mut n_notes = 0usize;
        let mut n_docs = 0usize;
        let mut n_imgs = 0usize;
        let mut latest_mtime = kasa_dirs.iter().map(|d| mtime_of(d)).fold(0.0_f64, f64::max);
        let mut preview_items: Vec<Value> = Vec::new();
        let mut index_id: Option<String> = None;

        let mut ctx = ScanDirCtx {
            f_key: &f_key,
            f_label: &f_label,
            space_id: &space_id,
            cfg: &cfg,
            n_notes: &mut n_notes,
            n_docs: &mut n_docs,
            n_imgs: &mut n_imgs,
            latest_mtime: &mut latest_mtime,
            preview_items: &mut preview_items,
            index_id: &mut index_id,
            pages: &mut pages,
            wikimap: &mut wikimap,
            sources: &mut sources,
            md_links_raw: &mut md_links_raw,
        };
        let kids = scan_dirs_merged(&kasa_dirs, &f_key, false, &mut ctx);

        let fallback_idx = index_id.or_else(|| {
            kids.iter()
                .find_map(|k| k.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
        });

        tree.push(json!({
            "n": f_label,
            "kasa": f_key,
            "space": space_id,
            "rel": f_key,
            "i": meta.icon,
            "open": idx < 2,
            "k": kids
        }));
        kasalar.push(json!({
            "key": f_key,
            "space": space_id,
            "title": f_label,
            "icon": meta.icon,
            "accent": meta.accent,
            "tag": meta.tag,
            "desc": meta.desc,
            "mtime": latest_mtime,
            "index_id": fallback_idx,
            "counts": {
                "notes": n_notes,
                "docs": n_docs,
                "images": n_imgs,
                "total": n_notes + n_docs + n_imgs
            },
            "previews": preview_items
        }));
    }

    // Kök dizindeki tekil belgeler (örn. 00_LAB_ORTAK_TAKVIM.md)
    let mut root_file_dirs: Vec<PathBuf> = kasa_roots;
    if split || alanlar {
        root_file_dirs.push(VAULT_DIR.clone());
    }
    let mut root_files: Vec<PathBuf> = Vec::new();
    let mut root_file_disk_space: HashMap<PathBuf, String> = HashMap::new();
    for (of, sp_id) in alanlar_ortak_files {
        root_file_disk_space.insert(of.clone(), sp_id);
        root_files.push(of);
    }
    for rdir in root_file_dirs {
        for p in fs::read_dir(&rdir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
        {
            if p.is_file()
                && !p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .starts_with('.')
            {
                root_files.push(p);
            }
        }
    }
    sort_entries_with_order(&mut root_files, cfg.tree_order.get("__root_docs__"), false);
    for f in root_files {
        let ext = ext_lower(&f);
        if ext != ".md" && ext != ".html" && !is_asset_ext(&ext) {
            continue;
        }
        let fname = f.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
        let nid = format!("note:{}", fname);
        let mt = mtime_of(&f);
        let mut head = String::new();
        let mut full_md = String::new();
        if ext == ".md" {
            if let Ok(bytes) = fs::read(&f) {
                full_md = String::from_utf8_lossy(&bytes).to_string();
                head = full_md.chars().take(1200).collect();
            }
        }
        let title = clean_title(&f, &head);
        if ext == ".md" && !full_md.is_empty() {
            let links: Vec<String> = WIKI_RE
                .captures_iter(&full_md)
                .filter_map(|c| c.get(1).map(|m| m.as_str().trim().to_string()))
                .collect();
            md_links_raw.insert(nid.clone(), links);
        }
        let icon = if ext == ".md" {
            "📝"
        } else if ext == ".html" {
            "🌐"
        } else if is_img_ext(&ext) {
            "🖼"
        } else if is_video_ext(&ext) {
            "🎬"
        } else if ext == ".docx" || ext == ".doc" {
            "📘"
        } else {
            "📄"
        };
        let stem = f.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        let scope = if let Some(disk_sp) = root_file_disk_space.get(&f) {
            ResolvedRootScope {
                space: disk_sp.clone(),
                spaces: vec![disk_sp.clone()],
                global: false,
                source: "alanlar_dir",
            }
        } else {
            resolve_root_doc_scope(&fname, &full_md, &cfg)
        };
        pages.insert(
            nid.clone(),
            json!({
                "t": title,
                "i": icon,
                "rel": fname,
                "folder": "Ortak Belgeler",
                "kasa": "",
                "space": scope.space,
                "spaces": scope.spaces,
                "global": scope.global,
                "scope_source": scope.source,
                "ext": ext,
                "mtime": mt
            }),
        );
        wikimap.insert(fname.to_lowercase(), json!(nid));
        wikimap.insert(stem.to_lowercase(), json!(nid));
        wikimap.insert(title.to_lowercase(), json!(nid));
        wikimap.insert(stem.to_lowercase().replace('_', " "), json!(nid));
        root_docs.push(json!({
            "id": nid,
            "rel": fname,
            "title": title,
            "icon": icon,
            "ext": ext,
            "space": scope.space,
            "spaces": scope.spaces,
            "global": scope.global,
            "scope_source": scope.source,
            "mtime": mt
        }));
    }

    let spaces_out: Vec<Value> = cfg
        .spaces
        .iter()
        .map(|sp| {
            let mut n_kasas = 0usize;
            let mut sp_notes = 0usize;
            let mut sp_docs = 0usize;
            let mut sp_imgs = 0usize;
            let mut sp_mtime = 0.0f64;
            let mut sp_list: Vec<Value> = Vec::new();
            for k in &kasalar {
                if k.get("space").and_then(|v| v.as_str()) == Some(sp.id.as_str()) {
                    n_kasas += 1;
                    let cnt = k.get("counts");
                    let kn = cnt.and_then(|c| c.get("notes")).and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                    let kd = cnt.and_then(|c| c.get("docs")).and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                    let ki = cnt.and_then(|c| c.get("images")).and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                    let kt = cnt.and_then(|c| c.get("total")).and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                    sp_notes += kn;
                    sp_docs += kd;
                    sp_imgs += ki;
                    let km = k.get("mtime").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    if km > sp_mtime {
                        sp_mtime = km;
                    }
                    sp_list.push(json!({
                        "key": k.get("key").and_then(|v| v.as_str()).unwrap_or(""),
                        "title": k.get("title").and_then(|v| v.as_str()).unwrap_or(""),
                        "icon": k.get("icon").and_then(|v| v.as_str()).unwrap_or("📘"),
                        "accent": k.get("accent").and_then(|v| v.as_str()).unwrap_or("#e0a458"),
                        "total": kt
                    }));
                }
            }
            json!({
                "id": sp.id,
                "title": sp.title,
                "icon": sp.icon,
                "accent": sp.accent,
                "tag": sp.tag,
                "desc": sp.desc,
                "count_kasas": n_kasas,
                "counts": {
                    "notes": sp_notes,
                    "docs": sp_docs,
                    "images": sp_imgs,
                    "total": sp_notes + sp_docs + sp_imgs
                },
                "mtime": sp_mtime,
                "kasalar": sp_list
            })
        })
        .collect();

    let mut backlinks: serde_json::Map<String, Value> = serde_json::Map::new();
    for (src_id, raw_targets) in md_links_raw {
        let src_title = pages
            .get(&src_id)
            .and_then(|p| p.get("t"))
            .and_then(|v| v.as_str())
            .unwrap_or(&src_id)
            .to_string();
        let src_folder = pages
            .get(&src_id)
            .and_then(|p| p.get("folder"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        for rt in raw_targets {
            let k = rt.to_lowercase().replace(".md", "").trim().to_string();
            let target_id = wikimap
                .get(&k)
                .or_else(|| wikimap.get(&k.replace('_', " ")))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            if let Some(tid) = target_id {
                if tid != src_id {
                    let arr = backlinks
                        .entry(tid)
                        .or_insert_with(|| json!([]))
                        .as_array_mut()
                        .unwrap();
                    let exists = arr
                        .iter()
                        .any(|x| x.get("id").and_then(|v| v.as_str()) == Some(&src_id));
                    if !exists {
                        arr.push(json!({
                            "id": src_id,
                            "title": src_title,
                            "folder": src_folder
                        }));
                    }
                }
            }
        }
    }

    json!({
        "vault_path": VAULT_DIR.to_string_lossy(),
        "spaces": spaces_out,
        "tree": tree,
        "kasalar": kasalar,
        "root_docs": root_docs,
        "pages": pages,
        "wikimap": wikimap,
        "sources": sources,
        "backlinks": backlinks
    })
}

pub fn read_note(rel: &str) -> Result<Value, String> {
    let p = safe_path(rel)?;
    if !p.exists() {
        return Err(format!("Dosya bulunamadı: {}", rel));
    }
    let cfg = load_spaces_cfg();
    let ext = ext_lower(&p);
    let clean_rel = rel.replace('\\', "/");
    let virt_rel = strip_split_prefix(clean_rel.trim_matches('/'));
    let parts: Vec<&str> = virt_rel.split('/').filter(|s| !s.is_empty()).collect();
    let f_key = if parts.len() > 1 {
        parts[0].to_string()
    } else {
        String::new()
    };
    let folder = if f_key.is_empty() {
        "Ortak Belgeler".to_string()
    } else {
        folder_meta_for(&f_key, Some(&cfg)).label
    };
    let mtime = mtime_of(&p);
    let fname = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(virt_rel)
        .to_string();
    if ext == ".pdf" {
        let root_scope = if f_key.is_empty() {
            Some(resolve_root_doc_scope(&fname, "", &cfg))
        } else {
            None
        };
        let space_id = root_scope
            .as_ref()
            .map(|s| s.space.clone())
            .unwrap_or_else(|| resolve_kasa_space(&f_key, &cfg));
        let mut obj = json!({
            "rel": rel,
            "ext": ext,
            "kasa": f_key,
            "space": space_id,
            "folder": folder,
            "title": clean_title(&p, ""),
            "content": "",
            "mtime": mtime
        });
        if let (Some(map), Some(rs)) = (obj.as_object_mut(), root_scope) {
            map.insert("spaces".to_string(), json!(rs.spaces));
            map.insert("global".to_string(), json!(rs.global));
            map.insert("scope_source".to_string(), json!(rs.source));
        }
        return Ok(obj);
    }
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&bytes).to_string();
    let root_scope = if f_key.is_empty() {
        Some(resolve_root_doc_scope(&fname, if ext == ".md" { &text } else { "" }, &cfg))
    } else {
        None
    };
    let space_id = root_scope
        .as_ref()
        .map(|s| s.space.clone())
        .unwrap_or_else(|| resolve_kasa_space(&f_key, &cfg));
    let title = clean_title(&p, if ext == ".md" { &text } else { "" });
    let mut obj = json!({
        "rel": rel,
        "ext": ext,
        "kasa": f_key,
        "space": space_id,
        "folder": folder,
        "title": title,
        "content": text,
        "mtime": mtime
    });
    if let (Some(map), Some(rs)) = (obj.as_object_mut(), root_scope) {
        map.insert("spaces".to_string(), json!(rs.spaces));
        map.insert("global".to_string(), json!(rs.global));
        map.insert("scope_source".to_string(), json!(rs.source));
    }
    Ok(obj)
}

pub fn write_note(rel: &str, content: &str) -> Result<Value, String> {
    let p = safe_path(rel)?;
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&p, content.as_bytes()).map_err(|e| e.to_string())?;
    let clean = rel.replace('\\', "/").trim_start_matches('/').to_string();
    let mirror = ROOT.join("notes").join(&clean);
    if mirror != p {
        if let Some(mp) = mirror.parent() {
            let _ = fs::create_dir_all(mp);
        }
        let _ = fs::write(&mirror, content.as_bytes());
    }
    read_note(rel)
}

fn slugify(text: &str) -> String {
    let mut s = String::with_capacity(text.len());
    for c in text.chars() {
        let mapped = match c {
            'ç' => 'c',
            'ğ' => 'g',
            'ı' => 'i',
            'ö' => 'o',
            'ş' => 's',
            'ü' => 'u',
            'Ç' => 'C',
            'Ğ' => 'G',
            'İ' => 'I',
            'Ö' => 'O',
            'Ş' => 'S',
            'Ü' => 'U',
            _ => c,
        };
        if mapped.is_ascii_alphanumeric() || mapped == '_' || mapped == ' ' || mapped == '-' {
            s.push(mapped);
        }
    }
    let parts: Vec<&str> = s
        .split(|c: char| c.is_whitespace() || c == '-')
        .filter(|p| !p.is_empty())
        .collect();
    let joined = parts.join("_");
    let truncated: String = joined.chars().take(60).collect();
    if truncated.is_empty() {
        "Yeni_Kasa".to_string()
    } else {
        truncated
    }
}

pub fn create_kasa(
    title: &str,
    tag: &str,
    desc: &str,
    icon: &str,
    space: &str,
    accent: &str,
) -> Result<Value, String> {
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return Err("Kasa adı boş olamaz".to_string());
    }
    let folder_key = slugify(clean_title);
    let mut cfg = load_spaces_cfg();
    let valid_ids: std::collections::HashSet<String> =
        cfg.spaces.iter().map(|s| s.id.clone()).collect();
    let clean_space = space.trim();
    let target_space = if !clean_space.is_empty() && valid_ids.contains(clean_space) {
        clean_space.to_string()
    } else {
        resolve_kasa_space(&folder_key, &cfg)
    };
    if is_alanlar_vault() {
        let sp_dir = space_dir_name_for(&target_space, &cfg);
        let kasa_root = VAULT_DIR.join(ALANLAR_DIR).join(sp_dir).join(&folder_key);
        fs::create_dir_all(kasa_root.join("Kaynaklar")).map_err(|e| e.to_string())?;
        fs::create_dir_all(kasa_root.join("Dokumanlar")).map_err(|e| e.to_string())?;
    } else if is_split_vault() {
        fs::create_dir_all(split_target_dir(&folder_key, true)?).map_err(|e| e.to_string())?;
        fs::create_dir_all(split_target_dir(&folder_key, false)?).map_err(|e| e.to_string())?;
    } else {
        let d = safe_path(&folder_key)?;
        fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    }

    let clean_tag = if tag.trim().is_empty() {
        "Çalışma Kasası".to_string()
    } else {
        tag.trim().to_string()
    };
    let meta_desc = if desc.trim().is_empty() {
        format!(
            "{} ders notları, deney raporları ve kaynak belgeleri.",
            clean_title
        )
    } else {
        desc.trim().to_string()
    };
    let clean_icon = if icon.trim().is_empty() {
        "📘".to_string()
    } else {
        icon.trim().to_string()
    };
    let clean_accent = if accent.trim().is_empty() {
        "#e0a458".to_string()
    } else {
        accent.trim().to_string()
    };

    let meta = FolderMeta {
        label: clean_title.to_string(),
        icon: clean_icon.clone(),
        accent: clean_accent.clone(),
        tag: clean_tag.clone(),
        desc: meta_desc.clone(),
    };
    if let Ok(mut map) = CUSTOM_FOLDERS.lock() {
        map.insert(folder_key.clone(), meta);
    }

    cfg.assignments
        .insert(folder_key.clone(), target_space.clone());
    cfg.kasa_meta.insert(
        folder_key.clone(),
        KasaOverride {
            label: Some(clean_title.to_string()),
            icon: Some(clean_icon),
            accent: Some(clean_accent),
            tag: Some(clean_tag),
            desc: Some(meta_desc.clone()),
        },
    );
    save_spaces_cfg(&cfg)?;

    let idx_rel = format!("{}/00_{}_ANA_INDEKS.md", folder_key, folder_key.to_uppercase());
    let idx_path = safe_path(&idx_rel)?;
    if !idx_path.exists() {
        let content = format!(
            "# {} — Ana İndeks\n\n> [!NOTE] **Kasa Özeti**\n> {}\n\n## Konular & Notlar\n- Bu kasaya yeni not eklemek için sol paneldeki **＋ Yeni Not** butonunu kullanabilir veya PDF/Görsel/Word dosyalarını doğrudan sürükleyip bırakabilirsin.\n",
            clean_title, meta_desc
        );
        let _ = write_note(&idx_rel, &content);
    }
    Ok(json!({
        "key": folder_key,
        "title": clean_title,
        "space": target_space,
        "index_id": format!("note:{}", idx_rel)
    }))
}

pub fn update_kasa(
    key: &str,
    title: Option<&str>,
    tag: Option<&str>,
    desc: Option<&str>,
    icon: Option<&str>,
    accent: Option<&str>,
    space: Option<&str>,
) -> Result<Value, String> {
    let clean_key = key.replace('\\', "/").trim_matches('/').to_string();
    if clean_key.is_empty() || clean_key.contains('/') {
        return Err("Geçersiz kasa anahtarı".to_string());
    }
    let d = safe_path(&clean_key)?;
    if !d.exists() || !d.is_dir() {
        return Err(format!("Kasa bulunamadı: {}", clean_key));
    }

    let mut cfg = load_spaces_cfg();
    let valid_ids: std::collections::HashSet<String> =
        cfg.spaces.iter().map(|s| s.id.clone()).collect();
    if let Some(sp) = space {
        let sp_clean = sp.trim();
        if !sp_clean.is_empty() {
            if !valid_ids.contains(sp_clean) {
                return Err(format!("Geçersiz alan: {}", sp_clean));
            }
            if is_alanlar_vault() {
                let target_sp_dir = VAULT_DIR
                    .join(ALANLAR_DIR)
                    .join(space_dir_name_for(sp_clean, &cfg));
                let target_kasa_dir = target_sp_dir.join(&clean_key);
                if d != target_kasa_dir {
                    if target_kasa_dir.exists() {
                        return Err(format!("Hedef alanda '{}' zaten mevcut", clean_key));
                    }
                    fs::create_dir_all(&target_sp_dir).map_err(|e| e.to_string())?;
                    fs::rename(&d, &target_kasa_dir).map_err(|e| format!("Kasa taşınamadı: {}", e))?;
                }
            }
            cfg.assignments
                .insert(clean_key.clone(), sp_clean.to_string());
        }
    }

    let cur_meta = folder_meta_for(&clean_key, Some(&cfg));
    let mut entry = cfg.kasa_meta.get(&clean_key).cloned().unwrap_or_default();

    let pick = |new_val: Option<&str>, existing: Option<String>, fallback: String| -> String {
        if let Some(v) = new_val {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        existing.filter(|s| !s.trim().is_empty()).unwrap_or(fallback)
    };

    let new_label = pick(title, entry.label, cur_meta.label);
    let new_icon = pick(icon, entry.icon, cur_meta.icon);
    let new_accent = pick(accent, entry.accent, cur_meta.accent);
    let new_tag = pick(tag, entry.tag, cur_meta.tag);
    let new_desc = pick(desc, entry.desc, cur_meta.desc);

    entry.label = Some(new_label.clone());
    entry.icon = Some(new_icon.clone());
    entry.accent = Some(new_accent.clone());
    entry.tag = Some(new_tag.clone());
    entry.desc = Some(new_desc.clone());

    if let Ok(mut map) = CUSTOM_FOLDERS.lock() {
        map.insert(
            clean_key.clone(),
            FolderMeta {
                label: new_label.clone(),
                icon: new_icon.clone(),
                accent: new_accent.clone(),
                tag: new_tag.clone(),
                desc: new_desc.clone(),
            },
        );
    }

    cfg.kasa_meta.insert(clean_key.clone(), entry);
    save_spaces_cfg(&cfg)?;
    let resolved_space = resolve_kasa_space(&clean_key, &cfg);
    Ok(json!({
        "key": clean_key,
        "space": resolved_space,
        "label": new_label,
        "icon": new_icon,
        "accent": new_accent,
        "tag": new_tag,
        "desc": new_desc,
    }))
}

pub fn save_space(
    space_id: Option<&str>,
    title: &str,
    icon: &str,
    accent: &str,
    tag: &str,
    desc: &str,
) -> Result<Value, String> {
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return Err("Alan adı boş olamaz".to_string());
    }
    let mut cfg = load_spaces_cfg();
    let clean_id = space_id.unwrap_or("").trim();

    let saved = if !clean_id.is_empty() {
        if let Some(existing) = cfg.spaces.iter_mut().find(|s| s.id == clean_id) {
            existing.title = clean_title.to_string();
            if !icon.trim().is_empty() {
                existing.icon = icon.trim().to_string();
            }
            if !accent.trim().is_empty() {
                existing.accent = accent.trim().to_string();
            }
            if !tag.trim().is_empty() {
                existing.tag = tag.trim().to_string();
            } else if existing.tag.trim().is_empty() {
                existing.tag = "Çalışma Alanı".to_string();
            }
            existing.desc = desc.trim().to_string();
            existing.clone()
        } else {
            return Err(format!("Alan bulunamadı: {}", clean_id));
        }
    } else {
        let base_id = slugify(clean_title).to_lowercase();
        let mut new_id = base_id.clone();
        let mut n = 2usize;
        let used: std::collections::HashSet<String> =
            cfg.spaces.iter().map(|s| s.id.clone()).collect();
        while used.contains(&new_id) {
            new_id = format!("{}_{}", base_id, n);
            n += 1;
        }
        let item = SpaceDef {
            id: new_id,
            title: clean_title.to_string(),
            icon: if icon.trim().is_empty() {
                "🗂".to_string()
            } else {
                icon.trim().to_string()
            },
            accent: if accent.trim().is_empty() {
                "#e0a458".to_string()
            } else {
                accent.trim().to_string()
            },
            tag: if tag.trim().is_empty() {
                "Çalışma Alanı".to_string()
            } else {
                tag.trim().to_string()
            },
            desc: if desc.trim().is_empty() {
                format!("{} çalışma alanı ve kasaları.", clean_title)
            } else {
                desc.trim().to_string()
            },
        };
        cfg.spaces.push(item.clone());
        item
    };

    if is_alanlar_vault() {
        let sp_dir = VAULT_DIR
            .join(ALANLAR_DIR)
            .join(space_dir_name_for(&saved.id, &cfg));
        let _ = fs::create_dir_all(&sp_dir);
    }
    save_spaces_cfg(&cfg)?;
    serde_json::to_value(saved).map_err(|e| e.to_string())
}

pub fn delete_space(space_id: &str) -> Result<Value, String> {
    let clean_id = space_id.trim();
    let mut cfg = load_spaces_cfg();
    if cfg.spaces.len() <= 1 {
        return Err("Son kalan çalışma alanı silinemez".to_string());
    }
    let Some(idx) = cfg.spaces.iter().position(|s| s.id == clean_id) else {
        return Err(format!("Alan bulunamadı: {}", clean_id));
    };
    cfg.spaces.remove(idx);
    let fallback = if cfg.spaces.iter().any(|s| s.id == "belgeler") {
        "belgeler".to_string()
    } else {
        cfg.spaces[0].id.clone()
    };
    for v in cfg.assignments.values_mut() {
        if v == clean_id {
            *v = fallback.clone();
        }
    }
    for v in cfg.root_doc_spaces.values_mut() {
        match v {
            RootDocScopeCfg::Single(s) => {
                if s == clean_id {
                    *s = fallback.clone();
                }
            }
            RootDocScopeCfg::Multiple(list) => {
                list.retain(|s| s != clean_id);
                if list.is_empty() {
                    *v = RootDocScopeCfg::Single(fallback.clone());
                } else if list.len() == 1 {
                    *v = RootDocScopeCfg::Single(list[0].clone());
                }
            }
        }
    }
    save_spaces_cfg(&cfg)?;
    Ok(json!({
        "deleted": clean_id,
        "fallback": fallback
    }))
}

pub fn update_root_doc_space(
    rel: &str,
    space: Option<&str>,
    spaces: Option<&[String]>,
) -> Result<Value, String> {
    let clean_rel = strip_split_prefix(&clean_rel_str(rel)).to_string();
    if clean_rel.is_empty() || clean_rel.contains('/') {
        return Err("Yalnızca kök belgelerin çalışma alanı kapsamı güncellenebilir".to_string());
    }
    let p = safe_path(&clean_rel)?;
    if !p.exists() || p.is_dir() {
        return Err(format!("Dosya bulunamadı: {}", clean_rel));
    }
    let fname = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&clean_rel)
        .to_string();

    let mut cfg = load_spaces_cfg();
    let mut raw_tokens: Vec<String> = Vec::new();
    if let Some(list) = spaces {
        for item in list {
            let trimmed = item.trim();
            if !trimmed.is_empty() {
                raw_tokens.push(trimmed.to_string());
            }
        }
    }
    if raw_tokens.is_empty() {
        if let Some(sp) = space {
            let trimmed = sp.trim();
            if !trimmed.is_empty() {
                raw_tokens.push(trimmed.to_string());
            }
        }
    }
    if raw_tokens.is_empty() {
        return Err("Geçerli bir çalışma alanı veya 'all' belirtilmedi".to_string());
    }
    let Some(resolved) = normalize_scope_tokens(&raw_tokens, &cfg, "config") else {
        return Err(format!("Geçersiz çalışma alanı: {}", raw_tokens.join(", ")));
    };
    remove_root_doc_cfg(&fname, &mut cfg);
    if resolved.global {
        cfg.root_doc_spaces
            .insert(fname.clone(), RootDocScopeCfg::Single("all".to_string()));
    } else if resolved.spaces.len() == 1 {
        cfg.root_doc_spaces.insert(
            fname.clone(),
            RootDocScopeCfg::Single(resolved.spaces[0].clone()),
        );
    } else {
        cfg.root_doc_spaces
            .insert(fname.clone(), RootDocScopeCfg::Multiple(resolved.spaces.clone()));
    }
    save_spaces_cfg(&cfg)?;
    Ok(json!({
        "rel": fname,
        "id": format!("note:{}", fname),
        "space": resolved.space,
        "spaces": resolved.spaces,
        "global": resolved.global,
        "scope_source": resolved.source
    }))
}

pub fn create_folder(parent_rel: &str, name: &str) -> Result<Value, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("Klasör adı boş olamaz".to_string());
    }
    let raw_parent = parent_rel.replace('\\', "/").trim_matches('/').to_string();
    let parent_clean = strip_split_prefix(&raw_parent).to_string();
    if parent_clean.is_empty() {
        return Err("Üst kasa/klasör belirtilmedi".to_string());
    }
    let parent_exists = if is_split_vault() {
        split_target_dir(&parent_clean, true)?.is_dir()
            || split_target_dir(&parent_clean, false)?.is_dir()
    } else {
        let pp = safe_path(&parent_clean)?;
        pp.exists() && pp.is_dir()
    };
    if !parent_exists {
        return Err(format!("Üst klasör bulunamadı: {}", parent_clean));
    }
    let slug = slugify(clean_name);
    let mut rel = format!("{}/{}", parent_clean, slug);
    let exists_rel = |r: &str| -> Result<bool, String> {
        if is_split_vault() {
            Ok(split_target_dir(r, true)?.exists() || split_target_dir(r, false)?.exists())
        } else {
            Ok(safe_path(r)?.exists())
        }
    };
    let mut n = 2;
    while exists_rel(&rel)? {
        rel = format!("{}/{}_{}", parent_clean, slug, n);
        n += 1;
    }
    let d = if is_split_vault() {
        let dn = split_target_dir(&rel, true)?;
        let dd = split_target_dir(&rel, false)?;
        fs::create_dir_all(&dn).map_err(|e| e.to_string())?;
        fs::create_dir_all(&dd).map_err(|e| e.to_string())?;
        dn
    } else {
        let dp = safe_path(&rel)?;
        fs::create_dir_all(&dp).map_err(|e| e.to_string())?;
        dp
    };
    let dir_name = d.file_name().and_then(|s| s.to_str()).unwrap_or(&slug).to_string();
    if let Ok(mut guard) = CUSTOM_FOLDERS.lock() {
        guard.insert(
            dir_name,
            FolderMeta {
                label: clean_name.to_string(),
                icon: "📁".to_string(),
                accent: "#e0a458".to_string(),
                tag: "Klasör".to_string(),
                desc: String::new(),
            },
        );
    }
    let mirror = ROOT.join("notes").join(&rel);
    if mirror != d {
        let _ = fs::create_dir_all(&mirror);
    }
    let top_kasa = parent_clean.split('/').next().unwrap_or(&parent_clean).to_string();
    Ok(json!({
        "rel": rel,
        "name": clean_name,
        "kasa": top_kasa
    }))
}

pub fn create_note(kasa: &str, title: &str, content: &str) -> Result<Value, String> {
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return Err("Not başlığı boş olamaz".to_string());
    }
    let raw_kasa = kasa.replace('\\', "/").trim_matches('/').to_string();
    let kasa_clean = match safe_path(&raw_kasa) {
        Ok(p) if p.exists() && p.is_dir() => raw_kasa,
        _ => {
            let parts: Vec<String> = raw_kasa
                .split('/')
                .filter(|s| !s.is_empty())
                .map(slugify)
                .collect();
            if parts.is_empty() {
                slugify(kasa)
            } else {
                parts.join("/")
            }
        }
    };
    let slug = slugify(clean_title);
    let mut rel = format!("{}/{}.md", kasa_clean, slug);
    let mut p = safe_path(&rel)?;
    let mut n = 2;
    while p.exists() {
        rel = format!("{}/{}_{}.md", kasa_clean, slug, n);
        p = safe_path(&rel)?;
        n += 1;
    }
    let body = if content.trim().is_empty() {
        format!(
            "# {}\n\nBuraya notlarını, matematiksel ifadeleri ($f_0 = \\frac{{1}}{{2\\pi\\sqrt{{LC}}}}$) veya devre şemalarını yazabilirsin.\n",
            clean_title
        )
    } else {
        content.trim().to_string()
    };
    let mut note = write_note(&rel, &body)?;
    if let Some(obj) = note.as_object_mut() {
        obj.insert("id".to_string(), json!(format!("note:{}", rel)));
    }
    Ok(note)
}

pub fn delete_note(rel: &str) -> Result<Value, String> {
    let p = safe_path(rel)?;
    if !p.exists() || p.is_dir() {
        return Err(format!("Dosya bulunamadı: {}", rel));
    }
    fs::remove_file(&p).map_err(|e| e.to_string())?;
    let clean = rel.replace('\\', "/").trim_start_matches('/').to_string();
    let mirror = ROOT.join("notes").join(&clean);
    if mirror.exists() && !mirror.is_dir() {
        let _ = fs::remove_file(&mirror);
    }
    let virt = strip_split_prefix(&clean).to_string();
    if !virt.is_empty() && !virt.contains('/') {
        let mut cfg = load_spaces_cfg();
        let mut dirty = remove_root_doc_cfg(&virt, &mut cfg);
        if let Some(list) = cfg.tree_order.get_mut("__root_docs__") {
            let before = list.len();
            list.retain(|n| n != &virt);
            if list.len() != before {
                dirty = true;
            }
        }
        if dirty {
            let _ = save_spaces_cfg(&cfg);
        }
    }
    Ok(json!({ "deleted": rel }))
}

fn clean_rel_str(raw: &str) -> String {
    let s = raw.trim();
    let s = s.strip_prefix("note:").unwrap_or(s);
    s.replace('\\', "/").trim_matches('/').to_string()
}

fn mirror_move_path(old_rel: &str, new_rel: &str) {
    let mirror_root = ROOT.join("notes");
    if mirror_root != *VAULT_DIR {
        let m_src = mirror_root.join(old_rel);
        let m_dst = mirror_root.join(new_rel);
        if m_src.exists() && !m_dst.exists() {
            if let Some(parent) = m_dst.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::rename(&m_src, &m_dst);
        }
    }
}

fn migrate_tree_order_keys(tree_order: &mut HashMap<String, Vec<String>>, old_rel: &str, new_rel: &str) {
    let prefix = format!("{}/", old_rel);
    let mut updated: HashMap<String, Vec<String>> = HashMap::with_capacity(tree_order.len());
    for (k, v) in tree_order.drain() {
        if k == old_rel {
            updated.insert(new_rel.to_string(), v);
        } else if let Some(rest) = k.strip_prefix(&prefix) {
            updated.insert(format!("{}/{}", new_rel, rest), v);
        } else {
            updated.insert(k, v);
        }
    }
    *tree_order = updated;
}

fn sorted_dir_names_rel(
    parent_rel: &str,
    order_names: Option<&Vec<String>>,
    dirs_last: bool,
    only_dirs: bool,
    only_files: bool,
) -> Vec<String> {
    if is_alanlar_vault() && parent_rel.is_empty() {
        let mut items: Vec<(String, bool, ())> = Vec::new();
        let alanlar_root = VAULT_DIR.join(ALANLAR_DIR);
        if let Ok(rd) = fs::read_dir(&alanlar_root) {
            for sp_ent in rd.flatten() {
                let sp_path = sp_ent.path();
                if !sp_path.is_dir() {
                    continue;
                }
                if only_dirs {
                    if let Ok(krd) = fs::read_dir(&sp_path) {
                        for kent in krd.flatten() {
                            let kp = kent.path();
                            let nm = match kp.file_name().and_then(|n| n.to_str()) {
                                Some(s) => s.to_string(),
                                None => continue,
                            };
                            if nm.starts_with('.') || nm == ORTAK_DIR || !kp.is_dir() {
                                continue;
                            }
                            items.push((nm, true, ()));
                        }
                    }
                } else if only_files {
                    let ortak = sp_path.join(ORTAK_DIR);
                    if let Ok(ord) = fs::read_dir(&ortak) {
                        for oent in ord.flatten() {
                            let op = oent.path();
                            let nm = match op.file_name().and_then(|n| n.to_str()) {
                                Some(s) => s.to_string(),
                                None => continue,
                            };
                            if nm.starts_with('.') || !op.is_file() {
                                continue;
                            }
                            items.push((nm, false, ()));
                        }
                    }
                }
            }
        }
        sort_named_items(&mut items, order_names, dirs_last);
        return items.into_iter().map(|(nm, _, _)| nm).collect();
    }
    if !is_split_vault() {
        let dir = if parent_rel.is_empty() {
            VAULT_DIR.clone()
        } else {
            match safe_path(parent_rel) {
                Ok(p) => p,
                Err(_) => return vec![],
            }
        };
        let mut items: Vec<(String, bool, ())> = fs::read_dir(&dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter_map(|p| {
                let nm = p.file_name().and_then(|n| n.to_str())?.to_string();
                if nm.starts_with('.') {
                    return None;
                }
                let is_dir = p.is_dir();
                if only_dirs && !is_dir {
                    return None;
                }
                if only_files && is_dir {
                    return None;
                }
                Some((nm, is_dir, ()))
            })
            .collect();
        sort_named_items(&mut items, order_names, dirs_last);
        return items.into_iter().map(|(nm, _, _)| nm).collect();
    }

    let mut dirs_to_scan = Vec::new();
    let clean_p = strip_split_prefix(parent_rel);
    for bucket in [NOTLAR_DIR, DOKUMAN_DIR] {
        let d = join_rel_parts(&VAULT_DIR.join(bucket), clean_p);
        if d.exists() && d.is_dir() {
            dirs_to_scan.push((d, false));
        }
    }
    if clean_p.is_empty() {
        dirs_to_scan.push((VAULT_DIR.clone(), true));
    }

    let mut by_name: HashMap<String, bool> = HashMap::new();
    for (dir, skip_buckets) in dirs_to_scan {
        if let Ok(rd) = fs::read_dir(&dir) {
            for ent in rd.flatten() {
                let p = ent.path();
                let nm = match p.file_name().and_then(|n| n.to_str()) {
                    Some(s) => s.to_string(),
                    None => continue,
                };
                if nm.starts_with('.') {
                    continue;
                }
                if skip_buckets && (nm == NOTLAR_DIR || nm == DOKUMAN_DIR) {
                    continue;
                }
                let is_dir = p.is_dir();
                if only_dirs && !is_dir {
                    continue;
                }
                if only_files && is_dir {
                    continue;
                }
                by_name
                    .entry(nm)
                    .and_modify(|prev| *prev = *prev || is_dir)
                    .or_insert(is_dir);
            }
        }
    }
    let mut items: Vec<(String, bool, ())> = by_name
        .into_iter()
        .map(|(nm, is_dir)| (nm, is_dir, ()))
        .collect();
    sort_named_items(&mut items, order_names, dirs_last);
    items.into_iter().map(|(nm, _, _)| nm).collect()
}

fn check_target_dir_exists(parent_rel: &str) -> bool {
    if parent_rel.is_empty() {
        return true;
    }
    if is_split_vault() {
        let clean = strip_split_prefix(parent_rel);
        for bucket in [NOTLAR_DIR, DOKUMAN_DIR] {
            let d = join_rel_parts(&VAULT_DIR.join(bucket), clean);
            if d.exists() && d.is_dir() {
                return true;
            }
        }
        false
    } else {
        safe_path(parent_rel)
            .map(|p| p.exists() && p.is_dir())
            .unwrap_or(false)
    }
}

fn perform_vault_move(
    clean_src: &str,
    src: &Path,
    src_name: &str,
    src_is_dir: bool,
    new_parent_rel: &str,
) -> Result<String, String> {
    let new_rel = if new_parent_rel.is_empty() {
        src_name.to_string()
    } else {
        format!("{}/{}", new_parent_rel, src_name)
    };
    if is_split_vault() {
        if src_is_dir {
            let clean_old = strip_split_prefix(clean_src);
            let mut moved_any = false;
            let pairs = [
                (
                    join_rel_parts(&VAULT_DIR.join(NOTLAR_DIR), clean_old),
                    join_rel_parts(&VAULT_DIR.join(NOTLAR_DIR), &new_rel),
                ),
                (
                    join_rel_parts(&VAULT_DIR.join(DOKUMAN_DIR), clean_old),
                    join_rel_parts(&VAULT_DIR.join(DOKUMAN_DIR), &new_rel),
                ),
            ];
            for (s, d) in &pairs {
                if s.exists() && d.exists() {
                    return Err(format!("Hedef klasörde '{}' zaten mevcut", src_name));
                }
            }
            for (s, d) in &pairs {
                if s.exists() {
                    if let Some(p) = d.parent() {
                        fs::create_dir_all(p).map_err(|e| format!("Taşıma hatası: {}", e))?;
                    }
                    fs::rename(s, d).map_err(|e| format!("Taşıma hatası: {}", e))?;
                    moved_any = true;
                }
            }
            if !moved_any {
                return Err(format!("Öğe bulunamadı: {}", clean_src));
            }
        } else {
            let for_md = src_name.to_lowercase().ends_with(".md");
            let dst_dir = split_target_dir(new_parent_rel, for_md)?;
            fs::create_dir_all(&dst_dir).map_err(|e| format!("Taşıma hatası: {}", e))?;
            let dst = dst_dir.join(src_name);
            if dst.exists() {
                return Err(format!("Hedef klasörde '{}' zaten mevcut", src_name));
            }
            fs::rename(src, &dst).map_err(|e| format!("Taşıma hatası: {}", e))?;
        }
    } else {
        let dst_dir = if new_parent_rel.is_empty() {
            VAULT_DIR.clone()
        } else {
            safe_path(new_parent_rel)?
        };
        let dst = dst_dir.join(src_name);
        if dst.exists() {
            return Err(format!("Hedef klasörde '{}' zaten mevcut", src_name));
        }
        fs::rename(src, &dst).map_err(|e| format!("Taşıma hatası: {}", e))?;
    }
    Ok(new_rel)
}

pub fn rename_item(rel: &str, new_name_raw: &str) -> Result<Value, String> {
    let clean_src = strip_alanlar_prefix(strip_split_prefix(&clean_rel_str(rel)));
    if clean_src.is_empty() {
        return Err("Yeniden adlandırılacak dosya belirtilmedi".to_string());
    }
    let src = safe_path(&clean_src)?;
    if !src.exists() {
        return Err(format!("Dosya bulunamadı: {}", clean_src));
    }
    if src.is_dir() {
        return Err("Klasör yeniden adlandırma bu uçtan desteklenmiyor".to_string());
    }
    let old_name = src
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Geçersiz dosya adı".to_string())?
        .to_string();
    let old_ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{}", e))
        .unwrap_or_default();

    let trimmed = new_name_raw.trim().trim_end_matches('.');
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return Err("Dosya adı boş olamaz".to_string());
    }
    if trimmed
        .chars()
        .any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control())
    {
        return Err("Dosya adında geçersiz karakter var ( / \\ : * ? \" < > | )".to_string());
    }

    let final_name = if !old_ext.is_empty()
        && !trimmed.to_lowercase().ends_with(&old_ext.to_lowercase())
    {
        format!("{}{}", trimmed, old_ext)
    } else {
        trimmed.to_string()
    };

    let new_stem = Path::new(&final_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&final_name)
        .to_string();

    if final_name == old_name {
        return Ok(json!({
            "old_rel": clean_src,
            "new_rel": clean_src,
            "old_name": old_name,
            "new_name": final_name,
            "title": new_stem,
            "renamed": false,
            "unchanged": true
        }));
    }

    let parent_dir = src
        .parent()
        .ok_or_else(|| "Üst klasör çözülemedi".to_string())?;
    let dst = parent_dir.join(&final_name);
    let same_ci = old_name.to_lowercase() == final_name.to_lowercase();
    if !same_ci && dst.exists() {
        return Err(format!("Bu klasörde '{}' zaten mevcut", final_name));
    }

    if same_ci {
        let tmp = parent_dir.join(format!(
            ".agydesk_ren_{}_{}",
            std::process::id(),
            final_name
        ));
        fs::rename(&src, &tmp).map_err(|e| format!("Yeniden adlandırma hatası: {}", e))?;
        if let Err(e) = fs::rename(&tmp, &dst) {
            let _ = fs::rename(&tmp, &src);
            return Err(format!("Yeniden adlandırma hatası: {}", e));
        }
    } else {
        fs::rename(&src, &dst).map_err(|e| format!("Yeniden adlandırma hatası: {}", e))?;
    }

    let parent_rel = clean_src
        .rsplit_once('/')
        .map(|(p, _)| p.to_string())
        .unwrap_or_default();
    let new_rel = if parent_rel.is_empty() {
        final_name.clone()
    } else {
        format!("{}/{}", parent_rel, final_name)
    };

    mirror_move_path(&clean_src, &new_rel);

    let mut cfg = load_spaces_cfg();
    let parent_key = if parent_rel.is_empty() {
        "__root_docs__".to_string()
    } else {
        parent_rel.clone()
    };
    if let Some(list) = cfg.tree_order.get_mut(&parent_key) {
        for item in list.iter_mut() {
            if item == &old_name {
                *item = final_name.clone();
            }
        }
    }
    if parent_rel.is_empty() {
        if let Some(scope) = cfg.root_doc_spaces.remove(&old_name) {
            cfg.root_doc_spaces.insert(final_name.clone(), scope);
        }
    }
    let _ = save_spaces_cfg(&cfg);

    Ok(json!({
        "old_rel": clean_src,
        "new_rel": new_rel,
        "old_name": old_name,
        "new_name": final_name,
        "title": new_stem,
        "renamed": true
    }))
}

pub fn move_item(src_rel: &str, target_rel: &str, position: &str) -> Result<Value, String> {
    let clean_src = strip_split_prefix(&clean_rel_str(src_rel)).to_string();
    let clean_target = strip_split_prefix(&clean_rel_str(target_rel)).to_string();
    let pos = if position.trim().is_empty() {
        "into".to_string()
    } else {
        position.trim().to_lowercase()
    };
    if pos != "into" && pos != "before" && pos != "after" {
        return Err("Geçersiz konum (into, before, after bekleniyor)".to_string());
    }
    if clean_src.is_empty() {
        return Err("Taşınacak öğe belirtilmedi".to_string());
    }
    let src = safe_path(&clean_src)?;
    if !src.exists() {
        return Err(format!("Öğe bulunamadı: {}", clean_src));
    }
    let src_is_dir = src.is_dir();
    let src_is_root_kasa = src_is_dir && !clean_src.contains('/');
    let src_name = src
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Geçersiz dosya adı".to_string())?
        .to_string();
    let old_parent_rel = clean_src
        .rsplit_once('/')
        .map(|(p, _)| p.to_string())
        .unwrap_or_default();

    let mut cfg = load_spaces_cfg();

    if pos == "into" {
        if src_is_root_kasa {
            return Err("Çalışma kasası başka bir klasörün içine taşınamaz".to_string());
        }
        let target_root_space: Option<String> = clean_target
            .strip_prefix("_root_docs:")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let is_root_target =
            clean_target.is_empty() || clean_target == "_root_docs" || target_root_space.is_some();
        let new_parent_rel = if is_root_target {
            String::new()
        } else {
            clean_target.clone()
        };
        if !check_target_dir_exists(&new_parent_rel) {
            return Err(format!("Hedef klasör bulunamadı: {}", clean_target));
        }
        if src_is_dir && (new_parent_rel == clean_src || new_parent_rel.starts_with(&format!("{}/", clean_src))) {
            return Err("Klasör kendi içine veya alt klasörüne taşınamaz".to_string());
        }
        if old_parent_rel == new_parent_rel {
            if is_root_target && old_parent_rel.is_empty() {
                if let Some(ref sp_tok) = target_root_space {
                    if let Some(sp_id) = match_space_token(sp_tok, &cfg) {
                        remove_root_doc_cfg(&src_name, &mut cfg);
                        cfg.root_doc_spaces
                            .insert(src_name.clone(), RootDocScopeCfg::Single(sp_id.clone()));
                        save_spaces_cfg(&cfg)?;
                        return Ok(json!({
                            "old_rel": clean_src,
                            "new_rel": clean_src,
                            "is_dir": false,
                            "kasa": "",
                            "space": sp_id,
                            "moved": false,
                            "reordered": true,
                            "scope_updated": true
                        }));
                    }
                } else if clean_target == "_root_docs" {
                    let cur = resolve_root_doc_scope(&src_name, "", &cfg);
                    if !cur.global {
                        remove_root_doc_cfg(&src_name, &mut cfg);
                        cfg.root_doc_spaces
                            .insert(src_name.clone(), RootDocScopeCfg::Single("all".to_string()));
                        save_spaces_cfg(&cfg)?;
                        return Ok(json!({
                            "old_rel": clean_src,
                            "new_rel": clean_src,
                            "is_dir": false,
                            "kasa": "",
                            "space": "all",
                            "moved": false,
                            "reordered": true,
                            "scope_updated": true
                        }));
                    }
                }
            }
            let kasa = clean_src
                .split_once('/')
                .map(|(k, _)| k.to_string())
                .unwrap_or_default();
            return Ok(json!({
                "old_rel": clean_src,
                "new_rel": clean_src,
                "is_dir": src_is_dir,
                "kasa": kasa,
                "moved": false,
                "reordered": false,
                "already_here": true
            }));
        }
        let new_rel = perform_vault_move(&clean_src, &src, &src_name, src_is_dir, &new_parent_rel)?;
        mirror_move_path(&clean_src, &new_rel);

        let old_key = if old_parent_rel.is_empty() {
            "__root_docs__".to_string()
        } else {
            old_parent_rel.clone()
        };
        if let Some(list) = cfg.tree_order.get_mut(&old_key) {
            list.retain(|n| n != &src_name);
        }
        let new_key = if new_parent_rel.is_empty() {
            "__root_docs__".to_string()
        } else {
            new_parent_rel.clone()
        };
        if let Some(list) = cfg.tree_order.get_mut(&new_key) {
            if !list.contains(&src_name) {
                list.push(src_name.clone());
            }
        }
        if old_parent_rel.is_empty() && !new_parent_rel.is_empty() {
            remove_root_doc_cfg(&src_name, &mut cfg);
        } else if !old_parent_rel.is_empty() && new_parent_rel.is_empty() {
            if let Some(sp_id) = target_root_space
                .as_deref()
                .and_then(|tok| match_space_token(tok, &cfg))
            {
                remove_root_doc_cfg(&src_name, &mut cfg);
                cfg.root_doc_spaces
                    .insert(src_name.clone(), RootDocScopeCfg::Single(sp_id));
            } else if lookup_root_doc_cfg(&src_name, &cfg).is_none() {
                let old_kasa = old_parent_rel.split('/').next().unwrap_or("");
                if !old_kasa.is_empty() {
                    let inherited = resolve_kasa_space(old_kasa, &cfg);
                    cfg.root_doc_spaces
                        .insert(src_name.clone(), RootDocScopeCfg::Single(inherited));
                }
            }
        }
        if src_is_dir {
            migrate_tree_order_keys(&mut cfg.tree_order, &clean_src, &new_rel);
        }
        save_spaces_cfg(&cfg)?;
        let kasa = new_rel
            .split_once('/')
            .map(|(k, _)| k.to_string())
            .unwrap_or_default();
        return Ok(json!({
            "old_rel": clean_src,
            "new_rel": new_rel,
            "is_dir": src_is_dir,
            "kasa": kasa,
            "moved": true,
            "reordered": false
        }));
    }

    // pos == "before" || pos == "after"
    if clean_target.is_empty() {
        return Err("Hedef öğe belirtilmedi".to_string());
    }
    if clean_src == clean_target {
        let kasa = clean_src
            .split_once('/')
            .map(|(k, _)| k.to_string())
            .unwrap_or_default();
        return Ok(json!({
            "old_rel": clean_src,
            "new_rel": clean_src,
            "is_dir": src_is_dir,
            "kasa": kasa,
            "moved": false,
            "reordered": false
        }));
    }
    let ref_path = safe_path(&clean_target)?;
    if !ref_path.exists() {
        return Err(format!("Hedef öğe bulunamadı: {}", clean_target));
    }
    let ref_name = ref_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Geçersiz hedef adı".to_string())?
        .to_string();

    if src_is_root_kasa {
        if clean_target.contains('/') || !ref_path.is_dir() {
            return Err("Çalışma kasası yalnızca başka bir kasa ile sıralanabilir".to_string());
        }
        let src_sp = resolve_kasa_space(&clean_src, &cfg);
        let ref_sp = resolve_kasa_space(&clean_target, &cfg);
        if src_sp != ref_sp {
            cfg.assignments.insert(clean_src.clone(), ref_sp);
        }
        let mut names = sorted_dir_names_rel(
            "",
            cfg.tree_order.get("__kasas__"),
            false,
            true,
            false,
        );
        names.retain(|n| n != &clean_src);
        let ref_idx = names
            .iter()
            .position(|n| n == &ref_name)
            .unwrap_or(names.len());
        let ins_idx = if pos == "before" {
            ref_idx
        } else {
            (ref_idx + 1).min(names.len())
        };
        names.insert(ins_idx, clean_src.clone());
        cfg.tree_order.insert("__kasas__".to_string(), names);
        save_spaces_cfg(&cfg)?;
        return Ok(json!({
            "old_rel": clean_src,
            "new_rel": clean_src,
            "is_dir": true,
            "kasa": clean_src,
            "moved": false,
            "reordered": true
        }));
    }

    if !clean_target.contains('/') {
        if !ref_path.is_file() {
            return Err("Dosya veya klasör bir kasanın yerine konulamaz; kasanın içine bırakın".to_string());
        }
        let mut moved = false;
        let mut new_rel = clean_src.clone();
        if !old_parent_rel.is_empty() {
            if src_is_dir {
                return Err("Klasör kök belge alanına taşınamaz".to_string());
            }
            new_rel = perform_vault_move(&clean_src, &src, &src_name, false, "")?;
            mirror_move_path(&clean_src, &new_rel);
            if let Some(list) = cfg.tree_order.get_mut(&old_parent_rel) {
                list.retain(|n| n != &src_name);
            }
            if lookup_root_doc_cfg(&src_name, &cfg).is_none() {
                let old_kasa = old_parent_rel.split('/').next().unwrap_or("");
                if !old_kasa.is_empty() {
                    let inherited = resolve_kasa_space(old_kasa, &cfg);
                    cfg.root_doc_spaces
                        .insert(src_name.clone(), RootDocScopeCfg::Single(inherited));
                }
            }
            moved = true;
        }
        let mut names = sorted_dir_names_rel(
            "",
            cfg.tree_order.get("__root_docs__"),
            false,
            false,
            true,
        );
        names.retain(|n| n != &src_name);
        let ref_idx = names
            .iter()
            .position(|n| n == &ref_name)
            .unwrap_or(names.len());
        let ins_idx = if pos == "before" {
            ref_idx
        } else {
            (ref_idx + 1).min(names.len())
        };
        names.insert(ins_idx, src_name);
        cfg.tree_order.insert("__root_docs__".to_string(), names);
        save_spaces_cfg(&cfg)?;
        return Ok(json!({
            "old_rel": clean_src,
            "new_rel": new_rel,
            "is_dir": false,
            "kasa": "",
            "moved": moved,
            "reordered": true
        }));
    }

    let target_parent_rel = clean_target
        .rsplit_once('/')
        .map(|(p, _)| p.to_string())
        .unwrap_or_default();
    let mut moved = false;
    let mut new_rel = clean_src.clone();

    if old_parent_rel != target_parent_rel {
        if src_is_dir
            && (target_parent_rel == clean_src
                || target_parent_rel.starts_with(&format!("{}/", clean_src)))
        {
            return Err("Klasör kendi içine veya alt klasörüne taşınamaz".to_string());
        }
        new_rel = perform_vault_move(&clean_src, &src, &src_name, src_is_dir, &target_parent_rel)?;
        mirror_move_path(&clean_src, &new_rel);
        let old_key = if old_parent_rel.is_empty() {
            "__root_docs__".to_string()
        } else {
            old_parent_rel.clone()
        };
        if let Some(list) = cfg.tree_order.get_mut(&old_key) {
            list.retain(|n| n != &src_name);
        }
        if old_parent_rel.is_empty() {
            remove_root_doc_cfg(&src_name, &mut cfg);
        }
        if src_is_dir {
            migrate_tree_order_keys(&mut cfg.tree_order, &clean_src, &new_rel);
        }
        moved = true;
    }

    let mut names = sorted_dir_names_rel(
        &target_parent_rel,
        cfg.tree_order.get(&target_parent_rel),
        true,
        false,
        false,
    );
    names.retain(|n| n != &src_name);
    let ref_idx = names
        .iter()
        .position(|n| n == &ref_name)
        .unwrap_or(names.len());
    let ins_idx = if pos == "before" {
        ref_idx
    } else {
        (ref_idx + 1).min(names.len())
    };
    names.insert(ins_idx, src_name);
    cfg.tree_order.insert(target_parent_rel, names);
    save_spaces_cfg(&cfg)?;
    let kasa = new_rel
        .split_once('/')
        .map(|(k, _)| k.to_string())
        .unwrap_or_default();
    Ok(json!({
        "old_rel": clean_src,
        "new_rel": new_rel,
        "is_dir": src_is_dir,
        "kasa": kasa,
        "moved": moved,
        "reordered": true
    }))
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub fn docx_to_html(rel: &str) -> Result<Value, String> {
    let p = resolve_preview_path(rel)?;
    if !p.exists() {
        return Err(format!("Dosya bulunamadı: {}", rel));
    }
    let ext = ext_lower(&p);
    let fname = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    if ext == ".doc" {
        return Ok(json!({
            "rel": rel,
            "title": fname,
            "is_legacy_doc": true,
            "html": "<p>Eski ikili .doc formatı doğrudan XML olarak okunamıyor. 'Tam Görünüm (RAM PDF)' ile açılıyor…</p>"
        }));
    }
    let file = fs::File::open(&p).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    let mut doc_xml = String::new();
    if let Ok(mut entry) = archive.by_name("word/document.xml") {
        let _ = entry.read_to_string(&mut doc_xml);
    }
    if doc_xml.is_empty() {
        return Ok(json!({
            "rel": rel,
            "title": fname,
            "html": "<p>(Boş belge)</p>"
        }));
    }

    let mut reader = Reader::from_str(&doc_xml);
    reader.trim_text(false);
    let mut out: Vec<String> = Vec::new();
    let mut in_p = false;
    let mut in_r = false;
    let mut in_t = false;
    let mut in_tbl = false;
    let mut in_tc = false;
    let mut run_bold = false;
    let mut run_italic = false;
    let mut p_heading: u8 = 0;
    let mut cur_p = String::new();
    let mut cur_r_txt = String::new();
    let mut cur_cell = String::new();
    let mut cur_row: Vec<String> = Vec::new();
    let mut cur_table: Vec<Vec<String>> = Vec::new();

    let flush_run = |cur_p: &mut String, cur_r_txt: &mut String, bold: bool, italic: bool| {
        if cur_r_txt.is_empty() {
            return;
        }
        let esc = html_escape(cur_r_txt);
        if bold && italic {
            cur_p.push_str(&format!("<b><i>{}</i></b>", esc));
        } else if bold {
            cur_p.push_str(&format!("<b>{}</b>", esc));
        } else if italic {
            cur_p.push_str(&format!("<i>{}</i>", esc));
        } else {
            cur_p.push_str(&esc);
        }
        cur_r_txt.clear();
    };

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name();
                match name.as_ref() {
                    b"tbl" => {
                        in_tbl = true;
                        cur_table.clear();
                    }
                    b"tr" if in_tbl => {
                        cur_row.clear();
                    }
                    b"tc" if in_tbl => {
                        in_tc = true;
                        cur_cell.clear();
                    }
                    b"p" => {
                        in_p = true;
                        p_heading = 0;
                        cur_p.clear();
                    }
                    b"r" if in_p => {
                        in_r = true;
                        run_bold = false;
                        run_italic = false;
                        cur_r_txt.clear();
                    }
                    b"t" if in_p => {
                        in_t = true;
                    }
                    b"b" if in_r => {
                        run_bold = true;
                    }
                    b"i" if in_r => {
                        run_italic = true;
                    }
                    b"pStyle" if in_p => {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"val" {
                                if let Ok(v) = attr.unescape_value() {
                                    let vl = v.to_ascii_lowercase();
                                    if vl.contains("heading1") || vl == "title" || vl.contains("baslik1") {
                                        p_heading = 1;
                                    } else if vl.contains("heading2") || vl.contains("subtitle") || vl.contains("baslik2") {
                                        p_heading = 2;
                                    } else if vl.contains("heading") || vl.contains("baslik") {
                                        p_heading = 3;
                                    }
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let name = e.local_name();
                match name.as_ref() {
                    b"b" if in_r => {
                        let mut off = false;
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"val" {
                                if let Ok(v) = attr.unescape_value() {
                                    if v == "0" || v.eq_ignore_ascii_case("false") {
                                        off = true;
                                    }
                                }
                            }
                        }
                        if !off {
                            run_bold = true;
                        }
                    }
                    b"i" if in_r => {
                        let mut off = false;
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"val" {
                                if let Ok(v) = attr.unescape_value() {
                                    if v == "0" || v.eq_ignore_ascii_case("false") {
                                        off = true;
                                    }
                                }
                            }
                        }
                        if !off {
                            run_italic = true;
                        }
                    }
                    b"br" if in_p => {
                        flush_run(&mut cur_p, &mut cur_r_txt, run_bold, run_italic);
                        cur_p.push_str("<br>");
                    }
                    b"pStyle" if in_p => {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"val" {
                                if let Ok(v) = attr.unescape_value() {
                                    let vl = v.to_ascii_lowercase();
                                    if vl.contains("heading1") || vl == "title" || vl.contains("baslik1") {
                                        p_heading = 1;
                                    } else if vl.contains("heading2") || vl.contains("subtitle") || vl.contains("baslik2") {
                                        p_heading = 2;
                                    } else if vl.contains("heading") || vl.contains("baslik") {
                                        p_heading = 3;
                                    }
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Text(e)) => {
                if in_t {
                    if let Ok(txt) = e.unescape() {
                        if in_r {
                            cur_r_txt.push_str(&txt);
                        } else {
                            cur_p.push_str(&html_escape(&txt));
                        }
                    }
                }
            }
            Ok(Event::End(e)) => {
                let name = e.local_name();
                match name.as_ref() {
                    b"t" => {
                        in_t = false;
                    }
                    b"r" => {
                        flush_run(&mut cur_p, &mut cur_r_txt, run_bold, run_italic);
                        in_r = false;
                        run_bold = false;
                        run_italic = false;
                    }
                    b"p" => {
                        flush_run(&mut cur_p, &mut cur_r_txt, run_bold, run_italic);
                        in_p = false;
                        let trimmed = cur_p.trim();
                        if !trimmed.is_empty() {
                            if in_tc {
                                if !cur_cell.is_empty() {
                                    cur_cell.push_str("<br>");
                                }
                                cur_cell.push_str(trimmed);
                            } else {
                                let block = match p_heading {
                                    1 => format!("<h1>{}</h1>", trimmed),
                                    2 => format!("<h2>{}</h2>", trimmed),
                                    3 => format!("<h3>{}</h3>", trimmed),
                                    _ => format!("<p>{}</p>", trimmed),
                                };
                                out.push(block);
                            }
                        }
                        cur_p.clear();
                    }
                    b"tc" if in_tbl => {
                        in_tc = false;
                        cur_row.push(cur_cell.clone());
                        cur_cell.clear();
                    }
                    b"tr" if in_tbl => {
                        if !cur_row.is_empty() {
                            cur_table.push(cur_row.clone());
                            cur_row.clear();
                        }
                    }
                    b"tbl" => {
                        in_tbl = false;
                        if !cur_table.is_empty() {
                            let mut thtml = String::from("<table class=\"docx-tbl\">");
                            for (ri, row) in cur_table.iter().enumerate() {
                                thtml.push_str("<tr>");
                                let tag = if ri == 0 { "th" } else { "td" };
                                for cell in row {
                                    thtml.push_str(&format!("<{t}>{c}</{t}>", t = tag, c = cell));
                                }
                                thtml.push_str("</tr>");
                            }
                            thtml.push_str("</table>");
                            out.push(thtml);
                            cur_table.clear();
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    let html_str = if out.is_empty() {
        "<p>(Metin içeriği bulunamadı)</p>".to_string()
    } else {
        out.join("\n")
    };
    Ok(json!({
        "rel": rel,
        "title": fname,
        "html": html_str
    }))
}

pub fn docx_to_pdf_bytes(rel: &str) -> Result<Vec<u8>, String> {
    let p = resolve_preview_path(rel)?;
    if !p.exists() {
        return Err(format!("Dosya bulunamadı: {}", rel));
    }
    let ext = ext_lower(&p);
    if ext != ".doc" && ext != ".docx" {
        return Err("Desteklenmeyen Word formatı".to_string());
    }
    let cache_key = format!("docx:{}", p.to_string_lossy().to_lowercase());
    let mtime = fs::metadata(&p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    if let Ok(mut guard) = pptx_cache().lock() {
        if let Some(entry) = guard.get_mut(&cache_key) {
            if entry.mtime == mtime {
                entry.last_used = PPTX_USE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                return Ok(entry.bytes.clone());
            }
        }
    }

    let _conv_guard = PPTX_CONV_LOCK
        .get_or_init(|| std::sync::Mutex::new(()))
        .lock()
        .map_err(|e| e.to_string())?;

    if let Ok(mut guard) = pptx_cache().lock() {
        if let Some(entry) = guard.get_mut(&cache_key) {
            if entry.mtime == mtime {
                entry.last_used = PPTX_USE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                return Ok(entry.bytes.clone());
            }
        }
    }

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let temp_dir = std::env::temp_dir();
    let temp_pdf = temp_dir.join(format!("agydesk_docx_{}.pdf", stamp));
    let in_str = p.to_string_lossy().to_string();
    let out_str = temp_pdf.to_string_lossy().to_string();

    let ps_script = format!(
        "$ErrorActionPreference='Stop'; \
         $inF='{in_esc}'; $outF='{out_esc}'; \
         $wd=[Activator]::CreateInstance([Type]::GetTypeFromProgID('Word.Application')); \
         try {{ \
           $wd.Visible = $false; \
           $doc = $wd.Documents.Open($inF, $false, $true); \
           try {{ \
             $doc.SaveAs2($outF, 17); \
           }} finally {{ \
             try {{ $doc.Close($false) }} catch {{}} \
           }} \
         }} finally {{ \
           try {{ $wd.Quit($false) }} catch {{}} \
         }}",
        in_esc = in_str.replace('\'', "''"),
        out_esc = out_str.replace('\'', "''")
    );

    let ps_res = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    let mut converted = ps_res
        .as_ref()
        .map(|o| o.status.success() && temp_pdf.exists())
        .unwrap_or(false);

    if !converted {
        let _ = std::fs::remove_file(&temp_pdf);
        let lo_dir = temp_dir.join(format!("agydesk_lo_docx_{}", stamp));
        let _ = fs::create_dir_all(&lo_dir);
        if let Ok(lo_out) = std::process::Command::new("soffice")
            .args([
                "--headless",
                "--convert-to",
                "pdf",
                "--outdir",
                &lo_dir.to_string_lossy(),
                &in_str,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if lo_out.status.success() {
                if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                    let cand = lo_dir.join(format!("{}.pdf", stem));
                    if cand.exists() && fs::rename(&cand, &temp_pdf).is_ok() {
                        converted = true;
                    }
                }
            }
        }
        let _ = fs::remove_dir_all(&lo_dir);
    }

    if !converted || !temp_pdf.exists() {
        let _ = fs::remove_file(&temp_pdf);
        let err_detail = ps_res
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stderr).trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Microsoft Word veya LibreOffice bulunamadı".to_string());
        return Err(format!("Word belgesi PDF'e dönüştürülemedi: {}", err_detail));
    }

    let bytes = fs::read(&temp_pdf);
    let _ = fs::remove_file(&temp_pdf);
    let bytes = bytes.map_err(|e| format!("Geçici PDF okunamadı: {}", e))?;

    if let Ok(mut guard) = pptx_cache().lock() {
        if guard.len() >= 4 {
            if let Some(oldest_k) = guard
                .iter()
                .min_by_key(|(_, v)| v.last_used)
                .map(|(k, _)| k.clone())
            {
                guard.remove(&oldest_k);
            }
        }
        guard.insert(
            cache_key,
            CachedPptxPdf {
                mtime,
                last_used: PPTX_USE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
                bytes: bytes.clone(),
            },
        );
    }
    Ok(bytes)
}

pub fn evict_docx_pdf(rel: &str) {
    if let Ok(p) = resolve_preview_path(rel) {
        let key = format!("docx:{}", p.to_string_lossy().to_lowercase());
        if let Ok(mut guard) = pptx_cache().lock() {
            guard.remove(&key);
        }
    }
    evict_pptx_pdf(rel);
}

fn b64_encode(data: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((data.len() + 2) / 3) * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = if chunk.len() > 1 { chunk[1] as usize } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as usize } else { 0 };
        out.push(T[b0 >> 2] as char);
        out.push(T[((b0 & 3) << 4) | (b1 >> 4)] as char);
        out.push(if chunk.len() > 1 { T[((b1 & 15) << 2) | (b2 >> 6)] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[b2 & 63] as char } else { '=' });
    }
    out
}

#[derive(Clone)]
struct CachedPptxPdf {
    mtime: u64,
    last_used: u64,
    bytes: Vec<u8>,
}

static PPTX_PDF_CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, CachedPptxPdf>>> =
    std::sync::OnceLock::new();
static PPTX_CONV_LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();
static PPTX_USE_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

fn pptx_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, CachedPptxPdf>> {
    PPTX_PDF_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

pub fn evict_pptx_pdf(rel: &str) {
    if let Ok(mut guard) = pptx_cache().lock() {
        guard.remove(rel);
    }
}

pub fn pptx_to_pdf_bytes(rel: &str) -> Result<Vec<u8>, String> {
    let p = resolve_preview_path(rel)?;
    if !p.exists() {
        return Err(format!("Dosya bulunamadı: {}", rel));
    }
    let ext = ext_lower(&p);
    if ext != ".ppt" && ext != ".pptx" && ext != ".ppsx" {
        return Err("Desteklenmeyen sunum formatı".to_string());
    }
    let mtime = fs::metadata(&p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    {
        if let Ok(mut guard) = pptx_cache().lock() {
            if let Some(entry) = guard.get_mut(rel) {
                if entry.mtime == mtime {
                    entry.last_used = PPTX_USE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    return Ok(entry.bytes.clone());
                }
            }
        }
    }

    let _conv_guard = PPTX_CONV_LOCK
        .get_or_init(|| std::sync::Mutex::new(()))
        .lock()
        .map_err(|e| e.to_string())?;

    // Double-check after acquiring lock
    if let Ok(mut guard) = pptx_cache().lock() {
        if let Some(entry) = guard.get_mut(rel) {
            if entry.mtime == mtime {
                entry.last_used = PPTX_USE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                return Ok(entry.bytes.clone());
            }
        }
    }

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let temp_dir = std::env::temp_dir();
    let temp_pdf = temp_dir.join(format!("agydesk_pptx_{}.pdf", stamp));
    let in_str = p.to_string_lossy().to_string();
    let out_str = temp_pdf.to_string_lossy().to_string();

    let ps_script = format!(
        "$ErrorActionPreference='Stop'; \
         $inF='{in_esc}'; $outF='{out_esc}'; \
         $pp=[Activator]::CreateInstance([Type]::GetTypeFromProgID('PowerPoint.Application')); \
         try {{ \
           $t=$pp.GetType(); \
           $cols=$t.InvokeMember('Presentations',[System.Reflection.BindingFlags]::GetProperty,$null,$pp,$null); \
           $pres=$cols.GetType().InvokeMember('Open',[System.Reflection.BindingFlags]::InvokeMethod,$null,$cols,@($inF,$true,$false,$false)); \
           try {{ \
             $pres.GetType().InvokeMember('SaveAs',[System.Reflection.BindingFlags]::InvokeMethod,$null,$pres,@($outF,32)); \
           }} finally {{ \
             try {{ $pres.GetType().InvokeMember('Close',[System.Reflection.BindingFlags]::InvokeMethod,$null,$pres,$null) }} catch {{}} \
           }} \
         }} finally {{ \
           try {{ $pp.GetType().InvokeMember('Quit',[System.Reflection.BindingFlags]::InvokeMethod,$null,$pp,$null) }} catch {{}} \
         }}",
        in_esc = in_str.replace('\'', "''"),
        out_esc = out_str.replace('\'', "''")
    );

    let ps_res = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    let mut converted = ps_res
        .as_ref()
        .map(|o| o.status.success() && temp_pdf.exists())
        .unwrap_or(false);

    if !converted {
        // Fallback: LibreOffice headless
        let _ = std::fs::remove_file(&temp_pdf);
        let lo_dir = temp_dir.join(format!("agydesk_lo_{}", stamp));
        let _ = fs::create_dir_all(&lo_dir);
        if let Ok(lo_out) = std::process::Command::new("soffice")
            .args([
                "--headless",
                "--convert-to",
                "pdf",
                "--outdir",
                &lo_dir.to_string_lossy(),
                &in_str,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if lo_out.status.success() {
                if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                    let cand = lo_dir.join(format!("{}.pdf", stem));
                    if cand.exists() && fs::rename(&cand, &temp_pdf).is_ok() {
                        converted = true;
                    }
                }
            }
        }
        let _ = fs::remove_dir_all(&lo_dir);
    }

    if !converted || !temp_pdf.exists() {
        let _ = fs::remove_file(&temp_pdf);
        let err_detail = ps_res
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stderr).trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "PowerPoint veya LibreOffice bulunamadı".to_string());
        return Err(format!("Sunum PDF'e dönüştürülemedi: {}", err_detail));
    }

    let bytes = fs::read(&temp_pdf);
    let _ = fs::remove_file(&temp_pdf);
    let bytes = bytes.map_err(|e| format!("Geçici PDF okunamadı: {}", e))?;

    if let Ok(mut guard) = pptx_cache().lock() {
        while guard.len() >= 6 {
            if let Some(oldest_k) = guard
                .iter()
                .min_by_key(|(_, v)| v.last_used)
                .map(|(k, _)| k.clone())
            {
                guard.remove(&oldest_k);
            } else {
                break;
            }
        }
        guard.insert(
            rel.to_string(),
            CachedPptxPdf {
                mtime,
                last_used: PPTX_USE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
                bytes: bytes.clone(),
            },
        );
    }

    Ok(bytes)
}

pub fn xlsx_to_pdf_bytes(rel: &str) -> Result<Vec<u8>, String> {
    let p = resolve_preview_path(rel)?;
    if !p.exists() {
        return Err(format!("Dosya bulunamadı: {}", rel));
    }
    let ext = ext_lower(&p);
    if ext != ".xls" && ext != ".xlsx" && ext != ".xlsm" && ext != ".csv" {
        return Err("Desteklenmeyen tablo formatı".to_string());
    }
    let mtime = fs::metadata(&p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    if let Ok(mut guard) = pptx_cache().lock() {
        if let Some(entry) = guard.get_mut(rel) {
            if entry.mtime == mtime {
                entry.last_used = PPTX_USE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                return Ok(entry.bytes.clone());
            }
        }
    }

    let _conv_guard = PPTX_CONV_LOCK
        .get_or_init(|| std::sync::Mutex::new(()))
        .lock()
        .map_err(|e| e.to_string())?;

    if let Ok(mut guard) = pptx_cache().lock() {
        if let Some(entry) = guard.get_mut(rel) {
            if entry.mtime == mtime {
                entry.last_used = PPTX_USE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                return Ok(entry.bytes.clone());
            }
        }
    }

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let temp_dir = std::env::temp_dir();
    let temp_pdf = temp_dir.join(format!("agydesk_xlsx_{}.pdf", stamp));
    let in_str = p.to_string_lossy().to_string();
    let out_str = temp_pdf.to_string_lossy().to_string();

    // Excel COM: Landscape + Fit all columns to 1 page wide so horizontal sheets stay readable
    let ps_script = format!(
        "$ErrorActionPreference='Stop'; \
         $inF='{in_esc}'; $outF='{out_esc}'; \
         $xl=[Activator]::CreateInstance([Type]::GetTypeFromProgID('Excel.Application')); \
         try {{ \
           $xl.Visible=$false; $xl.DisplayAlerts=$false; \
           $wb=$xl.Workbooks.Open($inF, 0, $true); \
           try {{ \
             foreach($ws in $wb.Worksheets){{ \
               try {{ \
                 $ws.PageSetup.Orientation=2; \
                 $ws.PageSetup.Zoom=$false; \
                 $ws.PageSetup.FitToPagesWide=1; \
                 $ws.PageSetup.FitToPagesTall=$false; \
               }} catch {{}} \
             }} \
             $wb.ExportAsFixedFormat(0, $outF); \
           }} finally {{ \
             try {{ $wb.Close($false) }} catch {{}} \
           }} \
         }} finally {{ \
           try {{ $xl.Quit() }} catch {{}} \
         }}",
        in_esc = in_str.replace('\'', "''"),
        out_esc = out_str.replace('\'', "''")
    );

    let ps_res = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    let mut converted = ps_res
        .as_ref()
        .map(|o| o.status.success() && temp_pdf.exists())
        .unwrap_or(false);

    if !converted {
        let _ = std::fs::remove_file(&temp_pdf);
        let lo_dir = temp_dir.join(format!("agydesk_lo_xl_{}", stamp));
        let _ = fs::create_dir_all(&lo_dir);
        if let Ok(lo_out) = std::process::Command::new("soffice")
            .args([
                "--headless",
                "--convert-to",
                "pdf",
                "--outdir",
                &lo_dir.to_string_lossy(),
                &in_str,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if lo_out.status.success() {
                if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                    let cand = lo_dir.join(format!("{}.pdf", stem));
                    if cand.exists() && fs::rename(&cand, &temp_pdf).is_ok() {
                        converted = true;
                    }
                }
            }
        }
        let _ = fs::remove_dir_all(&lo_dir);
    }

    if !converted || !temp_pdf.exists() {
        let _ = fs::remove_file(&temp_pdf);
        let err_detail = ps_res
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stderr).trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Excel veya LibreOffice bulunamadı".to_string());
        return Err(format!("Tablo PDF'e dönüştürülemedi: {}", err_detail));
    }

    let bytes = fs::read(&temp_pdf);
    let _ = fs::remove_file(&temp_pdf);
    let bytes = bytes.map_err(|e| format!("Geçici PDF okunamadı: {}", e))?;

    if let Ok(mut guard) = pptx_cache().lock() {
        while guard.len() >= 6 {
            if let Some(oldest_k) = guard
                .iter()
                .min_by_key(|(_, v)| v.last_used)
                .map(|(k, _)| k.clone())
            {
                guard.remove(&oldest_k);
            } else {
                break;
            }
        }
        guard.insert(
            rel.to_string(),
            CachedPptxPdf {
                mtime,
                last_used: PPTX_USE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
                bytes: bytes.clone(),
            },
        );
    }

    Ok(bytes)
}

fn xlsx_col_index(cell_ref: &str) -> Option<usize> {
    let mut col: usize = 0;
    let mut seen = false;
    for b in cell_ref.bytes() {
        if b.is_ascii_alphabetic() {
            seen = true;
            col = col * 26 + ((b.to_ascii_uppercase() - b'A') as usize + 1);
        } else {
            break;
        }
    }
    if seen && col > 0 { Some(col - 1) } else { None }
}

fn parse_csv_line(line: &str, delim: char) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    cur.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                cur.push(c);
            }
        } else if c == '"' && cur.is_empty() {
            in_quotes = true;
        } else if c == delim {
            out.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(c);
        }
    }
    out.push(cur.trim().to_string());
    out
}

pub fn xlsx_to_sheets(rel: &str) -> Result<Value, String> {
    const MAX_ROWS: usize = 1500;
    const MAX_COLS: usize = 80;

    let p = resolve_preview_path(rel)?;
    if !p.exists() {
        return Err(format!("Dosya bulunamadı: {}", rel));
    }
    let ext = ext_lower(&p);
    let fname = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();

    if ext == ".xls" {
        return Ok(json!({
            "rel": rel,
            "title": fname,
            "sheets": [],
            "is_legacy_xls": true,
            "note": "Eski ikili .xls formatı doğrudan XML olarak okunamıyor. 'Tam Görünüm (RAM PDF)' ile açılıyor…"
        }));
    }

    if ext == ".csv" {
        let raw = fs::read_to_string(&p)
            .or_else(|_| fs::read(&p).map(|b| String::from_utf8_lossy(&b).to_string()))
            .map_err(|e| e.to_string())?;
        let text = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
        let first_line = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
        let delim = if first_line.matches(';').count() > first_line.matches(',').count() {
            ';'
        } else if first_line.matches('\t').count() > first_line.matches(',').count() {
            '\t'
        } else {
            ','
        };
        let mut rows: Vec<Vec<String>> = Vec::new();
        let mut max_cols = 0usize;
        let mut truncated = false;
        for line in text.lines() {
            if rows.len() >= MAX_ROWS {
                truncated = true;
                break;
            }
            let mut cols = parse_csv_line(line, delim);
            if cols.len() > MAX_COLS {
                cols.truncate(MAX_COLS);
                truncated = true;
            }
            if cols.len() > max_cols {
                max_cols = cols.len();
            }
            rows.push(cols);
        }
        return Ok(json!({
            "rel": rel,
            "title": fname,
            "sheets": [{
                "name": "CSV",
                "rows": rows,
                "row_count": rows.len(),
                "col_count": max_cols,
                "truncated": truncated
            }]
        }));
    }

    let file = fs::File::open(&p).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Excel arşivi açılamadı: {}", e))?;

    // 1. Parse xl/sharedStrings.xml
    let mut shared_strings: Vec<String> = Vec::new();
    let mut ss_xml = String::new();
    if let Ok(mut sf) = archive.by_name("xl/sharedStrings.xml") {
        let _ = sf.read_to_string(&mut ss_xml);
    }
    if !ss_xml.is_empty() {
        let mut reader = Reader::from_str(&ss_xml);
        let mut in_si = false;
        let mut in_t = false;
        let mut cur_si = String::new();
        loop {
            match reader.read_event() {
                Ok(Event::Start(e)) => match e.local_name().as_ref() {
                    b"si" => {
                        in_si = true;
                        cur_si.clear();
                    }
                    b"t" if in_si => in_t = true,
                    _ => {}
                },
                Ok(Event::End(e)) => match e.local_name().as_ref() {
                    b"si" => {
                        shared_strings.push(cur_si.clone());
                        in_si = false;
                        in_t = false;
                    }
                    b"t" => in_t = false,
                    _ => {}
                },
                Ok(Event::Text(e)) if in_si && in_t => {
                    if let Ok(txt) = e.unescape() {
                        cur_si.push_str(&txt);
                    }
                }
                Ok(Event::CData(e)) if in_si && in_t => {
                    cur_si.push_str(&String::from_utf8_lossy(&e));
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }

    // 2. Parse xl/_rels/workbook.xml.rels -> rId -> Target
    let mut rel_targets: HashMap<String, String> = HashMap::new();
    let mut rels_xml = String::new();
    if let Ok(mut rf) = archive.by_name("xl/_rels/workbook.xml.rels") {
        let _ = rf.read_to_string(&mut rels_xml);
    }
    if !rels_xml.is_empty() {
        let mut reader = Reader::from_str(&rels_xml);
        loop {
            match reader.read_event() {
                Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                    if e.local_name().as_ref() == b"Relationship" {
                        let mut id = String::new();
                        let mut target = String::new();
                        for attr in e.attributes().flatten() {
                            match attr.key.local_name().as_ref() {
                                b"Id" => id = String::from_utf8_lossy(&attr.value).to_string(),
                                b"Target" => target = String::from_utf8_lossy(&attr.value).to_string(),
                                _ => {}
                            }
                        }
                        if !id.is_empty() && !target.is_empty() {
                            let norm = target.trim_start_matches('/').to_string();
                            let full = if norm.starts_with("xl/") {
                                norm
                            } else {
                                format!("xl/{}", norm.trim_start_matches("../"))
                            };
                            rel_targets.insert(id, full);
                        }
                    }
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }

    // 3. Parse xl/workbook.xml -> ordered (name, target_path)
    let mut sheet_defs: Vec<(String, String)> = Vec::new();
    let mut wb_xml = String::new();
    if let Ok(mut wf) = archive.by_name("xl/workbook.xml") {
        let _ = wf.read_to_string(&mut wb_xml);
    }
    if !wb_xml.is_empty() {
        let mut reader = Reader::from_str(&wb_xml);
        let mut idx = 1usize;
        loop {
            match reader.read_event() {
                Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                    if e.local_name().as_ref() == b"sheet" {
                        let mut name = format!("Sayfa {}", idx);
                        let mut rid = String::new();
                        for attr in e.attributes().flatten() {
                            match attr.key.local_name().as_ref() {
                                b"name" => {
                                    if let Ok(v) = attr.unescape_value() {
                                        name = v.to_string();
                                    }
                                }
                                b"id" => rid = String::from_utf8_lossy(&attr.value).to_string(),
                                _ => {}
                            }
                        }
                        let path = rel_targets
                            .get(&rid)
                            .cloned()
                            .unwrap_or_else(|| format!("xl/worksheets/sheet{}.xml", idx));
                        sheet_defs.push((name, path));
                        idx += 1;
                    }
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }

    if sheet_defs.is_empty() {
        let mut names: Vec<String> = (0..archive.len())
            .filter_map(|i| {
                archive
                    .by_index(i)
                    .ok()
                    .and_then(|f| f.name().ok().map(|s| s.into_owned()))
            })
            .filter(|n| n.starts_with("xl/worksheets/sheet") && n.ends_with(".xml"))
            .collect();
        names.sort();
        for (i, n) in names.into_iter().enumerate() {
            sheet_defs.push((format!("Sayfa {}", i + 1), n));
        }
    }

    // 4. Parse each worksheet
    let mut sheets_json: Vec<Value> = Vec::new();
    for (sheet_name, sheet_path) in sheet_defs {
        let mut sxml = String::new();
        if let Ok(mut sf) = archive.by_name(&sheet_path) {
            let _ = sf.read_to_string(&mut sxml);
        }
        if sxml.is_empty() {
            continue;
        }
        let mut reader = Reader::from_str(&sxml);
        let mut rows: Vec<Vec<String>> = Vec::new();
        let mut cur_row: Vec<String> = Vec::new();
        let mut in_row = false;
        let mut in_cell = false;
        let mut cell_type = String::new();
        let mut cell_col: Option<usize> = None;
        let mut in_v = false;
        let mut in_t = false;
        let mut cell_buf = String::new();
        let mut max_cols = 0usize;
        let mut truncated = false;

        loop {
            match reader.read_event() {
                Ok(Event::Start(e)) => match e.local_name().as_ref() {
                    b"row" => {
                        if rows.len() >= MAX_ROWS {
                            truncated = true;
                            break;
                        }
                        in_row = true;
                        cur_row.clear();
                    }
                    b"c" if in_row => {
                        in_cell = true;
                        cell_type.clear();
                        cell_col = None;
                        cell_buf.clear();
                        for attr in e.attributes().flatten() {
                            match attr.key.local_name().as_ref() {
                                b"r" => {
                                    let r_str = String::from_utf8_lossy(&attr.value);
                                    cell_col = xlsx_col_index(&r_str);
                                }
                                b"t" => {
                                    cell_type = String::from_utf8_lossy(&attr.value).to_string();
                                }
                                _ => {}
                            }
                        }
                    }
                    b"v" if in_cell => in_v = true,
                    b"t" if in_cell => in_t = true,
                    _ => {}
                },
                Ok(Event::End(e)) => match e.local_name().as_ref() {
                    b"v" => in_v = false,
                    b"t" => in_t = false,
                    b"c" if in_cell => {
                        let val = match cell_type.as_str() {
                            "s" => cell_buf
                                .trim()
                                .parse::<usize>()
                                .ok()
                                .and_then(|i| shared_strings.get(i))
                                .cloned()
                                .unwrap_or_default(),
                            "b" => if cell_buf.trim() == "1" { "TRUE".to_string() } else { "FALSE".to_string() },
                            _ => cell_buf.clone(),
                        };
                        let col_idx = cell_col.unwrap_or(cur_row.len());
                        if col_idx < MAX_COLS {
                            if cur_row.len() <= col_idx {
                                cur_row.resize(col_idx + 1, String::new());
                            }
                            cur_row[col_idx] = val;
                        } else {
                            truncated = true;
                        }
                        in_cell = false;
                        in_v = false;
                        in_t = false;
                    }
                    b"row" if in_row => {
                        while cur_row.last().map(|s| s.is_empty()).unwrap_or(false) {
                            cur_row.pop();
                        }
                        if cur_row.len() > max_cols {
                            max_cols = cur_row.len();
                        }
                        rows.push(cur_row.clone());
                        in_row = false;
                    }
                    _ => {}
                },
                Ok(Event::Text(e)) if in_cell && (in_v || in_t) => {
                    if let Ok(txt) = e.unescape() {
                        cell_buf.push_str(&txt);
                    }
                }
                Ok(Event::CData(e)) if in_cell && (in_v || in_t) => {
                    cell_buf.push_str(&String::from_utf8_lossy(&e));
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }

        while rows.last().map(|r| r.is_empty()).unwrap_or(false) {
            rows.pop();
        }
        sheets_json.push(json!({
            "name": sheet_name,
            "rows": rows,
            "row_count": rows.len(),
            "col_count": max_cols,
            "truncated": truncated
        }));
    }

    Ok(json!({
        "rel": rel,
        "title": fname,
        "sheets": sheets_json
    }))
}

pub fn pptx_to_slides(rel: &str) -> Result<Value, String> {
    let p = resolve_preview_path(rel)?;
    if !p.exists() {
        return Err(format!("Dosya bulunamadı: {}", rel));
    }
    let ext = ext_lower(&p);
    let fname = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
    if ext == ".ppt" {
        return Ok(json!({
            "rel": rel,
            "title": fname,
            "count": 0,
            "slides": [],
            "is_legacy_ppt": true,
            "note": "Eski ikili .ppt formatı doğrudan XML olarak okunamıyor. 'Tam Görünüm (PowerPoint PDF)' ile RAM üzerinden açabilirsiniz."
        }));
    }
    let file = fs::File::open(&p).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;

    // Read slide dimensions from ppt/presentation.xml (default 4:3 = 9144000 x 6858000 EMU)
    let mut slide_w: f64 = 9144000.0;
    let mut slide_h: f64 = 6858000.0;
    let mut pres_xml = String::new();
    if let Ok(mut pf) = archive.by_name("ppt/presentation.xml") {
        let _ = pf.read_to_string(&mut pres_xml);
    }
    if !pres_xml.is_empty() {
        let mut pr = Reader::from_str(&pres_xml);
        loop {
            match pr.read_event() {
                Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                    if e.local_name().as_ref() == b"sldSz" {
                        for attr in e.attributes().flatten() {
                            match attr.key.local_name().as_ref() {
                                b"cx" => {
                                    if let Ok(v) = String::from_utf8_lossy(&attr.value).parse::<f64>() {
                                        if v > 0.0 { slide_w = v; }
                                    }
                                }
                                b"cy" => {
                                    if let Ok(v) = String::from_utf8_lossy(&attr.value).parse::<f64>() {
                                        if v > 0.0 { slide_h = v; }
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }

    let slide_re = Regex::new(r"^ppt/slides/slide(\d+)\.xml$").unwrap();
    let mut slide_entries: Vec<(usize, String, String)> = Vec::new();
    for i in 0..archive.len() {
        if let Ok(f) = archive.by_index(i) {
            let Ok(name_cow) = f.name() else { continue };
            let name = name_cow.into_owned();
            if let Some(cap) = slide_re.captures(&name) {
                let snum_str = cap[1].to_string();
                let num: usize = snum_str.parse().unwrap_or(0);
                slide_entries.push((num, name, snum_str));
            }
        }
    }
    slide_entries.sort_by_key(|x| x.0);

    let mut slides: Vec<Value> = Vec::new();
    for (idx, (_, sname, snum)) in slide_entries.iter().enumerate() {
        let mut sxml = String::new();
        if let Ok(mut entry) = archive.by_name(sname) {
            let _ = entry.read_to_string(&mut sxml);
        }

        // Load slide rels first so pics can resolve inline
        let mut rid_map: std::collections::HashMap<String, String> = std::collections::HashMap::new();
        let rels_name = format!("ppt/slides/_rels/slide{}.xml.rels", snum);
        let mut rxml = String::new();
        if let Ok(mut rentry) = archive.by_name(&rels_name) {
            let _ = rentry.read_to_string(&mut rxml);
        }
        if !rxml.is_empty() {
            let mut rr = Reader::from_str(&rxml);
            loop {
                match rr.read_event() {
                    Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                        if e.local_name().as_ref() == b"Relationship" {
                            let mut id = String::new();
                            let mut tgt = String::new();
                            for attr in e.attributes().flatten() {
                                match attr.key.local_name().as_ref() {
                                    b"Id" => id = String::from_utf8_lossy(&attr.value).to_string(),
                                    b"Target" => tgt = String::from_utf8_lossy(&attr.value).to_string(),
                                    _ => {}
                                }
                            }
                            if !id.is_empty() && !tgt.is_empty() {
                                rid_map.insert(id, tgt);
                            }
                        }
                    }
                    Ok(Event::Eof) | Err(_) => break,
                    _ => {}
                }
            }
        }

        let mut reader = Reader::from_str(&sxml);
        reader.trim_text(false);
        let mut in_sp = false;
        let mut in_pic = false;
        let mut in_sp_pr = false;
        let mut in_ln = false;
        let mut in_solid_fill = false;
        let mut is_title_sp = false;
        let mut in_p = false;
        let mut in_t = false;
        let mut cur_p = String::new();
        let mut sp_paras: Vec<String> = Vec::new();
        let mut cur_x: f64 = 0.0;
        let mut cur_y: f64 = 0.0;
        let mut cur_w: f64 = 0.0;
        let mut cur_h: f64 = 0.0;
        let mut cur_prst = String::new();
        let mut cur_fill: Option<String> = None;
        let mut cur_stroke: Option<String> = None;
        let mut pic_rid = String::new();

        let mut title = String::new();
        let mut lines: Vec<String> = Vec::new();
        let mut rel_ids: Vec<String> = Vec::new();
        let mut elements: Vec<Value> = Vec::new();

        loop {
            match reader.read_event() {
                Ok(Event::Start(e)) => {
                    let ln = e.local_name();
                    let tag = ln.as_ref();
                    if tag == b"sp" || tag == b"cxnSp" {
                        in_sp = true;
                        is_title_sp = false;
                        sp_paras.clear();
                        cur_x = 0.0; cur_y = 0.0; cur_w = 0.0; cur_h = 0.0;
                        cur_prst = if tag == b"cxnSp" { "line".to_string() } else { "rect".to_string() };
                        cur_fill = None;
                        cur_stroke = None;
                    } else if tag == b"pic" {
                        in_pic = true;
                        cur_x = 0.0; cur_y = 0.0; cur_w = 0.0; cur_h = 0.0;
                        pic_rid.clear();
                    } else if tag == b"spPr" && (in_sp || in_pic) {
                        in_sp_pr = true;
                    } else if tag == b"ln" && in_sp_pr {
                        in_ln = true;
                    } else if tag == b"solidFill" && in_sp_pr {
                        in_solid_fill = true;
                    } else if tag == b"prstGeom" && in_sp_pr {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"prst" {
                                cur_prst = String::from_utf8_lossy(&attr.value).to_string();
                            }
                        }
                    } else if tag == b"ph" && in_sp {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"type" {
                                let v = String::from_utf8_lossy(&attr.value);
                                if v == "title" || v == "ctrTitle" {
                                    is_title_sp = true;
                                }
                            }
                        }
                    } else if tag == b"p" {
                        in_p = true;
                        cur_p.clear();
                    } else if tag == b"t" && in_p {
                        in_t = true;
                    } else if tag == b"blip" {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"embed" {
                                let rid = String::from_utf8_lossy(&attr.value).to_string();
                                if in_pic && pic_rid.is_empty() {
                                    pic_rid = rid.clone();
                                }
                                rel_ids.push(rid);
                            }
                        }
                    }
                }
                Ok(Event::Empty(e)) => {
                    let ln = e.local_name();
                    let tag = ln.as_ref();
                    if tag == b"off" && in_sp_pr {
                        for attr in e.attributes().flatten() {
                            match attr.key.local_name().as_ref() {
                                b"x" => cur_x = String::from_utf8_lossy(&attr.value).parse().unwrap_or(0.0),
                                b"y" => cur_y = String::from_utf8_lossy(&attr.value).parse().unwrap_or(0.0),
                                _ => {}
                            }
                        }
                    } else if tag == b"ext" && in_sp_pr {
                        for attr in e.attributes().flatten() {
                            match attr.key.local_name().as_ref() {
                                b"cx" => cur_w = String::from_utf8_lossy(&attr.value).parse().unwrap_or(0.0),
                                b"cy" => cur_h = String::from_utf8_lossy(&attr.value).parse().unwrap_or(0.0),
                                _ => {}
                            }
                        }
                    } else if tag == b"prstGeom" && in_sp_pr {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"prst" {
                                cur_prst = String::from_utf8_lossy(&attr.value).to_string();
                            }
                        }
                    } else if tag == b"srgbClr" && in_solid_fill {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"val" {
                                let hex = format!("#{}", String::from_utf8_lossy(&attr.value));
                                if in_ln {
                                    if cur_stroke.is_none() { cur_stroke = Some(hex); }
                                } else if cur_fill.is_none() {
                                    cur_fill = Some(hex);
                                }
                            }
                        }
                    } else if tag == b"ph" && in_sp {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"type" {
                                let v = String::from_utf8_lossy(&attr.value);
                                if v == "title" || v == "ctrTitle" {
                                    is_title_sp = true;
                                }
                            }
                        }
                    } else if tag == b"blip" {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"embed" {
                                let rid = String::from_utf8_lossy(&attr.value).to_string();
                                if in_pic && pic_rid.is_empty() {
                                    pic_rid = rid.clone();
                                }
                                rel_ids.push(rid);
                            }
                        }
                    }
                }
                Ok(Event::Text(e)) => {
                    if in_t {
                        if let Ok(t) = e.unescape() {
                            cur_p.push_str(&t);
                        }
                    }
                }
                Ok(Event::End(e)) => {
                    let ln = e.local_name();
                    let tag = ln.as_ref();
                    if tag == b"t" {
                        in_t = false;
                    } else if tag == b"p" {
                        in_p = false;
                        let trimmed = cur_p.trim().to_string();
                        if !trimmed.is_empty() {
                            sp_paras.push(trimmed);
                        }
                        cur_p.clear();
                    } else if tag == b"solidFill" {
                        in_solid_fill = false;
                    } else if tag == b"ln" {
                        in_ln = false;
                    } else if tag == b"spPr" {
                        in_sp_pr = false;
                    } else if tag == b"pic" {
                        in_pic = false;
                        if !pic_rid.is_empty() && cur_w > 0.0 && cur_h > 0.0 {
                            if let Some(tgt) = rid_map.get(&pic_rid) {
                                if tgt.contains("media/") {
                                    let clean = tgt.trim_start_matches("./").replace("../", "");
                                    let norm = if clean.starts_with("ppt/") { clean } else { format!("ppt/{}", clean) };
                                    let mime = if norm.ends_with(".png") { Some("image/png") }
                                        else if norm.ends_with(".jpg") || norm.ends_with(".jpeg") { Some("image/jpeg") }
                                        else if norm.ends_with(".gif") { Some("image/gif") }
                                        else if norm.ends_with(".webp") { Some("image/webp") }
                                        else if norm.ends_with(".svg") { Some("image/svg+xml") }
                                        else { None };
                                    if let Some(m) = mime {
                                        if let Ok(mut img_f) = archive.by_name(&norm) {
                                            let mut buf = Vec::new();
                                            if img_f.read_to_end(&mut buf).is_ok() && buf.len() <= 4 * 1024 * 1024 {
                                                elements.push(json!({
                                                    "kind": "pic",
                                                    "x": (cur_x / slide_w * 100.0).clamp(0.0, 100.0),
                                                    "y": (cur_y / slide_h * 100.0).clamp(0.0, 100.0),
                                                    "w": (cur_w / slide_w * 100.0).clamp(0.0, 100.0),
                                                    "h": (cur_h / slide_h * 100.0).clamp(0.0, 100.0),
                                                    "src": format!("data:{};base64,{}", m, b64_encode(&buf))
                                                }));
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    } else if tag == b"sp" || tag == b"cxnSp" {
                        in_sp = false;
                        if cur_w > 0.0 || cur_h > 0.0 {
                            if !sp_paras.is_empty() || cur_fill.is_some() || cur_stroke.is_some() {
                                elements.push(json!({
                                    "kind": "shape",
                                    "x": (cur_x / slide_w * 100.0).clamp(0.0, 100.0),
                                    "y": (cur_y / slide_h * 100.0).clamp(0.0, 100.0),
                                    "w": (cur_w / slide_w * 100.0).clamp(0.0, 100.0),
                                    "h": (cur_h / slide_h * 100.0).clamp(0.0, 100.0),
                                    "prst": cur_prst,
                                    "fill": cur_fill,
                                    "stroke": cur_stroke,
                                    "is_title": is_title_sp,
                                    "paras": sp_paras
                                }));
                            }
                        }
                        if !sp_paras.is_empty() {
                            if is_title_sp && title.is_empty() {
                                title = sp_paras.join(" ");
                            } else {
                                lines.extend(sp_paras.drain(..));
                            }
                        }
                        sp_paras.clear();
                    }
                }
                Ok(Event::Eof) => break,
                Err(_) => break,
                _ => {}
            }
        }
        if title.is_empty() && !lines.is_empty() {
            title = lines.remove(0);
        }

        let mut images: Vec<String> = Vec::new();
        if !rid_map.is_empty() && !rel_ids.is_empty() {
            let mut seen = std::collections::HashSet::new();
            for rid in rel_ids {
                if let Some(tgt) = rid_map.get(&rid) {
                    if !tgt.contains("media/") {
                        continue;
                    }
                    let clean = tgt.trim_start_matches("./").replace("../", "");
                    let norm = if clean.starts_with("ppt/") { clean } else { format!("ppt/{}", clean) };
                    if !seen.insert(norm.clone()) {
                        continue;
                    }
                    let mime = if norm.ends_with(".png") {
                        Some("image/png")
                    } else if norm.ends_with(".jpg") || norm.ends_with(".jpeg") {
                        Some("image/jpeg")
                    } else if norm.ends_with(".gif") {
                        Some("image/gif")
                    } else if norm.ends_with(".webp") {
                        Some("image/webp")
                    } else if norm.ends_with(".svg") {
                        Some("image/svg+xml")
                    } else {
                        None
                    };
                    if let Some(m) = mime {
                        if let Ok(mut img_f) = archive.by_name(&norm) {
                            let mut buf = Vec::new();
                            if img_f.read_to_end(&mut buf).is_ok() && buf.len() <= 4 * 1024 * 1024 {
                                images.push(format!("data:{};base64,{}", m, b64_encode(&buf)));
                            }
                        }
                    }
                }
            }
        }

        slides.push(json!({
            "num": idx + 1,
            "title": if title.is_empty() { format!("Slayt {}", idx + 1) } else { title },
            "lines": lines,
            "images": images,
            "elements": elements
        }));
    }

    Ok(json!({
        "rel": rel,
        "title": fname,
        "count": slides.len(),
        "slide_w": slide_w,
        "slide_h": slide_h,
        "slides": slides
    }))
}

pub fn pdf_info(rel: &str) -> Result<Value, String> {
    let p = resolve_preview_path(rel)?;
    if !p.exists() || p.is_dir() {
        return Err(format!("Dosya bulunamadı: {}", rel));
    }
    let size_kb = (fs::metadata(&p).map(|m| m.len()).unwrap_or(0) as f64 / 1024.0 * 10.0).round() / 10.0;

    // Optional fast Python pypdf extraction if available, otherwise return metadata immediately
    let py_script = format!(
        "import json, pypdf; r=pypdf.PdfReader(r'{}'); pages=[{{'page':i+1,'text':(pg.extract_text() or '').strip()}} for i,pg in enumerate(r.pages[:30])]; print(json.dumps({{'pages':len(r.pages),'pages_text':pages}}))",
        p.to_string_lossy()
    );
    let mut num_pages = 0;
    let mut pages_txt: Vec<Value> = Vec::new();
    if let Ok(out) = Command::new("python")
        .args(["-c", &py_script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        if out.status.success() {
            if let Ok(v) = serde_json::from_slice::<Value>(&out.stdout) {
                num_pages = v.get("pages").and_then(|x| x.as_u64()).unwrap_or(0);
                if let Some(arr) = v.get("pages_text").and_then(|x| x.as_array()) {
                    pages_txt = arr.clone();
                }
            }
        }
    }
    let mut full_parts = Vec::new();
    for x in &pages_txt {
        let t = x.get("text").and_then(|v| v.as_str()).unwrap_or("");
        let pg = x.get("page").and_then(|v| v.as_u64()).unwrap_or(0);
        if !t.is_empty() {
            full_parts.push(format!("### Sayfa {}\n{}", pg, t));
        }
    }
    let full_text = full_parts.join("\n\n");
    Ok(json!({
        "rel": rel,
        "name": p.file_name().and_then(|n| n.to_str()).unwrap_or(""),
        "title": clean_title(&p, ""),
        "size_kb": size_kb,
        "pages": num_pages,
        "pages_text": pages_txt,
        "full_text": full_text,
        "scanned": num_pages > 0 && full_text.is_empty()
    }))
}

pub fn build_context_from_sources(rels: &[String], active_rel: Option<&str>) -> String {
    let max_chars: usize = 12000;
    let mut ordered: Vec<String> = Vec::new();
    if let Some(a) = active_rel {
        let clean_a = a.strip_prefix("note:").unwrap_or(a).to_string();
        if !clean_a.is_empty() {
            ordered.push(clean_a);
        }
    }
    for r in rels {
        let clean_r = r.strip_prefix("note:").unwrap_or(r).to_string();
        if !clean_r.is_empty() && !ordered.contains(&clean_r) {
            ordered.push(clean_r);
        }
    }
    if ordered.is_empty() {
        return String::new();
    }
    let mut blocks: Vec<String> = Vec::new();
    let mut total: usize = 0;
    let count = ordered.len().min(8);

    for rel in ordered.into_iter().take(8) {
        let Ok(p) = safe_path(&rel) else { continue };
        if !p.exists() || p.is_dir() {
            continue;
        }
        let ext = ext_lower(&p);
        let txt = if ext == ".md" || ext == ".txt" || ext == ".csv" {
            fs::read(&p)
                .ok()
                .map(|b| String::from_utf8_lossy(&b).trim().to_string())
                .unwrap_or_default()
        } else if ext == ".html" {
            let raw = fs::read(&p)
                .ok()
                .map(|b| String::from_utf8_lossy(&b).to_string())
                .unwrap_or_default();
            HTML_TAG_RE.replace_all(&raw, " ").trim().to_string()
        } else if ext == ".docx" || ext == ".doc" {
            docx_to_html(&rel)
                .ok()
                .and_then(|v| v.get("html").and_then(|h| h.as_str()).map(|s| s.to_string()))
                .map(|h| HTML_TAG_RE.replace_all(&h, " ").trim().to_string())
                .unwrap_or_default()
        } else if ext == ".pptx" || ext == ".ppsx" {
            pptx_to_slides(&rel)
                .ok()
                .and_then(|v| v.get("slides").and_then(|s| s.as_array()).cloned())
                .map(|arr| {
                    arr.iter()
                        .map(|s| {
                            let num = s.get("num").and_then(|x| x.as_u64()).unwrap_or(0);
                            let t = s.get("title").and_then(|x| x.as_str()).unwrap_or("");
                            let ls = s
                                .get("lines")
                                .and_then(|x| x.as_array())
                                .map(|a| {
                                    a.iter()
                                        .filter_map(|v| v.as_str())
                                        .collect::<Vec<_>>()
                                        .join("\n")
                                })
                                .unwrap_or_default();
                            format!("[Slayt {}] {}\n{}", num, t, ls)
                        })
                        .collect::<Vec<_>>()
                        .join("\n\n")
                })
                .unwrap_or_default()
        } else if is_img_ext(&ext) {
            blocks.push(format!(
                "[Ekli Görsel Kaynağı: {} ({}) — Dosya yolu: {} (görmek için read_file / view_file kullan)]",
                rel,
                ext,
                p.to_string_lossy()
            ));
            continue;
        } else {
            blocks.push(format!(
                "[Ekli Kaynak Dosya: {} ({}) — Dosya yolu: {}]",
                rel,
                ext,
                p.to_string_lossy()
            ));
            continue;
        };

        if txt.is_empty() {
            continue;
        }
        let budget = ((max_chars.saturating_sub(total)) / count.max(1)).max(800);
        let mut snippet: String = txt.chars().take(budget).collect();
        if txt.chars().count() > budget {
            snippet.push_str("\n...(kısaltıldı)...");
        }
        let is_active = active_rel.map(|a| a.contains(&rel)).unwrap_or(false);
        let tag = if is_active {
            "AKTİF AÇIK NOT"
        } else {
            "SEÇİLİ KASA KAYNAĞI"
        };
        blocks.push(format!("--- [{}: {}] ---\n{}", tag, rel, snippet));
        total += snippet.len();
        if total >= max_chars {
            break;
        }
    }

    if blocks.is_empty() {
        return String::new();
    }
    format!(
        "[KASA KAYNAK BAĞLAMI — Yanıtını aşağıdaki gerçek ders notlarına ve kaynaklara dayandır:]\n{}\n--- [KAYNAK BAĞLAMI SONU] ---\n\n",
        blocks.join("\n\n")
    )
}

pub fn resolve_chat_images(rels: &[String]) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for raw in rels.iter().take(8) {
        let clean = raw.trim().strip_prefix("note:").unwrap_or(raw.trim());
        if clean.is_empty() {
            continue;
        }
        let Ok(p) = safe_path(clean) else { continue };
        if !p.exists() || !p.is_file() || !is_img_ext(&ext_lower(&p)) {
            continue;
        }
        if !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

pub fn build_image_prompt_block(paths: &[PathBuf]) -> String {
    if paths.is_empty() {
        return String::new();
    }
    let lines: Vec<String> = paths
        .iter()
        .enumerate()
        .map(|(i, p)| format!("- Görsel {}: {}", i + 1, p.to_string_lossy()))
        .collect();
    format!(
        "[KULLANICININ SOHBETE EKLEDİĞİ GÖRSELLER — Yanıtlamadan önce `read_file` / `view_file` aracını kullanarak aşağıdaki görsel dosyalarını mutlaka açıp incele:]\n{}\n[EK GÖRSELLER SONU]\n\n",
        lines.join("\n")
    )
}

fn unique_timestamped_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|x| x.as_secs())
        .unwrap_or(0);
    let mut t = dir.join(format!("{}_{}{}", stem, stamp, ext));
    let mut n = 1;
    while t.exists() {
        n += 1;
        t = dir.join(format!("{}_{}_{}{}", stem, stamp, n, ext));
    }
    t
}

pub const CHAT_IMAGE_TTL_SECS: u64 = 7 * 24 * 60 * 60;
const CHAT_IMAGE_PRUNE_INTERVAL_SECS: u64 = 6 * 60 * 60;
static LAST_CHAT_IMG_PRUNE: AtomicU64 = AtomicU64::new(0);

fn prune_chat_images_in_dir_at(dir: &Path, max_age_secs: u64, now: SystemTime) -> usize {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let cutoff = Duration::from_secs(max_age_secs);
    let mut removed = 0usize;
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let Ok(ts) = meta.modified().or_else(|_| meta.created()) else {
            continue;
        };
        let expired = now
            .duration_since(ts)
            .map(|age| age >= cutoff)
            .unwrap_or(false);
        if expired && fs::remove_file(&path).is_ok() {
            removed += 1;
        }
    }
    removed
}

pub fn prune_old_chat_images() -> usize {
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    LAST_CHAT_IMG_PRUNE.store(now_secs, Ordering::Relaxed);
    prune_chat_images_in_dir_at(&VAULT_DIR.join(".chat_images"), CHAT_IMAGE_TTL_SECS, SystemTime::now())
}

fn maybe_prune_old_chat_images() {
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let prev = LAST_CHAT_IMG_PRUNE.load(Ordering::Relaxed);
    if now_secs.saturating_sub(prev) < CHAT_IMAGE_PRUNE_INTERVAL_SECS {
        return;
    }
    if LAST_CHAT_IMG_PRUNE
        .compare_exchange(prev, now_secs, Ordering::Relaxed, Ordering::Relaxed)
        .is_ok()
    {
        let _ = prune_chat_images_in_dir_at(
            &VAULT_DIR.join(".chat_images"),
            CHAT_IMAGE_TTL_SECS,
            SystemTime::now(),
        );
    }
}

pub fn save_asset(note_rel: &str, name: &str, data: &[u8]) -> Result<Value, String> {
    let name_path = Path::new(name);
    let ext = ext_lower(name_path);
    let is_chat_img = note_rel.trim() == ".chat_images";
    if is_chat_img {
        if !is_img_ext(&ext) {
            return Err("Sohbete yalnızca görsel dosyaları eklenebilir".to_string());
        }
    } else if ext != ".md" && ext != ".html" && !is_asset_ext(&ext) {
        return Err(
            "Desteklenmeyen dosya türü (yalnızca MD, HTML, PDF, DOCX, video veya görsel)".to_string(),
        );
    }
    if data.is_empty() || data.len() > MAX_ASSET {
        return Err("Dosya boş veya 100 MB sınırını aşıyor".to_string());
    }

    let stem_raw = name_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("dosya");
    let stem = slugify(stem_raw);

    let target = if is_chat_img {
        let d = VAULT_DIR.join(".chat_images");
        fs::create_dir_all(&d).map_err(|e| e.to_string())?;
        maybe_prune_old_chat_images();
        unique_timestamped_path(&d, &stem, &ext)
    } else {
        let mut is_dir_target = false;
        let base_rel = if !note_rel.trim().is_empty() {
            let clean_nr = clean_rel_str(note_rel.strip_prefix("note:").unwrap_or(note_rel));
            let virt_nr = strip_split_prefix(&clean_nr);
            if let Ok(p_nr) = safe_path(virt_nr) {
                if p_nr.is_dir() {
                    is_dir_target = true;
                    virt_nr.to_string()
                } else {
                    virt_nr
                        .rsplit_once('/')
                        .map(|(p, _)| p.to_string())
                        .unwrap_or_default()
                }
            } else {
                String::new()
            }
        } else {
            String::new()
        };

        let base_name = base_rel.rsplit('/').next().unwrap_or(base_rel.as_str());
        let is_bucket_dir = is_dir_target
            && (base_name == "_gorseller" || base_name == "_ekler" || base_name == "assets");
        let for_md = ext.eq_ignore_ascii_case(".md");
        if ((for_md || ext == ".html" || is_doc_ext(&ext) || is_video_ext(&ext)) && is_dir_target) || is_bucket_dir {
            let effective_rel = if is_alanlar_vault()
                && !for_md
                && !is_img_ext(&ext)
                && !is_bucket_dir
                && !base_rel.is_empty()
                && !base_rel.contains('/')
            {
                format!("{}/Dokumanlar", base_rel)
            } else {
                base_rel.clone()
            };
            let base = split_target_dir(&effective_rel, for_md)?;
            fs::create_dir_all(&base).map_err(|e| e.to_string())?;
            let mut t = base.join(format!("{}{}", stem, ext));
            let mut n = 1;
            while t.exists() {
                n += 1;
                t = base.join(format!("{}_{}{}", stem, n, ext));
            }
            t
        } else {
            let bucket_rel = if base_rel.is_empty() {
                "_gorseller".to_string()
            } else {
                format!("{}/_gorseller", base_rel)
            };
            let d = split_target_dir(&bucket_rel, for_md)?;
            fs::create_dir_all(&d).map_err(|e| e.to_string())?;
            unique_timestamped_path(&d, &stem, &ext)
        }
    };

    fs::write(&target, data).map_err(|e| e.to_string())?;
    let rel = rel_posix(&target);
    let tname = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    let in_gorseller = target
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        == Some("_gorseller");
    let embed = if in_gorseller {
        format!("![[_gorseller/{}]]", tname)
    } else {
        format!("![[{}]]", tname)
    };

    Ok(json!({
        "rel": rel,
        "id": format!("note:{}", rel),
        "name": tname,
        "ext": ext,
        "embed": embed
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_kasa_space_defaults_and_overrides() {
        let mut cfg = SpacesCfg {
            version: 1,
            spaces: default_spaces_list(),
            assignments: DEFAULT_D7_KEYS
                .iter()
                .map(|k| ((*k).to_string(), "donem_7".to_string()))
                .collect(),
            root_doc_spaces: HashMap::new(),
            kasa_meta: HashMap::new(),
            tree_order: HashMap::new(),
        };
        assert_eq!(resolve_kasa_space("Mikrodalga", &cfg), "donem_7");
        assert_eq!(resolve_kasa_space("CV_ve_Belgeler", &cfg), "belgeler");
        cfg.assignments
            .insert("Bitirme_Projesi".to_string(), "donem_8".to_string());
        assert_eq!(resolve_kasa_space("Bitirme_Projesi", &cfg), "donem_8");
        cfg.assignments
            .insert("Hayalet_Kasa".to_string(), "olmayan_alan".to_string());
        assert_eq!(resolve_kasa_space("Hayalet_Kasa", &cfg), "belgeler");
    }

    #[test]
    fn resolve_root_doc_scope_config_frontmatter_and_defaults() {
        let mut cfg = SpacesCfg {
            version: 1,
            spaces: default_spaces_list(),
            assignments: HashMap::new(),
            root_doc_spaces: HashMap::new(),
            kasa_meta: HashMap::new(),
            tree_order: HashMap::new(),
        };

        // Built-in default: 00_LAB_ORTAK_TAKVIM.md belongs only to donem_7
        let d7 = resolve_root_doc_scope("00_LAB_ORTAK_TAKVIM.md", "# Lab Takvimi", &cfg);
        assert_eq!(d7.space, "donem_7");
        assert_eq!(d7.spaces, vec!["donem_7".to_string()]);
        assert!(!d7.global);
        assert_eq!(d7.source, "default");

        // Unconfigured generic root doc defaults to global ("all")
        let gen = resolve_root_doc_scope("00_GENEL_KURALLAR.md", "# Genel Kurallar", &cfg);
        assert_eq!(gen.space, "all");
        assert_eq!(gen.spaces, vec!["all".to_string()]);
        assert!(gen.global);

        // Frontmatter single workspace (by title or id)
        let fm_single = "---\nspace: Dönem 8\n---\n# 8. Dönem Takvimi\n";
        let r8 = resolve_root_doc_scope("00_DONEM8_TAKVIM.md", fm_single, &cfg);
        assert_eq!(r8.space, "donem_8");
        assert_eq!(r8.spaces, vec!["donem_8".to_string()]);
        assert!(!r8.global);
        assert_eq!(r8.source, "frontmatter");

        // Frontmatter multi-workspace YAML list
        let fm_multi = "---\n# comment\nspaces:\n  - donem_7\n  - donem_8\n---\n# Ortak Föy\n";
        let r_multi = resolve_root_doc_scope("00_ORTAK_FOY.md", fm_multi, &cfg);
        assert_eq!(r_multi.space, "donem_7");
        assert_eq!(r_multi.spaces, vec!["donem_7".to_string(), "donem_8".to_string()]);
        assert!(!r_multi.global);
        assert_eq!(clean_title(Path::new("00_ORTAK_FOY.md"), fm_multi), "Ortak Föy");

        // Frontmatter global flag overrides built-in default
        let fm_global = "---\nglobal: true\n---\n# Herkes İçin\n";
        let r_glob = resolve_root_doc_scope("00_LAB_ORTAK_TAKVIM.md", fm_global, &cfg);
        assert!(r_glob.global);
        assert_eq!(r_glob.space, "all");
        assert_eq!(r_glob.source, "frontmatter");

        // Explicit config mapping takes precedence over frontmatter
        cfg.root_doc_spaces.insert(
            "00_DONEM8_TAKVIM.md".to_string(),
            RootDocScopeCfg::Single("donem_7".to_string()),
        );
        let r_cfg = resolve_root_doc_scope("00_DONEM8_TAKVIM.md", fm_single, &cfg);
        assert_eq!(r_cfg.space, "donem_7");
        assert!(!r_cfg.global);
        assert_eq!(r_cfg.source, "config");

        // Config global override works for 00_LAB_ORTAK_TAKVIM.md too
        cfg.root_doc_spaces.insert(
            "00_LAB_ORTAK_TAKVIM.md".to_string(),
            RootDocScopeCfg::Single("all".to_string()),
        );
        let r_cfg_all = resolve_root_doc_scope("00_LAB_ORTAK_TAKVIM.md", "", &cfg);
        assert!(r_cfg_all.global);
        assert_eq!(r_cfg_all.space, "all");
        assert_eq!(r_cfg_all.source, "config");
    }

    #[test]
    fn folder_meta_applies_override() {
        let mut cfg = SpacesCfg {
            version: 1,
            spaces: default_spaces_list(),
            assignments: HashMap::new(),
            root_doc_spaces: HashMap::new(),
            kasa_meta: HashMap::new(),
            tree_order: HashMap::new(),
        };
        cfg.kasa_meta.insert(
            "Mikrodalga".to_string(),
            KasaOverride {
                label: Some("Mikrodalga Mühendisliği".to_string()),
                icon: Some("📡".to_string()),
                accent: Some("#79c0ff".to_string()),
                tag: Some("RF".to_string()),
                desc: Some("Özel açıklama".to_string()),
            },
        );
        let meta = folder_meta_for("Mikrodalga", Some(&cfg));
        assert_eq!(meta.label, "Mikrodalga Mühendisliği");
        assert_eq!(meta.icon, "📡");
        assert_eq!(meta.accent, "#79c0ff");
        assert_eq!(meta.tag, "RF");
        assert_eq!(meta.desc, "Özel açıklama");
    }

    #[test]
    fn split_vault_prefix_and_bucket_routing() {
        assert_eq!(strip_split_prefix("AgyDesk_Notlar/Mikrodalga/not.md"), "Mikrodalga/not.md");
        assert_eq!(strip_split_prefix("AgyDesk_Dokuman/Mikrodalga/slayt.pdf"), "Mikrodalga/slayt.pdf");
        assert_eq!(strip_split_prefix("AgyDesk_Notlar"), "");
        assert_eq!(strip_split_prefix("Mikrodalga/not.md"), "Mikrodalga/not.md");

        assert_eq!(split_bucket_for_rel("Mikrodalga/not.md"), NOTLAR_DIR);
        assert_eq!(split_bucket_for_rel("Mikrodalga/not.MD"), NOTLAR_DIR);
        assert_eq!(split_bucket_for_rel("Mikrodalga/slayt.pdf"), DOKUMAN_DIR);
        assert_eq!(split_bucket_for_rel("Mikrodalga/_gorseller/ekran.png"), DOKUMAN_DIR);

        let mut items = vec![
            ("alt_klasor".to_string(), true, ()),
            ("b.pdf".to_string(), false, ()),
            ("a.md".to_string(), false, ()),
        ];
        sort_named_items(&mut items, None, true);
        let names: Vec<String> = items.into_iter().map(|(n, _, _)| n).collect();
        assert_eq!(names, vec!["a.md", "b.pdf", "alt_klasor"]);
    }

    #[test]
    fn prune_chat_images_in_dir_removes_only_expired_files() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("agydesk_chat_prune_test_{}", stamp));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sample.png");
        fs::write(&file, b"png").unwrap();

        let now = SystemTime::now();
        // Henüz süresi dolmamış dosya silinmemeli
        assert_eq!(prune_chat_images_in_dir_at(&dir, CHAT_IMAGE_TTL_SECS, now), 0);
        assert!(file.exists());

        // 7 gün + 10 saniye ileri alındığında silinmeli
        let future = now + Duration::from_secs(CHAT_IMAGE_TTL_SECS + 10);
        assert_eq!(prune_chat_images_in_dir_at(&dir, CHAT_IMAGE_TTL_SECS, future), 1);
        assert!(!file.exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
