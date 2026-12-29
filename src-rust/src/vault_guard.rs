use crate::config::{DRIVE_DIR, DRIVE_VAULT_DIR, PERSONAL_DIRS, ROOT, VAULT_DIR};
use serde_json::{json, Value};
use std::io::{self, Read, Write};
use std::net::TcpStream;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct GuardPolicy {
    pub vault_dir: PathBuf,
    pub drive_dir: Option<PathBuf>,
    pub drive_vault_dir: Option<PathBuf>,
    pub personal_dirs: Vec<(String, String, PathBuf)>,
    pub project_dir: PathBuf,
}

impl GuardPolicy {
    pub fn from_config() -> Self {
        Self {
            vault_dir: VAULT_DIR.clone(),
            drive_dir: DRIVE_DIR.clone(),
            drive_vault_dir: DRIVE_VAULT_DIR.clone(),
            personal_dirs: PERSONAL_DIRS
                .iter()
                .map(|(k, l, p)| ((*k).to_string(), (*l).to_string(), p.clone()))
                .collect(),
            project_dir: ROOT.clone(),
        }
    }
}

/// Normalize a path lexically (resolving `.` and `..`, converting `/` to `\`, stripping `\\?\`)
/// and lowercase it for case-insensitive Windows prefix comparison.
fn normalize_win(p: &Path, base: &Path) -> String {
    let abs = if p.is_absolute() {
        p.to_path_buf()
    } else {
        base.join(p)
    };
    let mut parts: Vec<String> = Vec::new();
    let mut prefix_str = String::new();
    for comp in abs.components() {
        match comp {
            Component::Prefix(pr) => {
                let s = pr.as_os_str().to_string_lossy().to_string();
                prefix_str = s.strip_prefix(r"\\?\").unwrap_or(&s).to_string();
            }
            Component::RootDir => {}
            Component::CurDir => {}
            Component::ParentDir => {
                parts.pop();
            }
            Component::Normal(os) => {
                parts.push(os.to_string_lossy().to_string());
            }
        }
    }
    let joined = if prefix_str.is_empty() {
        format!(r"\{}", parts.join(r"\"))
    } else if parts.is_empty() {
        format!(r"{}\", prefix_str)
    } else {
        format!(r"{}\{}", prefix_str, parts.join(r"\"))
    };
    joined.to_lowercase()
}

fn is_under(target_norm: &str, root: &Path) -> bool {
    let root_norm = normalize_win(root, root);
    let root_trimmed = root_norm.trim_end_matches('\\');
    if target_norm == root_trimmed || target_norm == format!(r"{}\", root_trimmed) {
        return true;
    }
    target_norm.starts_with(&format!(r"{}\", root_trimmed))
}

fn touches_agents_dir(target_norm: &str) -> bool {
    const SENSITIVE: &[&str] = &[".agents", ".agent", ".gemini", ".git", ".ssh"];
    for seg in target_norm.split('\\') {
        if SENSITIVE.contains(&seg) {
            return true;
        }
    }
    false
}

fn touches_forbidden_dir(target_norm: &str, policy: &GuardPolicy) -> bool {
    touches_agents_dir(target_norm) || is_under(target_norm, &policy.project_dir)
}

fn is_cmd_delim(c: char) -> bool {
    c.is_whitespace()
        || matches!(
            c,
            '\\' | '"' | '\'' | ';' | '|' | '&' | '(' | ')' | ',' | '=' | ':' | '<' | '>'
        )
}

fn contains_delimited_path(haystack: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return false;
    }
    for (idx, _) in haystack.match_indices(needle) {
        let before_ok = idx == 0
            || haystack[..idx]
                .chars()
                .next_back()
                .map(is_cmd_delim)
                .unwrap_or(true);
        let after_idx = idx + needle.len();
        let after_ok = after_idx == haystack.len()
            || haystack[after_idx..]
                .chars()
                .next()
                .map(is_cmd_delim)
                .unwrap_or(true);
        if before_ok && after_ok {
            return true;
        }
    }
    false
}

fn touches_forbidden_cmd(cmdline: &str, cwd: &Path, policy: &GuardPolicy) -> bool {
    let cwd_norm = normalize_win(cwd, cwd);
    if touches_forbidden_dir(&cwd_norm, policy) {
        return true;
    }
    let low = cmdline.replace('/', "\\").to_ascii_lowercase();
    let proj_norm = normalize_win(&policy.project_dir, &policy.project_dir);
    let proj_trim = proj_norm.trim_end_matches('\\');
    if contains_delimited_path(&low, proj_trim) {
        return true;
    }
    let proj_name = policy
        .project_dir
        .file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    if low.contains("agydesk-guard")
        || low.contains("agydesk.db")
        || low.contains("atolye.db")
        || low.contains("ui_session.json")
    {
        return true;
    }
    const SENSITIVE: &[&str] = &[".agents", ".agent", ".gemini", ".git", ".ssh"];
    for tok in low.split(is_cmd_delim) {
        if SENSITIVE.contains(&tok) || proj_name.as_deref() == Some(tok) {
            return true;
        }
    }
    false
}

fn is_allowed_browser_mcp_schema(target_norm: &str) -> bool {
    let low = target_norm.replace('/', "\\").to_ascii_lowercase();
    (low.contains(r"\.gemini\antigravity-cli\mcp\chrome-devtools")
        || low.contains(r"\.gemini\antigravity-cli\mcp\playwright"))
        && !low.contains("..")
}

fn is_allowed_gemini_brain_image(target_norm: &str) -> bool {
    let low = target_norm.replace('/', "\\").to_ascii_lowercase();
    if low.contains("..") {
        return false;
    }
    let in_brain = low.contains(r"\.gemini\antigravity-cli\brain\")
        || low.contains(r"\.gemini\antigravity\brain\");
    if !in_brain {
        return false;
    }
    const IMAGE_EXTS: &[&str] = &[".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg"];
    IMAGE_EXTS.iter().any(|ext| low.ends_with(ext))
}

fn match_personal_dir(target_norm: &str, policy: &GuardPolicy) -> Option<(String, String)> {
    for (key, label, dir) in &policy.personal_dirs {
        if is_under(target_norm, dir) {
            return Some((key.clone(), label.clone()));
        }
    }
    None
}

fn extract_path_arg(args: &Value) -> Option<String> {
    const KEYS: &[&str] = &[
        "Path",
        "path",
        "AbsolutePath",
        "TargetFile",
        "DirectoryPath",
        "SearchPath",
        "SearchDirectory",
        "FilePath",
        "file_path",
    ];
    for k in KEYS {
        if let Some(s) = args.get(*k).and_then(|v| v.as_str()) {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn deny(reason: &str) -> Value {
    json!({ "decision": "deny", "reason": reason })
}

fn allow() -> Value {
    json!({ "decision": "allow" })
}

#[derive(Debug, Clone)]
pub enum GuardDecision {
    Allow,
    Deny(String),
    AskApproval {
        tool: String,
        action: String,
        root_key: String,
        root_label: String,
        path: String,
        dst_path: Option<String>,
    },
}

#[allow(dead_code)]
pub fn evaluate_hook(payload: &Value, scope: &str, policy: &GuardPolicy) -> Value {
    match evaluate_hook_decision(payload, scope, policy) {
        GuardDecision::Allow => allow(),
        GuardDecision::Deny(r) => deny(&r),
        GuardDecision::AskApproval {
            tool,
            action,
            root_key,
            root_label,
            path,
            dst_path,
        } => json!({
            "decision": "ask",
            "tool": tool,
            "action": action,
            "root_key": root_key,
            "root_label": root_label,
            "path": path,
            "dst_path": dst_path,
        }),
    }
}

fn evaluate_full_approval_scope(payload: &Value, scope: &str) -> GuardDecision {
    let confirm_writes = scope == "full_confirm";
    let Some(tool_call) = payload.get("toolCall") else {
        return GuardDecision::Allow;
    };
    let raw_name = tool_call
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let name = raw_name
        .strip_prefix("cortex_step_type_")
        .unwrap_or(&raw_name);
    let args = tool_call.get("args").cloned().unwrap_or_else(|| json!({}));

    if name == "run_command" {
        let cmdline = args
            .get("CommandLine")
            .or_else(|| args.get("command_line"))
            .or_else(|| args.get("command"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if cmdline.is_empty() {
            return GuardDecision::Allow;
        }
        return GuardDecision::AskApproval {
            tool: "run_command".to_string(),
            action: "Terminal Komutu Çalıştırma".to_string(),
            root_key: "shell".to_string(),
            root_label: "Terminal (Shell)".to_string(),
            path: cmdline.to_string(),
            dst_path: None,
        };
    }

    if confirm_writes
        && matches!(
            name,
            "write_file"
                | "edit_file"
                | "write_to_file"
                | "replace_file_content"
                | "multi_replace_file_content"
        )
    {
        let target = args
            .get("Path")
            .or_else(|| args.get("path"))
            .or_else(|| args.get("TargetFile"))
            .or_else(|| args.get("target_file"))
            .and_then(|v| v.as_str())
            .unwrap_or("(dosya)")
            .trim();
        return GuardDecision::AskApproval {
            tool: name.to_string(),
            action: "Dosya Yazma / Düzenleme".to_string(),
            root_key: "write".to_string(),
            root_label: "Dosya Yazma".to_string(),
            path: target.to_string(),
            dst_path: None,
        };
    }

    if name == "call_mcp_tool"
        || name.starts_with("mcp__chrome-devtools__")
        || name.starts_with("mcp__playwright__")
    {
        let (server, tool_name, inner_args) = if name == "call_mcp_tool" {
            let srv = args
                .get("ServerName")
                .or_else(|| args.get("server_name"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            let tn = args
                .get("ToolName")
                .or_else(|| args.get("tool_name"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let ia = args
                .get("Arguments")
                .or_else(|| args.get("arguments"))
                .cloned()
                .unwrap_or_else(|| json!({}));
            (srv, tn, ia)
        } else if let Some(tn) = name.strip_prefix("mcp__chrome-devtools__") {
            ("chrome-devtools".to_string(), tn.to_string(), args.clone())
        } else {
            let tn = name.strip_prefix("mcp__playwright__").unwrap_or(name);
            ("playwright".to_string(), tn.to_string(), args.clone())
        };
        if server == "chrome-devtools" || server == "playwright" {
            let detail = inner_args
                .get("url")
                .or_else(|| inner_args.get("Url"))
                .or_else(|| inner_args.get("filePath"))
                .or_else(|| inner_args.get("text"))
                .and_then(|v| v.as_str())
                .map(|s| {
                    let t: String = s.chars().take(120).collect();
                    format!("{} → {}", tool_name, t)
                })
                .unwrap_or_else(|| format!("{} ({})", tool_name, server));
            return GuardDecision::AskApproval {
                tool: format!("{}:{}", server, tool_name),
                action: "Chrome Tarayıcı Erişimi".to_string(),
                root_key: "browser".to_string(),
                root_label: "Chrome Tarayıcı".to_string(),
                path: detail,
                dst_path: None,
            };
        }
    }

    GuardDecision::Allow
}

pub fn evaluate_hook_decision(payload: &Value, scope: &str, policy: &GuardPolicy) -> GuardDecision {
    if scope == "full_smart" || scope == "full_confirm" {
        return evaluate_full_approval_scope(payload, scope);
    }
    // Only enforce restrictions for AgyNote (`restricted`) and AgyStudy (`study`) sessions.
    if scope != "restricted" && scope != "study" {
        return GuardDecision::Allow;
    }
    let allow_personal = scope == "study";

    let tool_call = match payload.get("toolCall") {
        Some(tc) => tc,
        None => {
            return GuardDecision::Deny(
                "AgyNote/AgyStudy güvenlik kalkanı: geçersiz araç çağrısı.".to_string(),
            )
        }
    };
    let raw_name = tool_call
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let name = raw_name
        .strip_prefix("cortex_step_type_")
        .unwrap_or(&raw_name);
    let args = tool_call.get("args").cloned().unwrap_or_else(|| json!({}));
    let cwd = payload
        .get("cwd")
        .and_then(|v| v.as_str())
        .map(PathBuf::from)
        .unwrap_or_else(|| policy.vault_dir.clone());

    // 1. Read-only web search (no download/upload capability) & built-in image generation
    if name == "search_web" || name == "generate_image" {
        return GuardDecision::Allow;
    }

    // 2. Image generation subagent ONLY (block self/research/other subagents)
    if name == "invoke_subagent" {
        let tname = args
            .get("TypeName")
            .or_else(|| args.get("type_name"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if tname == "image-generator" {
            return GuardDecision::Allow;
        }
        return GuardDecision::Deny(
            "AgyNote/AgyStudy kısıtlı modda: yalnızca image-generator alt ajanı kullanılabilir."
                .to_string(),
        );
    }

    // 3. Read / search tools -> auto-allowed inside VAULT_DIR or DRIVE_DIR;
    //    approval-gated for personal dirs in AgyStudy (`study` scope).
    if matches!(
        name,
        "read_file"
            | "view_file"
            | "view_file_outline"
            | "view_code_item"
            | "find_by_name"
            | "grep_search"
            | "list_dir"
    ) {
        let Some(pstr) = extract_path_arg(&args) else {
            return GuardDecision::Deny(
                "AgyNote/AgyStudy kısıtlı modda: dosya/klasör yolu belirtilmelidir.".to_string(),
            );
        };
        let norm = normalize_win(Path::new(&pstr), &cwd);
        if is_allowed_browser_mcp_schema(&norm) {
            return GuardDecision::Allow;
        }
        if matches!(name, "read_file" | "view_file") && is_allowed_gemini_brain_image(&norm) {
            return GuardDecision::Allow;
        }
        if touches_forbidden_dir(&norm, policy) {
            return GuardDecision::Deny(
                "AgyNote/AgyStudy güvenlik kalkanı: proje ve yapılandırma klasörlerine erişim kapalıdır. Proje işleri için AgyAI sekmesini kullanın.".to_string(),
            );
        }
        let in_vault = is_under(&norm, &policy.vault_dir);
        let in_drive = policy
            .drive_dir
            .as_ref()
            .map(|d| is_under(&norm, d))
            .unwrap_or(false);
        if in_vault || in_drive {
            return GuardDecision::Allow;
        }
        if allow_personal {
            if let Some((rk, rl)) = match_personal_dir(&norm, policy) {
                let disp = resolve_win_preserve_case(Path::new(&pstr), &cwd)
                    .to_string_lossy()
                    .to_string();
                return GuardDecision::AskApproval {
                    tool: name.to_string(),
                    action: "Okuma / Listeleme".to_string(),
                    root_key: rk,
                    root_label: rl,
                    path: disp,
                    dst_path: None,
                };
            }
        }
        return GuardDecision::Deny(
            "AgyNote/AgyStudy kısıtlı modda: yalnızca AgyDesk kasası ve Google Drive (AgyStudy'de onaylı kişisel klasörler) okunabilir. Proje/sistem dosyaları için AgyAI sekmesini kullanın.".to_string(),
        );
    }

    // 4. Write / edit tools -> auto-allowed inside VAULT_DIR or DRIVE_VAULT_DIR;
    //    approval-gated for personal dirs & personal Drive in AgyStudy (`study` scope).
    if matches!(
        name,
        "write_file"
            | "write_to_file"
            | "edit_file"
            | "replace_file_content"
            | "multi_replace_file_content"
    ) {
        let Some(pstr) = extract_path_arg(&args) else {
            return GuardDecision::Deny(
                "AgyNote/AgyStudy kısıtlı modda: hedef dosya yolu belirtilmelidir.".to_string(),
            );
        };
        let norm = normalize_win(Path::new(&pstr), &cwd);
        if touches_forbidden_dir(&norm, policy) {
            return GuardDecision::Deny(
                "AgyNote/AgyStudy güvenlik kalkanı: proje ve yapılandırma dosyaları değiştirilemez."
                    .to_string(),
            );
        }
        let in_vault = is_under(&norm, &policy.vault_dir);
        let in_drive_vault = policy
            .drive_vault_dir
            .as_ref()
            .map(|d| is_under(&norm, d))
            .unwrap_or(false);
        if in_vault || in_drive_vault {
            return GuardDecision::Allow;
        }
        if allow_personal {
            let disp = resolve_win_preserve_case(Path::new(&pstr), &cwd)
                .to_string_lossy()
                .to_string();
            if let Some((rk, rl)) = match_personal_dir(&norm, policy) {
                return GuardDecision::AskApproval {
                    tool: name.to_string(),
                    action: "Yazma / Düzenleme".to_string(),
                    root_key: rk,
                    root_label: rl,
                    path: disp,
                    dst_path: None,
                };
            }
            let in_drive = policy
                .drive_dir
                .as_ref()
                .map(|d| is_under(&norm, d))
                .unwrap_or(false);
            if in_drive {
                return GuardDecision::AskApproval {
                    tool: name.to_string(),
                    action: "Google Drive Yazma / Düzenleme".to_string(),
                    root_key: "drive".to_string(),
                    root_label: "Google Drive".to_string(),
                    path: disp,
                    dst_path: None,
                };
            }
        }
        return GuardDecision::Deny(
            "AgyNote/AgyStudy kısıtlı modda: yazma/düzenleme yalnızca AgyDesk_Belgeler kasası ve G:\\Drive'ım\\AgyDesk_Belgeler içinde (AgyStudy'de onaylı kişisel klasörlerde) yapılabilir.".to_string(),
        );
    }

    // 4b. Sandboxed agydesk-guard helpers (auto-allowed in Vault/Drive, approval-gated in personal dirs)
    //     + approval-gated general shell commands in AgyStudy (`study` scope) outside forbidden project/config dirs.
    if name == "run_command" {
        let cmdline = args
            .get("CommandLine")
            .or_else(|| args.get("command_line"))
            .or_else(|| args.get("command"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if let Some((mode, src_p, dst_p, approval)) =
            parse_safe_guard_cmd(cmdline, &cwd, policy, allow_personal)
        {
            if let Some((rk, rl)) = approval {
                let action = match mode.as_str() {
                    "--list" => "Klasör Listeleme",
                    "--read-doc" | "--read" => "Belge Okuma",
                    "--copy" => "Kopyalama",
                    "--move" => "Taşıma",
                    "--sync" => "Klasör Senkronizasyonu",
                    "--md-to-pdf" | "--html-to-pdf" => "PDF Dönüşümü",
                    _ => "Dosya İşlemi",
                };
                return GuardDecision::AskApproval {
                    tool: format!("agydesk-guard {}", mode),
                    action: action.to_string(),
                    root_key: rk,
                    root_label: rl,
                    path: src_p.to_string_lossy().to_string(),
                    dst_path: dst_p.map(|p| p.to_string_lossy().to_string()),
                };
            }
            return GuardDecision::Allow;
        }
        if let Some(tokens) = split_simple_tokens(cmdline.trim()) {
            if let Some(first) = tokens.first() {
                let first_low = first.replace('/', "\\").to_ascii_lowercase();
                if first_low.ends_with("agydesk-guard.exe") || first_low.ends_with("agydesk-guard") {
                    let guard_exe = policy.project_dir.join("agydesk-guard.exe");
                    let expected_low = guard_exe
                        .to_string_lossy()
                        .replace('/', "\\")
                        .to_ascii_lowercase();
                    if first_low != expected_low {
                        return GuardDecision::Deny(format!(
                            "agydesk-guard.exe yolu değişti (eski yol artık geçersiz). Aynı komutu şu güncel yolla hemen tekrar çalıştır: `{}` (ör: `{} --list \"...\"` veya `--read-doc`).",
                            guard_exe.display(),
                            guard_exe.display()
                        ));
                    }
                }
            }
        }
        if allow_personal {
            let trimmed = cmdline.trim();
            if trimmed.is_empty() || touches_forbidden_cmd(trimmed, &cwd, policy) {
                return GuardDecision::Deny(
                    "AgyStudy güvenlik kalkanı: proje klasörleri (agydesk, agydesk.db, agydesk-guard) ve yapılandırma klasörlerine (.git, .agents, .gemini, .ssh) dokunan terminal komutları kapalıdır. Proje işleri için AgyAI sekmesini kullanın.".to_string(),
                );
            }
            return GuardDecision::AskApproval {
                tool: "run_command".to_string(),
                action: "Terminal Komutu Çalıştırma".to_string(),
                root_key: "shell".to_string(),
                root_label: "Terminal (Shell)".to_string(),
                path: trimmed.to_string(),
                dst_path: None,
            };
        }
        let guard_exe = crate::config::ROOT.join("agydesk-guard.exe");
        return GuardDecision::Deny(format!(
            "AgyNote kısıtlı modda: genel terminal komutları kapalıdır. Yalnızca `{}` ile `--read-doc`, `--list`, `--md-to-pdf`, `--html-to-pdf`, `--copy`, `--move`, `--sync`, `--cal-list`, `--cal-add-file`, `--cal-update-file`, `--cal-del`, `--task-list`, `--task-add-file`, `--task-done`, `--task-eval`, `--task-del` izinlidir. Genel terminal için AgyAI sekmesini kullanın.",
            guard_exe.display()
        ));
    }

    // 4c. Browser MCP tools (`chrome-devtools`, `playwright`) in AgyNote & AgyStudy -> approval-gated
    if name == "call_mcp_tool" || name.starts_with("mcp__chrome-devtools__") || name.starts_with("mcp__playwright__") {
        let (server, tool_name, inner_args) = if name == "call_mcp_tool" {
            let srv = args
                .get("ServerName")
                .or_else(|| args.get("server_name"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            let tn = args
                .get("ToolName")
                .or_else(|| args.get("tool_name"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let ia = args.get("Arguments").or_else(|| args.get("arguments")).cloned().unwrap_or_else(|| json!({}));
            (srv, tn, ia)
        } else if let Some(tn) = name.strip_prefix("mcp__chrome-devtools__") {
            ("chrome-devtools".to_string(), tn.to_string(), args.clone())
        } else {
            let tn = name.strip_prefix("mcp__playwright__").unwrap_or(name);
            ("playwright".to_string(), tn.to_string(), args.clone())
        };
        if server == "chrome-devtools" || server == "playwright" {
            let args_str = inner_args.to_string();
            if touches_forbidden_cmd(&args_str, &cwd, policy) {
                return GuardDecision::Deny(
                    "AgyStudy güvenlik kalkanı: tarayıcı aracıyla proje veya yapılandırma dosyalarına erişilemez.".to_string(),
                );
            }
            let detail = inner_args
                .get("url")
                .or_else(|| inner_args.get("Url"))
                .or_else(|| inner_args.get("filePath"))
                .or_else(|| inner_args.get("text"))
                .and_then(|v| v.as_str())
                .map(|s| {
                    let t: String = s.chars().take(120).collect();
                    format!("{} → {}", tool_name, t)
                })
                .unwrap_or_else(|| format!("{} ({})", tool_name, server));
            return GuardDecision::AskApproval {
                tool: format!("{}:{}", server, tool_name),
                action: "Chrome Tarayıcı Erişimi".to_string(),
                root_key: "browser".to_string(),
                root_label: "Chrome Tarayıcı".to_string(),
                path: detail,
                dst_path: None,
            };
        }
    }

    // 5. Everything else (non-browser MCP/graphify, swarm, run_workflow, schedule, etc.) -> HARD DENY
    if allow_personal {
        return GuardDecision::Deny(
            "AgyStudy çalışma modunda bu araç kapalıdır. Python/PowerShell/MATLAB komutları (PPTX/DOCX/XLSX üretimi dahil) için `run_command`, açık Chrome penceresi için `chrome-devtools` MCP kullanıcı onayı ile kullanılabilir; proje/sistem işleri için AgyAI sekmesini kullanın.".to_string(),
        );
    }
    GuardDecision::Deny(
        "AgyNote kısıtlı modda: genel terminal, proje değişikliği ve tarayıcı dışı MCP araçları kapalıdır. AgyCal için `agydesk-guard.exe --cal-list/--cal-add-file/--cal-del`, açık Chrome için `chrome-devtools` MCP kullanılabilir; tam erişim için AgyAI sekmesini kullanın.".to_string(),
    )
}

fn split_simple_tokens(cmd: &str) -> Option<Vec<String>> {
    // Reject any shell chaining / redirection / subshell / env-expansion metacharacters
    const FORBIDDEN: &[char] = &[';', '|', '&', '>', '<', '`', '$', '(', ')', '\n', '\r', '%'];
    if cmd.chars().any(|c| FORBIDDEN.contains(&c)) {
        return None;
    }
    let mut tokens = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for ch in cmd.chars() {
        match quote {
            Some(q) if ch == q => {
                quote = None;
            }
            Some(_) => cur.push(ch),
            None if ch == '"' || ch == '\'' => {
                quote = Some(ch);
            }
            None if ch.is_whitespace() => {
                if !cur.is_empty() {
                    tokens.push(std::mem::take(&mut cur));
                }
            }
            None => cur.push(ch),
        }
    }
    if quote.is_some() {
        return None;
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }
    Some(tokens)
}

fn validate_pdf_paths(
    mode: &str,
    in_raw: &str,
    out_raw: &str,
    cwd: &Path,
    policy: &GuardPolicy,
    allow_personal: bool,
) -> Option<(PathBuf, PathBuf, Option<(String, String)>)> {
    let in_norm = normalize_win(Path::new(in_raw), cwd);
    let out_norm = normalize_win(Path::new(out_raw), cwd);
    if touches_forbidden_dir(&in_norm, policy) || touches_forbidden_dir(&out_norm, policy) {
        return None;
    }
    let in_low = in_norm.to_ascii_lowercase();
    let out_low = out_norm.to_ascii_lowercase();
    let valid_in_ext = match mode {
        "--md-to-pdf" => in_low.ends_with(".md"),
        "--html-to-pdf" => in_low.ends_with(".html") || in_low.ends_with(".htm"),
        _ => false,
    };
    if !valid_in_ext || !out_low.ends_with(".pdf") {
        return None;
    }
    let in_auto = is_under(&in_norm, &policy.vault_dir)
        || policy
            .drive_dir
            .as_ref()
            .map(|d| is_under(&in_norm, d))
            .unwrap_or(false);
    let out_auto = is_under(&out_norm, &policy.vault_dir)
        || policy
            .drive_vault_dir
            .as_ref()
            .map(|d| is_under(&out_norm, d))
            .unwrap_or(false);
    let mut approval: Option<(String, String)> = None;
    let in_ok = if in_auto {
        true
    } else if allow_personal {
        if let Some(p) = match_personal_dir(&in_norm, policy) {
            approval = Some(p);
            true
        } else {
            false
        }
    } else {
        false
    };
    let out_ok = if out_auto {
        true
    } else if allow_personal {
        if let Some(p) = match_personal_dir(&out_norm, policy) {
            approval = Some(p);
            true
        } else if policy
            .drive_dir
            .as_ref()
            .map(|d| is_under(&out_norm, d))
            .unwrap_or(false)
        {
            approval = Some(("drive".to_string(), "Google Drive".to_string()));
            true
        } else {
            false
        }
    } else {
        false
    };
    if in_ok && out_ok {
        Some((
            resolve_win_preserve_case(Path::new(in_raw), cwd),
            resolve_win_preserve_case(Path::new(out_raw), cwd),
            approval,
        ))
    } else {
        None
    }
}

/// Lexically resolve `.` and `..` while preserving original filename casing on Windows.
fn resolve_win_preserve_case(p: &Path, base: &Path) -> PathBuf {
    let abs = if p.is_absolute() {
        p.to_path_buf()
    } else {
        base.join(p)
    };
    let mut parts: Vec<String> = Vec::new();
    let mut prefix_str = String::new();
    for comp in abs.components() {
        match comp {
            Component::Prefix(pr) => {
                let s = pr.as_os_str().to_string_lossy().to_string();
                prefix_str = s.strip_prefix(r"\\?\").unwrap_or(&s).to_string();
            }
            Component::RootDir | Component::CurDir => {}
            Component::ParentDir => {
                parts.pop();
            }
            Component::Normal(os) => {
                parts.push(os.to_string_lossy().to_string());
            }
        }
    }
    if prefix_str.is_empty() {
        PathBuf::from(format!(r"\{}", parts.join(r"\")))
    } else if parts.is_empty() {
        PathBuf::from(format!(r"{}\", prefix_str))
    } else {
        PathBuf::from(format!(r"{}\{}", prefix_str, parts.join(r"\")))
    }
}

fn validate_file_op_paths(
    mode: &str,
    src_raw: &str,
    dst_raw: &str,
    cwd: &Path,
    policy: &GuardPolicy,
    allow_personal: bool,
) -> Option<(PathBuf, PathBuf, Option<(String, String)>)> {
    let src_norm = normalize_win(Path::new(src_raw), cwd);
    let dst_norm = normalize_win(Path::new(dst_raw), cwd);
    let src_brain_image = mode == "--copy" && is_allowed_gemini_brain_image(&src_norm);
    if (!src_brain_image && touches_forbidden_dir(&src_norm, policy))
        || touches_forbidden_dir(&dst_norm, policy)
    {
        return None;
    }
    // Reject copying/moving/syncing a directory into itself
    let src_trim = src_norm.trim_end_matches('\\');
    let dst_trim = dst_norm.trim_end_matches('\\');
    if dst_trim == src_trim || dst_trim.starts_with(&format!(r"{}\", src_trim)) {
        return None;
    }
    let src_in_vault = is_under(&src_norm, &policy.vault_dir);
    let src_in_drive = policy
        .drive_dir
        .as_ref()
        .map(|d| is_under(&src_norm, d))
        .unwrap_or(false);
    let src_in_drive_vault = policy
        .drive_vault_dir
        .as_ref()
        .map(|d| is_under(&src_norm, d))
        .unwrap_or(false);

    let mut approval: Option<(String, String)> = None;

    // `--move` modifies source (removes it), so auto-allow only if writable (VAULT_DIR or DRIVE_VAULT_DIR)
    let src_auto = match mode {
        "--copy" => src_in_vault || src_in_drive || src_brain_image,
        "--sync" => src_in_vault || src_in_drive,
        "--move" => src_in_vault || src_in_drive_vault,
        _ => false,
    };
    let src_ok = if src_auto {
        true
    } else if allow_personal {
        if let Some(p) = match_personal_dir(&src_norm, policy) {
            approval = Some(p);
            true
        } else if mode == "--move" && src_in_drive {
            approval = Some(("drive".to_string(), "Google Drive".to_string()));
            true
        } else {
            false
        }
    } else {
        false
    };

    let dst_auto = is_under(&dst_norm, &policy.vault_dir)
        || policy
            .drive_vault_dir
            .as_ref()
            .map(|d| is_under(&dst_norm, d))
            .unwrap_or(false);
    let dst_ok = if dst_auto {
        true
    } else if allow_personal {
        if let Some(p) = match_personal_dir(&dst_norm, policy) {
            approval = Some(p);
            true
        } else if policy
            .drive_dir
            .as_ref()
            .map(|d| is_under(&dst_norm, d))
            .unwrap_or(false)
        {
            approval = Some(("drive".to_string(), "Google Drive".to_string()));
            true
        } else {
            false
        }
    } else {
        false
    };

    if src_ok && dst_ok {
        Some((
            resolve_win_preserve_case(Path::new(src_raw), cwd),
            resolve_win_preserve_case(Path::new(dst_raw), cwd),
            approval,
        ))
    } else {
        None
    }
}

fn validate_list_path(
    dir_raw: &str,
    cwd: &Path,
    policy: &GuardPolicy,
    allow_personal: bool,
) -> Option<(PathBuf, Option<(String, String)>)> {
    let norm = normalize_win(Path::new(dir_raw), cwd);
    if touches_forbidden_dir(&norm, policy) {
        return None;
    }
    let in_vault = is_under(&norm, &policy.vault_dir);
    let in_drive = policy
        .drive_dir
        .as_ref()
        .map(|d| is_under(&norm, d))
        .unwrap_or(false);
    if in_vault || in_drive {
        return Some((resolve_win_preserve_case(Path::new(dir_raw), cwd), None));
    }
    if allow_personal {
        if let Some(p) = match_personal_dir(&norm, policy) {
            return Some((resolve_win_preserve_case(Path::new(dir_raw), cwd), Some(p)));
        }
    }
    None
}

fn validate_json_payload_path(
    file_raw: &str,
    cwd: &Path,
    policy: &GuardPolicy,
    allow_personal: bool,
) -> Option<(PathBuf, Option<(String, String)>)> {
    let base_cwd = if Path::new(file_raw).is_absolute() {
        cwd
    } else {
        policy.vault_dir.as_path()
    };
    let norm = normalize_win(Path::new(file_raw), base_cwd);
    if touches_forbidden_dir(&norm, policy) || !norm.ends_with(".json") {
        return None;
    }
    let in_vault = is_under(&norm, &policy.vault_dir);
    let in_drive = policy
        .drive_dir
        .as_ref()
        .map(|d| is_under(&norm, d))
        .unwrap_or(false);
    let in_drive_vault = policy
        .drive_vault_dir
        .as_ref()
        .map(|d| is_under(&norm, d))
        .unwrap_or(false);
    let in_temp = is_under(&norm, &std::env::temp_dir());
    if in_vault || in_drive || in_drive_vault || in_temp {
        return Some((resolve_win_preserve_case(Path::new(file_raw), base_cwd), None));
    }
    if allow_personal {
        if let Some(p) = match_personal_dir(&norm, policy) {
            return Some((resolve_win_preserve_case(Path::new(file_raw), base_cwd), Some(p)));
        }
    }
    None
}

fn validate_read_doc_path(
    file_raw: &str,
    cwd: &Path,
    policy: &GuardPolicy,
    allow_personal: bool,
) -> Option<(PathBuf, Option<(String, String)>)> {
    let norm = normalize_win(Path::new(file_raw), cwd);
    if touches_forbidden_dir(&norm, policy) {
        return None;
    }
    const ALLOWED_EXTS: &[&str] = &[
        ".docx", ".doc", ".pptx", ".ppsx", ".ppt", ".pps", ".xlsx", ".xls", ".odt", ".ods", ".odp",
        ".slx", ".rtf", ".csv", ".txt", ".md", ".json",
    ];
    if !ALLOWED_EXTS.iter().any(|e| norm.ends_with(e)) {
        return None;
    }
    let in_vault = is_under(&norm, &policy.vault_dir);
    let in_drive = policy
        .drive_dir
        .as_ref()
        .map(|d| is_under(&norm, d))
        .unwrap_or(false);
    if in_vault || in_drive {
        return Some((resolve_win_preserve_case(Path::new(file_raw), cwd), None));
    }
    if allow_personal {
        if let Some(p) = match_personal_dir(&norm, policy) {
            return Some((resolve_win_preserve_case(Path::new(file_raw), cwd), Some(p)));
        }
    }
    None
}

fn parse_safe_guard_cmd(
    cmdline: &str,
    cwd: &Path,
    policy: &GuardPolicy,
    allow_personal: bool,
) -> Option<(String, PathBuf, Option<PathBuf>, Option<(String, String)>)> {
    let tokens = split_simple_tokens(cmdline.trim())?;
    if tokens.len() < 2 || tokens.len() > 4 {
        return None;
    }
    let exe_norm = tokens[0].replace('/', "\\").to_ascii_lowercase();
    let expected_exe = crate::config::ROOT
        .join("agydesk-guard.exe")
        .to_string_lossy()
        .replace('/', "\\")
        .to_ascii_lowercase();
    let policy_exe = policy
        .project_dir
        .join("agydesk-guard.exe")
        .to_string_lossy()
        .replace('/', "\\")
        .to_ascii_lowercase();
    if exe_norm != expected_exe && exe_norm != policy_exe {
        return None;
    }
    let mode = tokens[1].as_str();
    match (tokens.len(), mode) {
        (2, "--cal-list") | (2, "--task-list") => {
            Some((mode.to_string(), PathBuf::from("agydesk.db"), None, None))
        }
        (3, "--cal-add-file") | (3, "--cal-update-file") | (3, "--task-add-file") => {
            let (file_p, appr) = validate_json_payload_path(&tokens[2], cwd, policy, allow_personal)?;
            Some((mode.to_string(), file_p, None, appr))
        }
        (3, "--cal-del") | (3, "--task-done") | (3, "--task-del") => {
            let id = tokens[2].trim();
            if id.parse::<i64>().is_ok() {
                Some((mode.to_string(), PathBuf::from(id), None, None))
            } else {
                None
            }
        }
        (4, "--task-eval") => {
            let id = tokens[2].trim();
            let res = tokens[3].trim();
            if id.parse::<i64>().is_ok() && matches!(res, "met" | "failed" | "skip" | "reset") {
                Some((mode.to_string(), PathBuf::from(id), Some(PathBuf::from(res)), None))
            } else {
                None
            }
        }
        (3, "--list") => {
            let (dir_p, appr) = validate_list_path(&tokens[2], cwd, policy, allow_personal)?;
            Some((mode.to_string(), dir_p, None, appr))
        }
        (3, "--read-doc" | "--read") => {
            let (file_p, appr) = validate_read_doc_path(&tokens[2], cwd, policy, allow_personal)?;
            Some((mode.to_string(), file_p, None, appr))
        }
        (4, "--md-to-pdf" | "--html-to-pdf") => {
            let (in_p, out_p, appr) =
                validate_pdf_paths(mode, &tokens[2], &tokens[3], cwd, policy, allow_personal)?;
            Some((mode.to_string(), in_p, Some(out_p), appr))
        }
        (4, "--copy" | "--move" | "--sync") => {
            let (src_p, dst_p, appr) =
                validate_file_op_paths(mode, &tokens[2], &tokens[3], cwd, policy, allow_personal)?;
            Some((mode.to_string(), src_p, Some(dst_p), appr))
        }
        _ => None,
    }
}

fn html_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(ch),
        }
    }
    out
}

fn render_inline_md(raw: &str) -> String {
    let s = html_escape(raw);
    // Inline code `...`
    let mut out = String::new();
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '`' {
            let mut code = String::new();
            let mut closed = false;
            while let Some(cc) = chars.next() {
                if cc == '`' {
                    closed = true;
                    break;
                }
                code.push(cc);
            }
            if closed {
                out.push_str("<code>");
                out.push_str(&code);
                out.push_str("</code>");
            } else {
                out.push('`');
                out.push_str(&code);
            }
        } else {
            out.push(c);
        }
    }
    // Bold **...**
    let mut bold_out = String::new();
    let parts: Vec<&str> = out.split("**").collect();
    for (i, p) in parts.iter().enumerate() {
        if i % 2 == 1 && i + 1 < parts.len() {
            bold_out.push_str("<strong>");
            bold_out.push_str(p);
            bold_out.push_str("</strong>");
        } else {
            bold_out.push_str(p);
        }
    }
    bold_out
}

fn markdown_to_a4_html(title: &str, md: &str) -> String {
    let mut body = String::new();
    let lines: Vec<&str> = md.lines().collect();
    let mut i = 0usize;
    let mut in_code = false;
    let mut in_ul = false;
    let mut in_ol = false;

    let close_lists = |body: &mut String, in_ul: &mut bool, in_ol: &mut bool| {
        if *in_ul {
            body.push_str("</ul>\n");
            *in_ul = false;
        }
        if *in_ol {
            body.push_str("</ol>\n");
            *in_ol = false;
        }
    };

    while i < lines.len() {
        let line = lines[i];
        let t = line.trim();

        if t.starts_with("```") {
            close_lists(&mut body, &mut in_ul, &mut in_ol);
            if in_code {
                body.push_str("</code></pre>\n");
                in_code = false;
            } else {
                body.push_str("<pre><code>");
                in_code = true;
            }
            i += 1;
            continue;
        }
        if in_code {
            body.push_str(&html_escape(line));
            body.push('\n');
            i += 1;
            continue;
        }
        if t.is_empty() {
            close_lists(&mut body, &mut in_ul, &mut in_ol);
            i += 1;
            continue;
        }
        if t == "---" || t == "***" {
            close_lists(&mut body, &mut in_ul, &mut in_ol);
            body.push_str("<hr/>\n");
            i += 1;
            continue;
        }
        // Markdown table
        if t.starts_with('|') && i + 1 < lines.len() && lines[i + 1].trim().contains("---") {
            close_lists(&mut body, &mut in_ul, &mut in_ol);
            let headers: Vec<&str> = t.trim_matches('|').split('|').map(|s| s.trim()).collect();
            body.push_str("<table><thead><tr>");
            for h in headers {
                body.push_str("<th>");
                body.push_str(&render_inline_md(h));
                body.push_str("</th>");
            }
            body.push_str("</tr></thead><tbody>\n");
            i += 2;
            while i < lines.len() && lines[i].trim().starts_with('|') {
                let cols: Vec<&str> = lines[i]
                    .trim()
                    .trim_matches('|')
                    .split('|')
                    .map(|s| s.trim())
                    .collect();
                body.push_str("<tr>");
                for c in cols {
                    body.push_str("<td>");
                    body.push_str(&render_inline_md(c));
                    body.push_str("</td>");
                }
                body.push_str("</tr>\n");
                i += 1;
            }
            body.push_str("</tbody></table>\n");
            continue;
        }
        // Headings
        if let Some(h) = t.strip_prefix("#### ") {
            close_lists(&mut body, &mut in_ul, &mut in_ol);
            body.push_str(&format!("<h4>{}</h4>\n", render_inline_md(h)));
            i += 1;
            continue;
        }
        if let Some(h) = t.strip_prefix("### ") {
            close_lists(&mut body, &mut in_ul, &mut in_ol);
            body.push_str(&format!("<h3>{}</h3>\n", render_inline_md(h)));
            i += 1;
            continue;
        }
        if let Some(h) = t.strip_prefix("## ") {
            close_lists(&mut body, &mut in_ul, &mut in_ol);
            body.push_str(&format!("<h2>{}</h2>\n", render_inline_md(h)));
            i += 1;
            continue;
        }
        if let Some(h) = t.strip_prefix("# ") {
            close_lists(&mut body, &mut in_ul, &mut in_ol);
            body.push_str(&format!("<h1>{}</h1>\n", render_inline_md(h)));
            i += 1;
            continue;
        }
        if let Some(q) = t.strip_prefix("> ") {
            close_lists(&mut body, &mut in_ul, &mut in_ol);
            body.push_str(&format!("<blockquote>{}</blockquote>\n", render_inline_md(q)));
            i += 1;
            continue;
        }
        // Unordered list / checklist
        if let Some(item) = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")) {
            if in_ol {
                body.push_str("</ol>\n");
                in_ol = false;
            }
            if !in_ul {
                body.push_str("<ul>\n");
                in_ul = true;
            }
            let rendered = if let Some(rest) = item.strip_prefix("[x] ").or_else(|| item.strip_prefix("[X] ")) {
                format!("<span class=\"ok\">☑</span> {}", render_inline_md(rest))
            } else if let Some(rest) = item.strip_prefix("[ ] ") {
                format!("☐ {}", render_inline_md(rest))
            } else {
                render_inline_md(item)
            };
            body.push_str(&format!("<li>{}</li>\n", rendered));
            i += 1;
            continue;
        }
        // Ordered list (e.g. "1. ")
        if let Some(dot) = t.find(". ") {
            if dot > 0 && dot <= 3 && t[..dot].chars().all(|c| c.is_ascii_digit()) {
                if in_ul {
                    body.push_str("</ul>\n");
                    in_ul = false;
                }
                if !in_ol {
                    body.push_str("<ol>\n");
                    in_ol = true;
                }
                body.push_str(&format!("<li>{}</li>\n", render_inline_md(&t[dot + 2..])));
                i += 1;
                continue;
            }
        }

        close_lists(&mut body, &mut in_ul, &mut in_ol);
        body.push_str(&format!("<p>{}</p>\n", render_inline_md(t)));
        i += 1;
    }
    if in_code {
        body.push_str("</code></pre>\n");
    }
    close_lists(&mut body, &mut in_ul, &mut in_ol);

    format!(
        r#"<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8"/>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;"/>
<title>{}</title>
<style>
@page {{ size: A4; margin: 16mm 15mm; }}
body {{ font-family: 'Segoe UI', Arial, sans-serif; font-size: 10.5pt; line-height: 1.5; color: #1a1f2c; }}
h1 {{ font-size: 17pt; color: #0f2a4a; border-bottom: 2px solid #2563eb; padding-bottom: 4px; margin-top: 0; }}
h2 {{ font-size: 13.5pt; color: #1e3a8a; border-bottom: 1px solid #cbd5e1; padding-bottom: 2px; margin-top: 16px; page-break-after: avoid; }}
h3 {{ font-size: 11.5pt; color: #1e40af; margin-top: 12px; page-break-after: avoid; }}
h4 {{ font-size: 10.5pt; color: #334155; margin-top: 10px; page-break-after: avoid; }}
p {{ margin: 5px 0; }}
ul, ol {{ margin: 4px 0 8px 20px; padding: 0; }}
li {{ margin: 2px 0; }}
blockquote {{ margin: 8px 0; padding: 6px 12px; border-left: 3px solid #2563eb; background: #f1f5f9; color: #334155; }}
code {{ font-family: Consolas, monospace; background: #f1f5f9; padding: 1px 4px; border-radius: 3px; font-size: 9.5pt; }}
pre {{ background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 8px 10px; overflow-x: auto; page-break-inside: avoid; }}
pre code {{ background: none; padding: 0; }}
table {{ width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 9.5pt; page-break-inside: avoid; }}
th, td {{ border: 1px solid #cbd5e1; padding: 5px 7px; text-align: left; vertical-align: top; }}
th {{ background: #eff6ff; color: #1e3a8a; font-weight: 600; }}
hr {{ border: none; border-top: 1px solid #cbd5e1; margin: 12px 0; }}
.ok {{ color: #15803d; font-weight: 700; }}
</style>
</head>
<body>
{}
</body>
</html>"#,
        html_escape(title),
        body
    )
}

fn find_edge_browser() -> Option<PathBuf> {
    let candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ];
    for c in candidates {
        let p = PathBuf::from(c);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

/// Strictly sandboxed local PDF exporter: `agydesk-guard.exe --md-to-pdf <in.md> <out.pdf>`
/// or `agydesk-guard.exe --html-to-pdf <in.html> <out.pdf>`.
#[allow(dead_code)]
pub fn run_pdf_export(mode: &str, in_arg: &str, out_arg: &str) -> i32 {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let policy = GuardPolicy::from_config();
    let allow_personal = std::env::var("AGYDESK_SCOPE").ok().as_deref() == Some("study");
    let cwd = std::env::current_dir().unwrap_or_else(|_| policy.vault_dir.clone());
    let Some((in_path, out_path, _)) =
        validate_pdf_paths(mode, in_arg, out_arg, &cwd, &policy, allow_personal)
    else {
        eprintln!("HATA: Yalnızca AgyDesk kasası veya izinli klasörler içindeki .md/.html -> .pdf dönüşümüne izin verilir.");
        return 2;
    };
    let Ok(raw) = std::fs::read_to_string(&in_path) else {
        eprintln!("HATA: Girdi dosyası okunamadı: {}", in_path.display());
        return 3;
    };
    let Some(browser) = find_edge_browser() else {
        eprintln!("HATA: PDF motoru (Microsoft Edge / Chrome) bulunamadı.");
        return 4;
    };
    if let Some(parent) = out_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let title = in_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("AgyDesk_Belge");
    let html_content = if mode == "--md-to-pdf" {
        markdown_to_a4_html(title, &raw)
    } else {
        // Inject strict CSP to block network/file exfiltration inside headless browser
        let csp = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:;\"/>";
        if let Some(idx) = raw.to_ascii_lowercase().find("<head>") {
            let mut s = String::with_capacity(raw.len() + csp.len());
            s.push_str(&raw[..idx + 6]);
            s.push_str(csp);
            s.push_str(&raw[idx + 6..]);
            s
        } else {
            format!("<!DOCTYPE html><html><head><meta charset=\"utf-8\"/>{}</head><body>{}</body></html>", csp, raw)
        }
    };

    let tmp_html = std::env::temp_dir().join(format!("agydesk_pdf_{}.html", std::process::id()));
    if let Err(e) = std::fs::write(&tmp_html, html_content.as_bytes()) {
        eprintln!("HATA: Geçici HTML yazılamadı: {}", e);
        return 5;
    }

    let file_url = format!(
        "file:///{}",
        tmp_html.to_string_lossy().replace('\\', "/")
    );
    let pdf_flag = format!("--print-to-pdf={}", out_path.to_string_lossy());
    let status = std::process::Command::new(&browser)
        .args([
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            "--no-pdf-header-footer",
            &pdf_flag,
            &file_url,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    let _ = std::fs::remove_file(&tmp_html);

    match status {
        Ok(out) if out.status.success() && out_path.exists() => {
            let sz = std::fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
            if sz > 0 {
                println!("OK: PDF oluşturuldu ({} bayt): {}", sz, out_path.display());
                return 0;
            }
            eprintln!("HATA: PDF dosyası boş oluştu.");
            6
        }
        Ok(out) => {
            eprintln!(
                "HATA: PDF üretimi başarısız (kod {:?}): {}",
                out.status.code(),
                String::from_utf8_lossy(&out.stderr).trim()
            );
            7
        }
        Err(e) => {
            eprintln!("HATA: PDF motoru başlatılamadı: {}", e);
            8
        }
    }
}

fn is_agents_entry(name: &std::ffi::OsStr) -> bool {
    let s = name.to_string_lossy().to_ascii_lowercase();
    s == ".agents" || s == ".agent"
}

fn copy_dir_recursive(src: &Path, dst: &Path, skip_up_to_date: bool) -> io::Result<(usize, usize)> {
    std::fs::create_dir_all(dst)?;
    let mut copied = 0usize;
    let mut skipped = 0usize;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        if is_agents_entry(&entry.file_name()) {
            continue;
        }
        let ft = entry.file_type()?;
        if ft.is_symlink() {
            continue;
        }
        let s_path = entry.path();
        let d_path = dst.join(entry.file_name());
        if ft.is_dir() {
            let (c, sk) = copy_dir_recursive(&s_path, &d_path, skip_up_to_date)?;
            copied += c;
            skipped += sk;
        } else if ft.is_file() {
            if skip_up_to_date && d_path.exists() {
                if let (Ok(sm), Ok(dm)) = (std::fs::metadata(&s_path), std::fs::metadata(&d_path)) {
                    let same_size = sm.len() == dm.len();
                    let not_newer = match (sm.modified(), dm.modified()) {
                        (Ok(st), Ok(dt)) => st <= dt,
                        _ => false,
                    };
                    if same_size && not_newer {
                        skipped += 1;
                        continue;
                    }
                }
            }
            if let Some(parent) = d_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::copy(&s_path, &d_path)?;
            copied += 1;
        }
    }
    Ok((copied, skipped))
}

/// Strictly sandboxed binary/folder file operations between Vault and Drive:
/// `agydesk-guard.exe --copy "<src>" "<dst>"`
/// `agydesk-guard.exe --move "<src>" "<dst>"`
/// `agydesk-guard.exe --sync "<src_dir>" "<dst_dir>"`
#[allow(dead_code)]
pub fn run_file_op(mode: &str, src_arg: &str, dst_arg: &str) -> i32 {
    let policy = GuardPolicy::from_config();
    let allow_personal = std::env::var("AGYDESK_SCOPE").ok().as_deref() == Some("study");
    let cwd = std::env::current_dir().unwrap_or_else(|_| policy.vault_dir.clone());
    let Some((src_path, dst_path, _)) =
        validate_file_op_paths(mode, src_arg, dst_arg, &cwd, &policy, allow_personal)
    else {
        eprintln!(
            "HATA: {} yalnızca AgyDesk kasası ve izinli klasör sınırları içinde izinlidir.",
            mode
        );
        return 2;
    };
    if !src_path.exists() {
        eprintln!("HATA: Kaynak bulunamadı: {}", src_path.display());
        return 3;
    }
    if is_allowed_gemini_brain_image(&normalize_win(&src_path, &cwd)) {
        let is_sym = std::fs::symlink_metadata(&src_path)
            .map(|m| m.file_type().is_symlink())
            .unwrap_or(true);
        if is_sym || src_path.is_dir() {
            eprintln!("HATA: Brain kaynağından yalnızca düzenli görsel dosyası kopyalanabilir.");
            return 2;
        }
    }

    match mode {
        "--copy" => {
            if src_path.is_dir() {
                match copy_dir_recursive(&src_path, &dst_path, false) {
                    Ok((c, _)) => {
                        println!(
                            "OK: Klasör kopyalandı ({} dosya): {} -> {}",
                            c,
                            src_path.display(),
                            dst_path.display()
                        );
                        0
                    }
                    Err(e) => {
                        eprintln!("HATA: Klasör kopyalanamadı: {}", e);
                        4
                    }
                }
            } else {
                let final_dst = if dst_path.is_dir() {
                    match src_path.file_name() {
                        Some(name) => dst_path.join(name),
                        None => dst_path.clone(),
                    }
                } else {
                    dst_path.clone()
                };
                if let Some(parent) = final_dst.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                match std::fs::copy(&src_path, &final_dst) {
                    Ok(bytes) => {
                        println!(
                            "OK: Kopyalandı ({} bayt): {} -> {}",
                            bytes,
                            src_path.display(),
                            final_dst.display()
                        );
                        0
                    }
                    Err(e) => {
                        eprintln!("HATA: Dosya kopyalanamadı: {}", e);
                        4
                    }
                }
            }
        }
        "--move" => {
            let final_dst = if src_path.is_file() && dst_path.is_dir() {
                match src_path.file_name() {
                    Some(name) => dst_path.join(name),
                    None => dst_path.clone(),
                }
            } else {
                dst_path.clone()
            };
            if let Some(parent) = final_dst.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            if std::fs::rename(&src_path, &final_dst).is_ok() {
                println!(
                    "OK: Taşındı: {} -> {}",
                    src_path.display(),
                    final_dst.display()
                );
                return 0;
            }
            // Cross-volume fallback (e.g. C:\ <-> G:\)
            if src_path.is_dir() {
                match copy_dir_recursive(&src_path, &final_dst, false) {
                    Ok((c, _)) => match std::fs::remove_dir_all(&src_path) {
                        Ok(()) => {
                            println!(
                                "OK: Klasör taşındı ({} dosya): {} -> {}",
                                c,
                                src_path.display(),
                                final_dst.display()
                            );
                            0
                        }
                        Err(e) => {
                            eprintln!("HATA: Kopyalandı ama kaynak klasör silinemedi: {}", e);
                            5
                        }
                    },
                    Err(e) => {
                        eprintln!("HATA: Klasör taşınamadı: {}", e);
                        5
                    }
                }
            } else {
                match std::fs::copy(&src_path, &final_dst) {
                    Ok(bytes) => match std::fs::remove_file(&src_path) {
                        Ok(()) => {
                            println!(
                                "OK: Taşındı ({} bayt): {} -> {}",
                                bytes,
                                src_path.display(),
                                final_dst.display()
                            );
                            0
                        }
                        Err(e) => {
                            eprintln!("HATA: Kopyalandı ama kaynak dosya silinemedi: {}", e);
                            5
                        }
                    },
                    Err(e) => {
                        eprintln!("HATA: Dosya taşınamadı: {}", e);
                        5
                    }
                }
            }
        }
        "--sync" => {
            if !src_path.is_dir() {
                eprintln!("HATA: --sync için kaynak bir klasör olmalıdır: {}", src_path.display());
                return 3;
            }
            match copy_dir_recursive(&src_path, &dst_path, true) {
                Ok((c, sk)) => {
                    println!(
                        "OK: Senkronize edildi (kopyalanan: {}, güncel/atlanan: {}): {} -> {}",
                        c,
                        sk,
                        src_path.display(),
                        dst_path.display()
                    );
                    0
                }
                Err(e) => {
                    eprintln!("HATA: Senkronizasyon başarısız: {}", e);
                    6
                }
            }
        }
        _ => {
            eprintln!("HATA: Bilinmeyen mod: {}", mode);
            2
        }
    }
}

fn fmt_tr_datetime(unix_secs: u64) -> String {
    // Turkey permanent UTC+3
    let local = unix_secs.saturating_add(3 * 3600);
    let days = (local / 86400) as i64;
    let rem = local % 86400;
    let hour = rem / 3600;
    let min = (rem % 3600) / 60;
    // Howard Hinnant civil_from_days
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02} {:02}:{:02}", year, m, d, hour, min)
}

fn fmt_human_size(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = 1024.0 * 1024.0;
    const GB: f64 = 1024.0 * 1024.0 * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:>6.1} GB", b / GB)
    } else if b >= MB {
        format!("{:>6.1} MB", b / MB)
    } else if b >= KB {
        format!("{:>6.1} KB", b / KB)
    } else {
        format!("{:>6} B ", bytes)
    }
}

fn list_dir_entries(dir_path: &Path, policy: &GuardPolicy) -> io::Result<Vec<(u64, bool, u64, String)>> {
    const SENSITIVE: &[&str] = &[".agents", ".agent", ".gemini", ".git", ".ssh"];
    let mut items = Vec::new();
    for entry in std::fs::read_dir(dir_path)? {
        let Ok(entry) = entry else { continue };
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let low = name.to_ascii_lowercase();
        if SENSITIVE.contains(&low.as_str()) {
            continue;
        }
        let entry_path = entry.path();
        let entry_norm = normalize_win(&entry_path, dir_path);
        if touches_forbidden_dir(&entry_norm, policy) {
            continue;
        }
        let meta = entry.metadata().ok();
        let mtime = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let is_dir = ft.is_dir();
        let size = if is_dir {
            0
        } else {
            meta.as_ref().map(|m| m.len()).unwrap_or(0)
        };
        items.push((mtime, is_dir, size, name));
    }
    items.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.3.to_lowercase().cmp(&b.3.to_lowercase())));
    Ok(items)
}

fn open_cal_db(policy: &GuardPolicy) -> Result<rusqlite::Connection, String> {
    let db_path = policy.project_dir.join("agydesk.db");
    let conn = rusqlite::Connection::open(&db_path)
        .map_err(|e| format!("agydesk.db açılamadı ({}): {}", db_path.display(), e))?;
    let _ = conn.busy_timeout(Duration::from_secs(5));
    Ok(conn)
}

/// Lists all AgyCal events as JSON (`agydesk-guard.exe --cal-list`).
#[allow(dead_code)]
pub fn run_cal_list() -> i32 {
    let policy = GuardPolicy::from_config();
    let conn = match open_cal_db(&policy) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("HATA: {}", e);
            return 2;
        }
    };
    let mut stmt = match conn.prepare("SELECT id, day, title, kind, kasa FROM cal_events ORDER BY day, id") {
        Ok(s) => s,
        Err(e) => {
            eprintln!("HATA: cal_events okunamadı: {}", e);
            return 3;
        }
    };
    let mut out = Vec::new();
    if let Ok(rows) = stmt.query_map([], |r| {
        Ok(json!({
            "id": r.get::<_, i64>(0)?,
            "day": r.get::<_, i64>(1)?,
            "title": r.get::<_, String>(2)?,
            "kind": r.get::<_, String>(3)?,
            "kasa": r.get::<_, String>(4)?,
        }))
    }) {
        for r in rows.flatten() {
            out.push(r);
        }
    }
    println!("{}", serde_json::to_string_pretty(&out).unwrap_or_else(|_| "[]".to_string()));
    0
}

/// Adds or updates one or more AgyCal events from a JSON file (`agydesk-guard.exe --cal-add-file <path>`).
#[allow(dead_code)]
pub fn run_cal_add_file(file_arg: &str) -> i32 {
    let policy = GuardPolicy::from_config();
    let cwd = std::env::current_dir().unwrap_or_else(|_| policy.vault_dir.clone());
    let allow_personal = std::env::var("AGYDESK_SCOPE").ok().as_deref() == Some("study");
    let Some((file_path, _)) = validate_json_payload_path(file_arg, &cwd, &policy, allow_personal) else {
        eprintln!("HATA: Bu JSON dosyasını okuma yetkisi yok: {}", file_arg);
        return 2;
    };
    let raw = match std::fs::read_to_string(&file_path) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("HATA: JSON dosyası okunamadı ({}): {}", file_path.display(), e);
            return 3;
        }
    };
    let parsed: Value = match serde_json::from_str(&raw) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("HATA: Geçersiz JSON: {}", e);
            return 4;
        }
    };
    let items: Vec<Value> = match parsed {
        Value::Array(arr) => arr,
        obj @ Value::Object(_) => vec![obj],
        _ => {
            eprintln!("HATA: JSON bir nesne veya dizi olmalıdır.");
            return 4;
        }
    };
    let conn = match open_cal_db(&policy) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("HATA: {}", e);
            return 5;
        }
    };
    let mut added = Vec::new();
    for item in items {
        let title = item
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if title.is_empty() {
            continue;
        }
        let kind = item
            .get("kind")
            .and_then(|v| v.as_str())
            .unwrap_or("event")
            .trim()
            .to_string();
        let date_str = item
            .get("date")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let day: i64 = item
            .get("day")
            .and_then(|v| v.as_i64())
            .filter(|&d| (1..=31).contains(&d))
            .or_else(|| {
                date_str
                    .split('-')
                    .nth(2)
                    .and_then(|d| d.parse::<i64>().ok())
                    .filter(|&d| (1..=31).contains(&d))
            })
            .unwrap_or(1);

        let kasa_raw = item.get("kasa").and_then(|v| v.as_str()).unwrap_or("").trim();
        let kasa_json = if kasa_raw.starts_with('{') {
            kasa_raw.to_string()
        } else {
            let start = item.get("start").and_then(|v| v.as_str()).unwrap_or("").trim();
            let end = item.get("end").and_then(|v| v.as_str()).unwrap_or("").trim();
            let all_day = item
                .get("allDay")
                .and_then(|v| v.as_bool())
                .unwrap_or(start.is_empty());
            let loc = item.get("loc").and_then(|v| v.as_str()).unwrap_or("").trim();
            let desc = item.get("desc").and_then(|v| v.as_str()).unwrap_or("").trim();
            json!({
                "kasa": kasa_raw,
                "date": date_str,
                "start": start,
                "end": end,
                "allDay": all_day,
                "loc": loc,
                "desc": desc,
                "guests": "",
                "meet": "",
                "repeat": "Yinelenmez",
                "notify": "Bir gün önce şu saatte: 5pm bildir",
                "done": false,
                "kind": kind
            })
            .to_string()
        };
        if let Some(upd_id) = item.get("id").and_then(|v| v.as_i64()).filter(|&x| x > 0) {
            if conn
                .execute(
                    "UPDATE cal_events SET day=?1, title=?2, kind=?3, kasa=?4 WHERE id=?5",
                    rusqlite::params![day, title, kind, kasa_json, upd_id],
                )
                .is_ok()
            {
                added.push(json!({ "id": upd_id, "day": day, "title": title, "kind": kind, "updated": true }));
            }
        } else if conn
            .execute(
                "INSERT INTO cal_events(day,title,kind,kasa) VALUES(?1,?2,?3,?4)",
                rusqlite::params![day, title, kind, kasa_json],
            )
            .is_ok()
        {
            let id = conn.last_insert_rowid();
            added.push(json!({ "id": id, "day": day, "title": title, "kind": kind }));
        }
    }
    println!(
        "{}",
        serde_json::to_string_pretty(&json!({ "count": added.len(), "added": added }))
            .unwrap_or_else(|_| "{}".to_string())
    );
    0
}

/// Lists AgyTasks lists & open tasks as JSON (`agydesk-guard.exe --task-list`).
#[allow(dead_code)]
pub fn run_task_list() -> i32 {
    let policy = GuardPolicy::from_config();
    let conn = match open_cal_db(&policy) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("HATA: {}", e);
            return 2;
        }
    };
    let mut rows_out = Vec::new();
    if let Ok(mut st) = conn.prepare(
        "SELECT t.id, l.title, t.title, t.status, t.due_date, t.due_time, t.starred, t.condition_text, t.condition_state, t.fallback_text, t.depends_on_id
         FROM tasks t JOIN task_lists l ON l.id = t.list_id
         ORDER BY l.position ASC, t.position ASC, t.id ASC",
    ) {
        if let Ok(rows) = st.query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "list": r.get::<_, String>(1)?,
                "title": r.get::<_, String>(2)?,
                "status": r.get::<_, String>(3)?,
                "due_date": r.get::<_, String>(4)?,
                "due_time": r.get::<_, String>(5)?,
                "starred": r.get::<_, i64>(6)? != 0,
                "condition_text": r.get::<_, String>(7)?,
                "condition_state": r.get::<_, String>(8)?,
                "fallback_text": r.get::<_, String>(9)?,
                "depends_on_id": r.get::<_, Option<i64>>(10)?,
            }))
        }) {
            for r in rows.flatten() {
                rows_out.push(r);
            }
        }
    }
    println!("{}", serde_json::to_string_pretty(&rows_out).unwrap_or_else(|_| "[]".to_string()));
    0
}

/// Adds one or more AgyTasks from a JSON file (`agydesk-guard.exe --task-add-file <path>`).
#[allow(dead_code)]
pub fn run_task_add_file(file_arg: &str) -> i32 {
    let policy = GuardPolicy::from_config();
    let cwd = std::env::current_dir().unwrap_or_else(|_| policy.vault_dir.clone());
    let allow_personal = std::env::var("AGYDESK_SCOPE").ok().as_deref() == Some("study");
    let Some((file_path, _)) = validate_json_payload_path(file_arg, &cwd, &policy, allow_personal) else {
        eprintln!("HATA: Bu JSON dosyasını okuma yetkisi yok: {}", file_arg);
        return 2;
    };
    let raw = match std::fs::read_to_string(&file_path) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("HATA: JSON dosyası okunamadı: {}", e);
            return 3;
        }
    };
    let parsed: Value = match serde_json::from_str(&raw) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("HATA: Geçersiz JSON: {}", e);
            return 4;
        }
    };
    let items: Vec<Value> = match parsed {
        Value::Array(arr) => arr,
        obj @ Value::Object(_) => vec![obj],
        _ => return 4,
    };
    let conn = match open_cal_db(&policy) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("HATA: {}", e);
            return 5;
        }
    };
    let now_i = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let mut added = Vec::new();
    let mut last_id: Option<i64> = None;
    for item in items {
        let title = item.get("title").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        if title.is_empty() {
            continue;
        }
        let list_name = item.get("list").and_then(|v| v.as_str()).unwrap_or("Görevlerim").trim();
        let list_id: i64 = match conn.query_row(
            "SELECT id FROM task_lists WHERE LOWER(title)=LOWER(?1) LIMIT 1",
            rusqlite::params![list_name],
            |r| r.get(0),
        ) {
            Ok(id) => id,
            Err(_) => {
                let pos: i64 = conn.query_row("SELECT COALESCE(MAX(position),-1)+1 FROM task_lists", [], |r| r.get(0)).unwrap_or(0);
                let icon = item.get("icon").and_then(|v| v.as_str()).unwrap_or("☐");
                let _ = conn.execute(
                    "INSERT INTO task_lists(title,color,icon,kasa,sort_mode,position,visible,created_at) VALUES(?1,'',?2,'','manual',?3,1,?4)",
                    rusqlite::params![list_name, icon, pos, now_i],
                );
                conn.last_insert_rowid()
            }
        };
        let notes = item.get("notes").and_then(|v| v.as_str()).unwrap_or("");
        let due_date = item.get("due_date").and_then(|v| v.as_str()).unwrap_or("");
        let due_time = item.get("due_time").and_then(|v| v.as_str()).unwrap_or("");
        let starred = if item.get("starred").and_then(|v| v.as_bool()).unwrap_or(false) { 1 } else { 0 };
        let cond_text = item.get("condition_text").or_else(|| item.get("if")).and_then(|v| v.as_str()).unwrap_or("").trim();
        let chain_prev = item.get("chain").and_then(|v| v.as_bool()).unwrap_or(false);
        let depends_on = item.get("depends_on_id").and_then(|v| v.as_i64()).or_else(|| if chain_prev { last_id } else { None });
        let cond_type = if !cond_text.is_empty() { "manual" } else if depends_on.is_some() { "after_task" } else { "" };
        let cond_state = if !cond_type.is_empty() { "pending" } else { "" };
        let fb_text = item.get("fallback_text").or_else(|| item.get("else")).and_then(|v| v.as_str()).unwrap_or("").trim();
        let fb_mode = if fb_text.is_empty() || matches!(fb_text.to_lowercase().as_str(), "skip" | "es geç" | "es gec" | "atla") {
            "skip"
        } else {
            "spawn_task"
        };
        let pos: i64 = conn.query_row("SELECT COALESCE(MAX(position),-1)+1 FROM tasks WHERE list_id=?1", rusqlite::params![list_id], |r| r.get(0)).unwrap_or(0);
        if conn.execute(
            "INSERT INTO tasks(list_id,title,notes,due_date,due_time,starred,status,condition_type,condition_text,condition_state,depends_on_id,fallback_mode,fallback_text,position,origin,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,'open',?7,?8,?9,?10,?11,?12,?13,'ai',?14,?14)",
            rusqlite::params![list_id, title, notes, due_date, due_time, starred, cond_type, cond_text, cond_state, depends_on, fb_mode, if fb_mode == "skip" { "" } else { fb_text }, pos, now_i],
        ).is_ok() {
            let tid = conn.last_insert_rowid();
            last_id = Some(tid);
            added.push(json!({ "id": tid, "list": list_name, "title": title }));
        }
    }
    println!("{}", serde_json::to_string_pretty(&json!({ "count": added.len(), "added": added })).unwrap_or_else(|_| "{}".to_string()));
    0
}

#[allow(dead_code)]
pub fn run_task_done(id_arg: &str) -> i32 {
    let Ok(tid) = id_arg.trim().parse::<i64>() else { return 2; };
    let policy = GuardPolicy::from_config();
    let Ok(conn) = open_cal_db(&policy) else { return 3; };
    let now_i = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let _ = conn.execute("UPDATE tasks SET status='done', completed_at=?1, updated_at=?1 WHERE id=?2", rusqlite::params![now_i, tid]);
    let _ = conn.execute("UPDATE tasks SET condition_state='met', updated_at=?1 WHERE depends_on_id=?2 AND condition_state='pending'", rusqlite::params![now_i, tid]);
    println!("{}", json!({ "id": tid, "status": "done" }));
    0
}

#[allow(dead_code)]
pub fn run_task_eval(id_arg: &str, res_arg: &str) -> i32 {
    let Ok(tid) = id_arg.trim().parse::<i64>() else { return 2; };
    let policy = GuardPolicy::from_config();
    let Ok(conn) = open_cal_db(&policy) else { return 3; };
    let now_i = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    match res_arg.trim() {
        "met" => {
            let _ = conn.execute("UPDATE tasks SET condition_state='met', status='open', completed_at=NULL, updated_at=?1 WHERE id=?2", rusqlite::params![now_i, tid]);
        }
        "failed" | "skip" => {
            let _ = conn.execute("UPDATE tasks SET condition_state='failed', status='skipped', completed_at=?1, updated_at=?1 WHERE id=?2", rusqlite::params![now_i, tid]);
            let _ = conn.execute("UPDATE tasks SET condition_state='met', updated_at=?1 WHERE depends_on_id=?2 AND condition_state='pending'", rusqlite::params![now_i, tid]);
        }
        _ => {
            let _ = conn.execute("UPDATE tasks SET condition_state='pending', status='open', completed_at=NULL, updated_at=?1 WHERE id=?2", rusqlite::params![now_i, tid]);
        }
    }
    println!("{}", json!({ "id": tid, "result": res_arg.trim() }));
    0
}

#[allow(dead_code)]
pub fn run_task_del(id_arg: &str) -> i32 {
    let Ok(tid) = id_arg.trim().parse::<i64>() else { return 2; };
    let policy = GuardPolicy::from_config();
    let Ok(conn) = open_cal_db(&policy) else { return 3; };
    let _ = conn.execute("DELETE FROM tasks WHERE parent_id=?1", rusqlite::params![tid]);
    let _ = conn.execute("DELETE FROM tasks WHERE id=?1", rusqlite::params![tid]);
    println!("{}", json!({ "deleted": tid }));
    0
}

/// Deletes an AgyCal event by ID (`agydesk-guard.exe --cal-del <id>`).
#[allow(dead_code)]
pub fn run_cal_del(id_arg: &str) -> i32 {
    let Ok(ev_id) = id_arg.trim().parse::<i64>() else {
        eprintln!("HATA: Geçersiz etkinlik ID: {}", id_arg);
        return 2;
    };
    let policy = GuardPolicy::from_config();
    let conn = match open_cal_db(&policy) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("HATA: {}", e);
            return 3;
        }
    };
    match conn.execute("DELETE FROM cal_events WHERE id=?1", rusqlite::params![ev_id]) {
        Ok(n) => {
            println!("{}", json!({ "deleted": ev_id, "rows": n }));
            0
        }
        Err(e) => {
            eprintln!("HATA: Etkinlik silinemedi: {}", e);
            4
        }
    }
}

/// Strictly sandboxed directory listing sorted newest-first (`agydesk-guard.exe --list <dir>`).
#[allow(dead_code)]
pub fn run_list_dir(dir_arg: &str) -> i32 {
    let policy = GuardPolicy::from_config();
    let cwd = std::env::current_dir().unwrap_or_else(|_| policy.vault_dir.clone());
    let allow_personal = std::env::var("AGYDESK_SCOPE").ok().as_deref() == Some("study");
    let Some((dir_path, _)) = validate_list_path(dir_arg, &cwd, &policy, allow_personal) else {
        eprintln!("HATA: Bu klasörü listeleme yetkisi yok: {}", dir_arg);
        return 2;
    };
    if !dir_path.is_dir() {
        eprintln!("HATA: Klasör bulunamadı: {}", dir_path.display());
        return 3;
    }
    let items = match list_dir_entries(&dir_path, &policy) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("HATA: Klasör okunamadı: {}", e);
            return 4;
        }
    };
    const MAX_SHOW: usize = 100;
    println!(
        "KLASÖR: {} (toplam {} öğe, en yeniden eskiye)",
        dir_path.display(),
        items.len()
    );
    for (mtime, is_dir, size, name) in items.iter().take(MAX_SHOW) {
        let kind = if *is_dir { "[KLASÖR]" } else { "[DOSYA] " };
        let dt = fmt_tr_datetime(*mtime);
        let sz = if *is_dir {
            "        -".to_string()
        } else {
            fmt_human_size(*size)
        };
        println!("{} {}  {}  {}", kind, dt, sz, name);
    }
    if items.len() > MAX_SHOW {
        println!("... ve {} öğe daha", items.len() - MAX_SHOW);
    }
    0
}

fn parse_word_xml_to_md(xml: &str) -> String {
    use quick_xml::events::Event;
    use quick_xml::Reader;

    let mut reader = Reader::from_str(xml);
    reader.trim_text(false);

    let mut out: Vec<String> = Vec::new();
    let mut in_p = false;
    let mut in_t = false;
    let mut tbl_depth: usize = 0;
    let mut in_tc = false;
    let mut p_heading: u8 = 0;
    let mut cur_p = String::new();
    let mut cur_cell_lines: Vec<String> = Vec::new();
    let mut cur_row: Vec<String> = Vec::new();
    let mut cur_table: Vec<Vec<String>> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"tbl" => {
                    tbl_depth += 1;
                    if tbl_depth == 1 {
                        cur_table.clear();
                    }
                }
                b"tr" if tbl_depth == 1 => {
                    cur_row.clear();
                }
                b"tc" if tbl_depth == 1 => {
                    in_tc = true;
                    cur_cell_lines.clear();
                }
                b"p" => {
                    in_p = true;
                    p_heading = 0;
                    cur_p.clear();
                }
                b"t" if in_p => {
                    in_t = true;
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
            },
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"br" | b"cr" if in_p => cur_p.push('\n'),
                b"tab" if in_p => cur_p.push('\t'),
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
            },
            Ok(Event::Text(e)) if in_t => {
                if let Ok(txt) = e.unescape() {
                    cur_p.push_str(&txt);
                }
            }
            Ok(Event::End(e)) => match e.local_name().as_ref() {
                b"t" => {
                    in_t = false;
                }
                b"p" => {
                    in_p = false;
                    in_t = false;
                    let trimmed = cur_p.trim().to_string();
                    cur_p.clear();
                    if in_tc && tbl_depth == 1 {
                        if !trimmed.is_empty() {
                            cur_cell_lines.push(trimmed.replace('\n', " "));
                        }
                    } else if !trimmed.is_empty() {
                        let line = match p_heading {
                            1 => format!("# {}", trimmed),
                            2 => format!("## {}", trimmed),
                            3 => format!("### {}", trimmed),
                            _ => trimmed,
                        };
                        out.push(line);
                    }
                }
                b"tc" if tbl_depth == 1 => {
                    in_tc = false;
                    cur_row.push(cur_cell_lines.join(" ").replace('|', "\\|"));
                    cur_cell_lines.clear();
                }
                b"tr" if tbl_depth == 1 => {
                    if !cur_row.is_empty() {
                        cur_table.push(std::mem::take(&mut cur_row));
                    }
                }
                b"tbl" => {
                    if tbl_depth == 1 && !cur_table.is_empty() {
                        let cols = cur_table.iter().map(|r| r.len()).max().unwrap_or(0);
                        if cols > 0 {
                            let mut md_tbl = Vec::new();
                            for (ri, row) in cur_table.iter().enumerate() {
                                let mut padded = row.clone();
                                padded.resize(cols, String::new());
                                md_tbl.push(format!("| {} |", padded.join(" | ")));
                                if ri == 0 {
                                    let sep: Vec<&str> = vec!["---"; cols];
                                    md_tbl.push(format!("| {} |", sep.join(" | ")));
                                }
                            }
                            out.push(md_tbl.join("\n"));
                        }
                        cur_table.clear();
                    }
                    tbl_depth = tbl_depth.saturating_sub(1);
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    out.join("\n\n")
}

fn trailing_num(name: &str) -> u32 {
    let stem = name.rsplit('/').next().unwrap_or(name);
    let stem = stem.strip_suffix(".xml").unwrap_or(stem);
    let digits: String = stem.chars().rev().take_while(|c| c.is_ascii_digit()).collect();
    digits.chars().rev().collect::<String>().parse().unwrap_or(0)
}

fn extract_docx_text(path: &Path) -> Result<String, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Geçersiz DOCX arşivi: {}", e))?;

    let mut headers: Vec<String> = Vec::new();
    let mut footers: Vec<String> = Vec::new();
    let mut has_footnotes = false;
    for i in 0..archive.len() {
        if let Ok(f) = archive.by_index(i) {
            let Ok(n_cow) = f.name() else { continue };
            let n = n_cow.into_owned();
            if n.starts_with("word/header") && n.ends_with(".xml") {
                headers.push(n);
            } else if n.starts_with("word/footer") && n.ends_with(".xml") {
                footers.push(n);
            } else if n == "word/footnotes.xml" {
                has_footnotes = true;
            }
        }
    }
    headers.sort_by_key(|n| trailing_num(n));
    footers.sort_by_key(|n| trailing_num(n));

    let mut sections: Vec<String> = Vec::new();
    for h in headers {
        if let Ok(mut entry) = archive.by_name(&h) {
            let mut xml = String::new();
            let _ = entry.read_to_string(&mut xml);
            let txt = parse_word_xml_to_md(&xml);
            if !txt.trim().is_empty() {
                sections.push(format!("[Üst Bilgi]\n{}", txt.trim()));
            }
        }
    }
    if let Ok(mut entry) = archive.by_name("word/document.xml") {
        let mut xml = String::new();
        let _ = entry.read_to_string(&mut xml);
        let txt = parse_word_xml_to_md(&xml);
        if !txt.trim().is_empty() {
            sections.push(txt.trim().to_string());
        }
    }
    if has_footnotes {
        if let Ok(mut entry) = archive.by_name("word/footnotes.xml") {
            let mut xml = String::new();
            let _ = entry.read_to_string(&mut xml);
            let txt = parse_word_xml_to_md(&xml);
            if !txt.trim().is_empty() {
                sections.push(format!("[Dipnotlar]\n{}", txt.trim()));
            }
        }
    }
    for ft in footers {
        if let Ok(mut entry) = archive.by_name(&ft) {
            let mut xml = String::new();
            let _ = entry.read_to_string(&mut xml);
            let txt = parse_word_xml_to_md(&xml);
            if !txt.trim().is_empty() {
                sections.push(format!("[Alt Bilgi]\n{}", txt.trim()));
            }
        }
    }
    Ok(sections.join("\n\n---\n\n"))
}

fn parse_drawingml_text(xml: &str) -> Vec<String> {
    use quick_xml::events::Event;
    use quick_xml::Reader;

    let mut reader = Reader::from_str(xml);
    reader.trim_text(false);
    let mut lines = Vec::new();
    let mut in_p = false;
    let mut in_t = false;
    let mut cur = String::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"p" => {
                    in_p = true;
                    cur.clear();
                }
                b"t" if in_p => in_t = true,
                _ => {}
            },
            Ok(Event::Empty(e)) if in_p && e.local_name().as_ref() == b"br" => cur.push('\n'),
            Ok(Event::Text(e)) if in_t => {
                if let Ok(t) = e.unescape() {
                    cur.push_str(&t);
                }
            }
            Ok(Event::End(e)) => match e.local_name().as_ref() {
                b"t" => in_t = false,
                b"p" => {
                    in_p = false;
                    in_t = false;
                    let s = cur.trim().to_string();
                    if !s.is_empty() {
                        lines.push(s);
                    }
                    cur.clear();
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    lines
}

fn extract_pptx_text(path: &Path) -> Result<String, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Geçersiz PPTX arşivi: {}", e))?;

    let mut slides: Vec<(u32, String)> = Vec::new();
    for i in 0..archive.len() {
        if let Ok(f) = archive.by_index(i) {
            let Ok(n_cow) = f.name() else { continue };
            let n = n_cow.into_owned();
            if n.starts_with("ppt/slides/slide") && n.ends_with(".xml") {
                let num = trailing_num(&n);
                if num > 0 {
                    slides.push((num, n));
                }
            }
        }
    }
    slides.sort_by_key(|(n, _)| *n);

    let mut out = Vec::new();
    for (num, sname) in slides {
        let mut xml = String::new();
        if let Ok(mut entry) = archive.by_name(&sname) {
            let _ = entry.read_to_string(&mut xml);
        }
        let lines = parse_drawingml_text(&xml);
        let mut block = format!("## Slayt {}\n{}", num, lines.join("\n"));
        let notes_name = format!("ppt/notesSlides/notesSlide{}.xml", num);
        if let Ok(mut n_entry) = archive.by_name(&notes_name) {
            let mut nxml = String::new();
            let _ = n_entry.read_to_string(&mut nxml);
            let nlines = parse_drawingml_text(&nxml);
            if !nlines.is_empty() {
                block.push_str(&format!("\n[Notlar]: {}", nlines.join(" ")));
            }
        }
        out.push(block);
    }
    Ok(out.join("\n\n"))
}

fn xlsx_col_idx(cell_ref: &str) -> Option<usize> {
    let mut col: usize = 0;
    let mut any = false;
    for b in cell_ref.bytes() {
        if b.is_ascii_alphabetic() {
            any = true;
            col = col * 26 + ((b.to_ascii_uppercase() - b'A') as usize + 1);
        } else {
            break;
        }
    }
    if any { Some(col - 1) } else { None }
}

fn extract_xlsx_text(path: &Path) -> Result<String, String> {
    use quick_xml::events::Event;
    use quick_xml::Reader;

    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Geçersiz XLSX arşivi: {}", e))?;

    let mut shared: Vec<String> = Vec::new();
    if let Ok(mut entry) = archive.by_name("xl/sharedStrings.xml") {
        let mut xml = String::new();
        let _ = entry.read_to_string(&mut xml);
        let mut reader = Reader::from_str(&xml);
        reader.trim_text(false);
        let mut in_si = false;
        let mut in_t = false;
        let mut cur = String::new();
        loop {
            match reader.read_event() {
                Ok(Event::Start(e)) => match e.local_name().as_ref() {
                    b"si" => {
                        in_si = true;
                        cur.clear();
                    }
                    b"t" if in_si => in_t = true,
                    _ => {}
                },
                Ok(Event::Text(e)) if in_t => {
                    if let Ok(t) = e.unescape() {
                        cur.push_str(&t);
                    }
                }
                Ok(Event::End(e)) => match e.local_name().as_ref() {
                    b"t" => in_t = false,
                    b"si" => {
                        in_si = false;
                        in_t = false;
                        shared.push(std::mem::take(&mut cur));
                    }
                    _ => {}
                },
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }

    let mut sheet_names: Vec<String> = Vec::new();
    if let Ok(mut entry) = archive.by_name("xl/workbook.xml") {
        let mut xml = String::new();
        let _ = entry.read_to_string(&mut xml);
        let mut reader = Reader::from_str(&xml);
        loop {
            match reader.read_event() {
                Ok(Event::Start(e)) | Ok(Event::Empty(e))
                    if e.local_name().as_ref() == b"sheet" =>
                {
                    for attr in e.attributes().flatten() {
                        if attr.key.local_name().as_ref() == b"name" {
                            if let Ok(v) = attr.unescape_value() {
                                sheet_names.push(v.to_string());
                            }
                        }
                    }
                }
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
    }

    let mut sheets: Vec<(u32, String)> = Vec::new();
    for i in 0..archive.len() {
        if let Ok(f) = archive.by_index(i) {
            let Ok(n_cow) = f.name() else { continue };
            let n = n_cow.into_owned();
            if n.starts_with("xl/worksheets/sheet") && n.ends_with(".xml") {
                sheets.push((trailing_num(&n), n));
            }
        }
    }
    sheets.sort_by_key(|(n, _)| *n);

    let mut out = Vec::new();
    for (idx, (num, sname)) in sheets.iter().enumerate() {
        let mut xml = String::new();
        if let Ok(mut entry) = archive.by_name(sname) {
            let _ = entry.read_to_string(&mut xml);
        }
        let mut reader = Reader::from_str(&xml);
        reader.trim_text(false);
        let mut rows: Vec<Vec<String>> = Vec::new();
        let mut cur_row: Vec<String> = Vec::new();
        let mut cell_type = String::new();
        let mut cell_col: Option<usize> = None;
        let mut in_v = false;
        let mut in_is_t = false;
        let mut val_buf = String::new();

        loop {
            match reader.read_event() {
                Ok(Event::Start(e)) => match e.local_name().as_ref() {
                    b"row" => cur_row.clear(),
                    b"c" => {
                        cell_type.clear();
                        cell_col = None;
                        val_buf.clear();
                        for attr in e.attributes().flatten() {
                            match attr.key.local_name().as_ref() {
                                b"t" => {
                                    if let Ok(v) = attr.unescape_value() {
                                        cell_type = v.to_string();
                                    }
                                }
                                b"r" => {
                                    if let Ok(v) = attr.unescape_value() {
                                        cell_col = xlsx_col_idx(&v);
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                    b"v" => in_v = true,
                    b"t" if cell_type == "inlineStr" => in_is_t = true,
                    _ => {}
                },
                Ok(Event::Text(e)) if in_v || in_is_t => {
                    if let Ok(t) = e.unescape() {
                        val_buf.push_str(&t);
                    }
                }
                Ok(Event::End(e)) => match e.local_name().as_ref() {
                    b"v" => in_v = false,
                    b"t" => in_is_t = false,
                    b"c" => {
                        let resolved = if cell_type == "s" {
                            val_buf
                                .trim()
                                .parse::<usize>()
                                .ok()
                                .and_then(|i| shared.get(i).cloned())
                                .unwrap_or_default()
                        } else {
                            val_buf.trim().to_string()
                        };
                        let col = cell_col.unwrap_or(cur_row.len());
                        if col >= cur_row.len() {
                            cur_row.resize(col + 1, String::new());
                        }
                        cur_row[col] = resolved.replace('\n', " ").replace('|', "\\|");
                    }
                    b"row" => {
                        if cur_row.iter().any(|c| !c.is_empty()) {
                            rows.push(std::mem::take(&mut cur_row));
                        }
                    }
                    _ => {}
                },
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
        let title = sheet_names
            .get(idx)
            .cloned()
            .unwrap_or_else(|| format!("Sayfa {}", num));
        let mut block = format!("## Sayfa: {}\n", title);
        let max_cols = rows.iter().map(|r| r.len()).max().unwrap_or(0).min(30);
        if max_cols > 0 {
            for (ri, r) in rows.iter().take(250).enumerate() {
                let mut padded = r.iter().take(max_cols).cloned().collect::<Vec<_>>();
                padded.resize(max_cols, String::new());
                block.push_str(&format!("| {} |\n", padded.join(" | ")));
                if ri == 0 {
                    block.push_str(&format!("| {} |\n", vec!["---"; max_cols].join(" | ")));
                }
            }
            if rows.len() > 250 {
                block.push_str(&format!("... ({} satır daha)\n", rows.len() - 250));
            }
        }
        out.push(block);
    }
    Ok(out.join("\n"))
}

fn extract_odf_text(path: &Path) -> Result<String, String> {
    use quick_xml::events::Event;
    use quick_xml::Reader;

    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Geçersiz ODF arşivi: {}", e))?;
    let mut xml = String::new();
    if let Ok(mut entry) = archive.by_name("content.xml") {
        let _ = entry.read_to_string(&mut xml);
    }
    let mut reader = Reader::from_str(&xml);
    reader.trim_text(false);
    let mut lines = Vec::new();
    let mut cur = String::new();
    let mut depth = 0usize;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"p" | b"h" => {
                    depth += 1;
                    if depth == 1 {
                        cur.clear();
                    }
                }
                _ => {}
            },
            Ok(Event::Empty(e)) if depth > 0 => match e.local_name().as_ref() {
                b"s" => cur.push(' '),
                b"tab" => cur.push('\t'),
                b"line-break" => cur.push('\n'),
                _ => {}
            },
            Ok(Event::Text(e)) if depth > 0 => {
                if let Ok(t) = e.unescape() {
                    cur.push_str(&t);
                }
            }
            Ok(Event::End(e)) => match e.local_name().as_ref() {
                b"p" | b"h" => {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        let s = cur.trim().to_string();
                        if !s.is_empty() {
                            lines.push(s);
                        }
                        cur.clear();
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    Ok(lines.join("\n\n"))
}

fn extract_slx_text(path: &Path) -> Result<String, String> {
    use quick_xml::events::Event;
    use quick_xml::Reader;

    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Geçersiz SLX arşivi: {}", e))?;
    let mut xml_files: Vec<String> = Vec::new();
    for i in 0..archive.len() {
        if let Ok(f) = archive.by_index(i) {
            let Ok(n_cow) = f.name() else { continue };
            let n = n_cow.into_owned();
            if n == "simulink/blockdiagram.xml"
                || (n.starts_with("simulink/systems/") && n.ends_with(".xml"))
            {
                xml_files.push(n);
            }
        }
    }
    xml_files.sort();

    let mut out = Vec::new();
    for xf in xml_files {
        let mut xml = String::new();
        if let Ok(mut entry) = archive.by_name(&xf) {
            let _ = entry.read_to_string(&mut xml);
        }
        let mut reader = Reader::from_str(&xml);
        let mut cur_block: Option<String> = None;
        let mut cur_param: Option<String> = None;
        let mut param_val = String::new();
        let mut block_params: Vec<String> = Vec::new();
        let mut solver_params: Vec<String> = Vec::new();
        let mut blocks: Vec<String> = Vec::new();

        const SOLVER_KEYS: &[&str] = &["StopTime", "StartTime", "Solver", "SolverName", "MaxStep", "FixedStep"];
        const BLOCK_KEYS: &[&str] = &[
            "Time", "Before", "After", "Gain", "Numerator", "Denominator", "P", "I", "D", "N",
            "Controller", "Form", "Inputs", "Signs", "Value", "Amplitude", "Frequency",
        ];

        loop {
            match reader.read_event() {
                Ok(Event::Start(e)) => match e.local_name().as_ref() {
                    b"Block" => {
                        let mut btype = String::new();
                        let mut bname = String::new();
                        for attr in e.attributes().flatten() {
                            match attr.key.local_name().as_ref() {
                                b"BlockType" => btype = attr.unescape_value().map(|v| v.to_string()).unwrap_or_default(),
                                b"Name" => bname = attr.unescape_value().map(|v| v.to_string()).unwrap_or_default(),
                                _ => {}
                            }
                        }
                        cur_block = Some(format!("{} [{}]", bname, btype));
                        block_params.clear();
                    }
                    b"P" => {
                        cur_param = None;
                        param_val.clear();
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == b"Name" {
                                cur_param = attr.unescape_value().ok().map(|v| v.to_string());
                            }
                        }
                    }
                    _ => {}
                },
                Ok(Event::Text(e)) if cur_param.is_some() => {
                    if let Ok(t) = e.unescape() {
                        param_val.push_str(&t);
                    }
                }
                Ok(Event::End(e)) => match e.local_name().as_ref() {
                    b"P" => {
                        if let Some(pk) = cur_param.take() {
                            let pv = param_val.trim().to_string();
                            if !pv.is_empty() {
                                if cur_block.is_some() && BLOCK_KEYS.contains(&pk.as_str()) {
                                    block_params.push(format!("{}={}", pk, pv));
                                } else if cur_block.is_none() && SOLVER_KEYS.contains(&pk.as_str()) {
                                    solver_params.push(format!("{}={}", pk, pv));
                                }
                            }
                        }
                        param_val.clear();
                    }
                    b"Block" => {
                        if let Some(blk) = cur_block.take() {
                            if block_params.is_empty() {
                                blocks.push(format!("- {}", blk));
                            } else {
                                blocks.push(format!("- {} ({})", blk, block_params.join(", ")));
                            }
                            block_params.clear();
                        }
                    }
                    _ => {}
                },
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
        if !solver_params.is_empty() || !blocks.is_empty() {
            let mut sec = format!("## {}", xf);
            if !solver_params.is_empty() {
                sec.push_str(&format!("\nSolver: {}", solver_params.join(", ")));
            }
            if !blocks.is_empty() {
                sec.push('\n');
                sec.push_str(&blocks.join("\n"));
            }
            out.push(sec);
        }
    }
    Ok(out.join("\n\n"))
}

fn extract_legacy_doc_text(path: &Path) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let in_esc = path.to_string_lossy().replace('\'', "''");
    let ps = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
         $ErrorActionPreference='Stop'; \
         $wd=[Activator]::CreateInstance([Type]::GetTypeFromProgID('Word.Application')); \
         try {{ \
           $wd.Visible = $false; \
           $doc = $wd.Documents.Open('{}', $false, $true); \
           try {{ \
             Write-Output $doc.Content.Text; \
           }} finally {{ \
             try {{ $doc.Close($false) }} catch {{}} \
           }} \
         }} finally {{ \
           try {{ $wd.Quit($false) }} catch {{}} \
         }}",
        in_esc
    );
    let out = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Word COM başlatılamadı: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "Eski .doc dosyası Word ile açılamadı: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).replace('\r', "\n"))
}

fn extract_legacy_ppt_text(path: &Path) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let in_esc = path.to_string_lossy().replace('\'', "''");
    let ps = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
         $ErrorActionPreference='Stop'; \
         $pp=[Activator]::CreateInstance([Type]::GetTypeFromProgID('PowerPoint.Application')); \
         $pres=$null; \
         try {{ \
           $pres = $pp.Presentations.Open('{}', -1, 0, 0); \
           $sb = New-Object System.Text.StringBuilder; \
           foreach ($sl in $pres.Slides) {{ \
             [void]$sb.AppendLine(('--- Slayt ' + $sl.SlideIndex + ' ---')); \
             foreach ($sh in $sl.Shapes) {{ \
               try {{ \
                 if ($sh.HasTextFrame -eq -1 -and $sh.TextFrame.HasText -eq -1) {{ \
                   $t = $sh.TextFrame.TextRange.Text; \
                   if ($t) {{ [void]$sb.AppendLine($t.Trim()); }} \
                 }} elseif ($sh.HasTable -eq -1) {{ \
                   $tbl = $sh.Table; \
                   for ($r=1; $r -le $tbl.Rows.Count; $r++) {{ \
                     $cells = @(); \
                     for ($c=1; $c -le $tbl.Columns.Count; $c++) {{ \
                       $cells += ($tbl.Cell($r,$c).Shape.TextFrame.TextRange.Text -replace '[\\r\\n]+',' ').Trim(); \
                     }} \
                     [void]$sb.AppendLine(($cells -join ' | ')); \
                   }} \
                 }} \
               }} catch {{}} \
             }} \
             try {{ \
               if ($sl.HasNotesPage -eq -1) {{ \
                 foreach ($nsh in $sl.NotesPage.Shapes) {{ \
                   if ($nsh.PlaceholderFormat.Type -eq 2 -and $nsh.HasTextFrame -eq -1 -and $nsh.TextFrame.HasText -eq -1) {{ \
                     $nt = $nsh.TextFrame.TextRange.Text; \
                     if ($nt -and $nt.Trim()) {{ [void]$sb.AppendLine(('[Notlar] ' + $nt.Trim())); }} \
                   }} \
                 }} \
               }} \
             }} catch {{}} \
             [void]$sb.AppendLine(); \
           }} \
           Write-Output $sb.ToString(); \
         }} finally {{ \
           if ($pres) {{ try {{ $pres.Close() }} catch {{}} }} \
           try {{ if ($pp.Presentations.Count -eq 0) {{ $pp.Quit() }} }} catch {{}} \
         }}",
        in_esc
    );
    let out = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("PowerPoint COM başlatılamadı: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "Eski .ppt dosyası PowerPoint ile açılamadı: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).replace('\r', "\n"))
}

fn extract_legacy_xls_text(path: &Path) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let in_esc = path.to_string_lossy().replace('\'', "''");
    let ps = format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
         $ErrorActionPreference='Stop'; \
         $xl=[Activator]::CreateInstance([Type]::GetTypeFromProgID('Excel.Application')); \
         $wb=$null; \
         try {{ \
           $xl.Visible = $false; \
           $xl.DisplayAlerts = $false; \
           $wb = $xl.Workbooks.Open('{}', 0, $true); \
           $sb = New-Object System.Text.StringBuilder; \
           foreach ($ws in $wb.Worksheets) {{ \
             [void]$sb.AppendLine(('--- Sayfa: ' + $ws.Name + ' ---')); \
             $ur = $ws.UsedRange; \
             $rows = [Math]::Min([int]$ur.Rows.Count, 500); \
             $cols = [Math]::Min([int]$ur.Columns.Count, 40); \
             for ($r=1; $r -le $rows; $r++) {{ \
               $vals = @(); \
               for ($c=1; $c -le $cols; $c++) {{ \
                 $v = $ur.Cells.Item($r,$c).Text; \
                 $vals += ($v -replace '[\\r\\n]+',' ').Trim(); \
               }} \
               if (($vals -join '').Length -gt 0) {{ [void]$sb.AppendLine(($vals -join ' | ')); }} \
             }} \
             [void]$sb.AppendLine(); \
           }} \
           Write-Output $sb.ToString(); \
         }} finally {{ \
           if ($wb) {{ try {{ $wb.Close($false) }} catch {{}} }} \
           try {{ $xl.Quit() }} catch {{}} \
         }}",
        in_esc
    );
    let out = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Excel COM başlatılamadı: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "Eski .xls dosyası Excel ile açılamadı: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).replace('\r', "\n"))
}

/// Strictly sandboxed Office/Simulink document text reader (`agydesk-guard.exe --read-doc "<file>"`).
#[allow(dead_code)]
pub fn run_read_doc(file_arg: &str) -> i32 {
    let policy = GuardPolicy::from_config();
    let cwd = std::env::current_dir().unwrap_or_else(|_| policy.vault_dir.clone());
    let allow_personal = std::env::var("AGYDESK_SCOPE").ok().as_deref() == Some("study");
    let Some((file_path, _)) = validate_read_doc_path(file_arg, &cwd, &policy, allow_personal)
    else {
        eprintln!("HATA: Bu belgeyi okuma yetkisi yok veya uzantı desteklenmiyor: {}", file_arg);
        return 2;
    };
    if !file_path.is_file() {
        eprintln!("HATA: Dosya bulunamadı: {}", file_path.display());
        return 3;
    }
    let ext = file_path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{}", s.to_ascii_lowercase()))
        .unwrap_or_default();

    let res = match ext.as_str() {
        ".docx" => extract_docx_text(&file_path),
        ".pptx" | ".ppsx" => extract_pptx_text(&file_path),
        ".ppt" | ".pps" => extract_legacy_ppt_text(&file_path),
        ".xlsx" => extract_xlsx_text(&file_path),
        ".xls" => extract_legacy_xls_text(&file_path),
        ".odt" | ".ods" | ".odp" => extract_odf_text(&file_path),
        ".slx" => extract_slx_text(&file_path),
        ".doc" => extract_legacy_doc_text(&file_path),
        _ => std::fs::read(&file_path)
            .map(|b| String::from_utf8_lossy(&b).to_string())
            .map_err(|e| e.to_string()),
    };

    match res {
        Ok(text) => {
            const MAX_CHARS: usize = 60_000;
            let trimmed = text.trim();
            println!("BELGE: {}", file_path.display());
            if trimmed.is_empty() {
                println!("(Belgeden metin çıkarılamadı — taranmış görsel içeriyor olabilir.)");
            } else if trimmed.chars().count() > MAX_CHARS {
                let head: String = trimmed.chars().take(MAX_CHARS).collect();
                println!("{}", head);
                println!("\n... [kısaltıldı: toplam {} karakter]", trimmed.chars().count());
            } else {
                println!("{}", trimmed);
            }
            0
        }
        Err(e) => {
            eprintln!("HATA: Belge okunamadı: {}", e);
            4
        }
    }
}

fn extract_call_key(payload: &Value) -> Option<String> {
    let tc_id = payload
        .get("toolCall")
        .and_then(|tc| tc.get("id"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    let conv_id = payload
        .get("conversationId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let step_idx = payload
        .get("stepIdx")
        .and_then(|v| v.as_i64())
        .map(|n| n.to_string())
        .unwrap_or_default();
    Some(format!("{}|{}|{}", conv_id, step_idx, tc_id))
}

fn request_ui_approval(
    session: &str,
    tool: &str,
    action: &str,
    root_key: &str,
    root_label: &str,
    path: &str,
    dst_path: Option<&str>,
    call_key: Option<&str>,
) -> Value {
    let api_url = std::env::var("AGYDESK_API_URL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:8780".to_string());
    let host_port = api_url
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .split('/')
        .next()
        .unwrap_or("127.0.0.1:8780");

    let body = json!({
        "session": session,
        "tool": tool,
        "action": action,
        "root_key": root_key,
        "root_label": root_label,
        "path": path,
        "dst_path": dst_path,
        "call_key": call_key,
    })
    .to_string();

    let Ok(mut stream) = TcpStream::connect(host_port) else {
        return deny("AgyDesk onay servisine bağlanılamadı.");
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(125)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let guard_key = std::env::var("AGYDESK_GUARD_TOKEN").unwrap_or_default();
    let req = format!(
        "POST /api/guard/approve HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nX-AgyDesk-Guard-Key: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        host_port,
        guard_key.trim(),
        body.len(),
        body
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return deny("AgyDesk onay isteği gönderilemedi.");
    }

    let mut resp = String::new();
    if stream.read_to_string(&mut resp).is_err() {
        return deny("AgyDesk onay yanıtı alınamadı (zaman aşımı).");
    }
    let Some((_, body_str)) = resp.split_once("\r\n\r\n") else {
        return deny("AgyDesk onay yanıtı geçersiz.");
    };
    let trimmed = body_str.trim();
    // Handle possible HTTP chunked framing or direct JSON body
    let json_slice = if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}')) {
        &trimmed[start..=end]
    } else {
        trimmed
    };
    serde_json::from_str::<Value>(json_slice)
        .unwrap_or_else(|_| deny("AgyDesk onay yanıtı ayrıştırılamadı."))
}

/// Locate the compiled guard executable (`ROOT/agydesk-guard.exe`, or sibling of current exe,
/// or fallback `AgyDesk.exe --vault-guard`) and verify it exists on disk.
pub fn resolve_guard_command() -> Option<(PathBuf, bool)> {
    let root_guard = ROOT.join("agydesk-guard.exe");
    if root_guard.is_file() {
        return Some((root_guard, false));
    }
    if let Ok(cur) = std::env::current_exe() {
        if let Some(dir) = cur.parent() {
            let sib = dir.join("agydesk-guard.exe");
            if sib.is_file() {
                return Some((sib, false));
            }
        }
        let stem = cur
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if stem == "agydesk" && cur.is_file() {
            return Some((cur, true));
        }
    }
    let root_app = ROOT.join("AgyDesk.exe");
    if root_app.is_file() {
        return Some((root_app, true));
    }
    None
}

/// Ensure `<vault_dir>/.agents/hooks.json` registers `agydesk-vault-guard` PreToolUse (`matcher: "*"`)
/// without clobbering any other user hooks. Returns `Ok(())` only when both the guard binary exists
/// and `hooks.json` is verified on disk (fail-closed contract for restricted/study sessions).
pub fn ensure_vault_guard_hook_in(vault_dir: &Path, guard_bin: &Path, via_flag: bool) -> Result<(), String> {
    if !guard_bin.is_file() {
        return Err(format!(
            "agydesk-guard ikili dosyası bulunamadı: {}",
            guard_bin.display()
        ));
    }
    let cmd_str = if via_flag {
        format!("\"{}\" --vault-guard", guard_bin.display())
    } else {
        format!("\"{}\"", guard_bin.display())
    };
    let agents_dir = vault_dir.join(".agents");
    std::fs::create_dir_all(&agents_dir)
        .map_err(|e| format!("Kasa .agents klasörü oluşturulamadı: {}", e))?;
    let hooks_path = agents_dir.join("hooks.json");

    let expected_entry = json!({
        "PreToolUse": [
            {
                "matcher": "*",
                "hooks": [
                    {
                        "type": "command",
                        "command": cmd_str,
                        "timeout": 125
                    }
                ]
            }
        ],
        "PostToolUse": [
            {
                "matcher": "write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content",
                "hooks": [
                    {
                        "type": "command",
                        "command": cmd_str,
                        "timeout": 5
                    }
                ]
            }
        ]
    });

    let mut root_obj = if hooks_path.is_file() {
        let raw = std::fs::read_to_string(&hooks_path)
            .map_err(|e| format!("hooks.json okunamadı: {}", e))?;
        match serde_json::from_str::<Value>(&raw) {
            Ok(Value::Object(map)) => map,
            _ => serde_json::Map::new(),
        }
    } else {
        serde_json::Map::new()
    };

    let needs_write = root_obj.get("agydesk-vault-guard") != Some(&expected_entry);
    if needs_write {
        root_obj.insert("agydesk-vault-guard".to_string(), expected_entry.clone());
        let serialized = serde_json::to_string_pretty(&Value::Object(root_obj))
            .map_err(|e| format!("hooks.json serileştirilemedi: {}", e))?;
        std::fs::write(&hooks_path, serialized)
            .map_err(|e| format!("hooks.json yazılamadı: {}", e))?;
    }

    let verify_raw = std::fs::read_to_string(&hooks_path)
        .map_err(|e| format!("hooks.json doğrulanamadı: {}", e))?;
    let verify_val: Value = serde_json::from_str(&verify_raw)
        .map_err(|e| format!("hooks.json geçersiz JSON: {}", e))?;
    if verify_val.get("agydesk-vault-guard") != Some(&expected_entry) {
        return Err("agydesk-vault-guard hook doğrulaması başarısız oldu".to_string());
    }
    Ok(())
}

pub fn ensure_vault_guard_installed() -> Result<(), String> {
    let (guard_bin, via_flag) = resolve_guard_command().ok_or_else(|| {
        "agydesk-guard.exe bulunamadı; kısıtlı oturum güvenlik kalkanı devreye alınamadı".to_string()
    })?;
    ensure_vault_guard_hook_in(&VAULT_DIR, &guard_bin, via_flag)
}

pub fn ensure_cli_guard_installed() -> Result<(), String> {
    let (guard_bin, via_flag) = resolve_guard_command().ok_or_else(|| {
        "agydesk-guard.exe bulunamadı; AgyAI izin kalkanı devreye alınamadı".to_string()
    })?;
    ensure_vault_guard_hook_in(&crate::config::CLI_WORKSPACE, &guard_bin, via_flag)
}

pub fn mode_to_cli_scope(mode: &str) -> &'static str {
    match mode {
        "r" => "full",
        "y" => "full_smart",
        _ => "full_confirm",
    }
}

fn fetch_live_cli_scope(session: &str, fallback_scope: &str) -> String {
    let fallback = match fallback_scope {
        "full" | "full_smart" | "full_confirm" => fallback_scope.to_string(),
        _ => "full_confirm".to_string(),
    };
    if session.trim().is_empty() {
        return fallback;
    }
    let api_url = std::env::var("AGYDESK_API_URL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:8780".to_string());
    let host_port = api_url
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .split('/')
        .next()
        .unwrap_or("127.0.0.1:8780");

    let body = json!({ "session": session }).to_string();
    let Ok(mut stream) = TcpStream::connect(host_port) else {
        return fallback;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));

    let guard_key = std::env::var("AGYDESK_GUARD_TOKEN").unwrap_or_default();
    let req = format!(
        "POST /api/guard/scope HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nX-AgyDesk-Guard-Key: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        host_port,
        guard_key.trim(),
        body.len(),
        body
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return fallback;
    }
    let mut resp = String::new();
    if stream.read_to_string(&mut resp).is_err() {
        return fallback;
    }
    let Some((_, body_str)) = resp.split_once("\r\n\r\n") else {
        return fallback;
    };
    let trimmed = body_str.trim();
    let json_slice = if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}')) {
        &trimmed[start..=end]
    } else {
        trimmed
    };
    let Ok(v) = serde_json::from_str::<Value>(json_slice) else {
        return fallback;
    };
    match v.get("scope").and_then(|s| s.as_str()) {
        Some("full") => "full".to_string(),
        Some("full_smart") => "full_smart".to_string(),
        Some("full_confirm") => "full_confirm".to_string(),
        _ => fallback,
    }
}

struct NoteActivityInfo {
    rel: String,
    op: String,
    line: usize,
    end_line: usize,
    agent_id: String,
}

fn resolve_vault_rel_for_activity(raw_path: &str, cwd: Option<&str>, vault_dir: &Path) -> Option<String> {
    let trimmed = raw_path.trim().trim_matches('"');
    if trimmed.is_empty() {
        return None;
    }
    let p = PathBuf::from(trimmed);
    let abs = if p.is_absolute() {
        p
    } else if let Some(c) = cwd.filter(|s| !s.trim().is_empty()) {
        PathBuf::from(c).join(&p)
    } else {
        vault_dir.join(&p)
    };
    let abs_norm = abs
        .to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_string();
    let v_norm = vault_dir
        .to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_string();
    let abs_low = abs_norm.to_ascii_lowercase();
    let v_low = v_norm.to_ascii_lowercase();
    let prefix = format!("{}\\", v_low);
    if !abs_low.starts_with(&prefix) {
        return None;
    }
    let rel = abs_norm[v_norm.len() + 1..].replace('\\', "/");
    let low_rel = rel.to_ascii_lowercase();
    if !(low_rel.ends_with(".md") || low_rel.ends_with(".txt")) {
        return None;
    }
    Some(rel)
}

fn find_substring_line_range(haystack: &str, needle: &str) -> Option<(usize, usize)> {
    if needle.is_empty() {
        return None;
    }
    let idx = haystack.find(needle)?;
    let start_line = haystack[..idx].bytes().filter(|&b| b == b'\n').count() + 1;
    let span = needle.bytes().filter(|&b| b == b'\n').count();
    Some((start_line, start_line + span))
}

fn first_diff_line(old: &str, new_txt: &str) -> (usize, usize) {
    let old_lines: Vec<&str> = old.lines().collect();
    let new_lines: Vec<&str> = new_txt.lines().collect();
    let common = old_lines.len().min(new_lines.len());
    let mut start = 0usize;
    while start < common && old_lines[start] == new_lines[start] {
        start += 1;
    }
    let line = (start + 1).min(new_lines.len().max(1));
    let end_line = new_lines.len().max(line);
    (line, end_line.min(line + 12))
}

fn extract_note_activity(payload: &Value, vault_dir: &Path) -> Option<NoteActivityInfo> {
    let tool_call = payload.get("toolCall")?;
    let raw_name = tool_call
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let name = raw_name
        .strip_prefix("cortex_step_type_")
        .unwrap_or(&raw_name);
    if !matches!(
        name,
        "write_file"
            | "edit_file"
            | "write_to_file"
            | "replace_file_content"
            | "multi_replace_file_content"
    ) {
        return None;
    }
    let args = tool_call.get("args").cloned().unwrap_or_else(|| json!({}));
    let target = args
        .get("Path")
        .or_else(|| args.get("path"))
        .or_else(|| args.get("TargetFile"))
        .or_else(|| args.get("target_file"))
        .and_then(|v| v.as_str())?;
    let cwd = payload.get("cwd").and_then(|v| v.as_str());
    let rel = resolve_vault_rel_for_activity(target, cwd, vault_dir)?;
    let full_path = vault_dir.join(rel.replace('/', "\\"));
    let disk_content = std::fs::read_to_string(&full_path).ok();

    let is_append = args.get("Append").and_then(|v| v.as_bool()).unwrap_or(false);
    let op = if is_append {
        "append"
    } else if matches!(name, "write_file" | "write_to_file") {
        "write"
    } else {
        "edit"
    }
    .to_string();

    let (line, end_line) = if let Some(sl) = args
        .get("StartLine")
        .or_else(|| args.get("start_line"))
        .and_then(|v| v.as_u64())
    {
        let el = args
            .get("EndLine")
            .or_else(|| args.get("end_line"))
            .and_then(|v| v.as_u64())
            .unwrap_or(sl)
            .max(sl);
        (sl as usize, el as usize)
    } else if op == "edit" {
        let needle = args
            .get("Target")
            .or_else(|| args.get("target"))
            .or_else(|| args.get("TargetContent"))
            .or_else(|| {
                args.get("Edits")
                    .and_then(|e| e.as_array())
                    .and_then(|a| a.first())
                    .and_then(|x| x.get("Target"))
            })
            .or_else(|| {
                args.get("ReplacementChunks")
                    .and_then(|e| e.as_array())
                    .and_then(|a| a.first())
                    .and_then(|x| x.get("TargetContent"))
            })
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let repl = args
            .get("Replacement")
            .or_else(|| args.get("replacement"))
            .or_else(|| args.get("ReplacementContent"))
            .or_else(|| {
                args.get("Edits")
                    .and_then(|e| e.as_array())
                    .and_then(|a| a.first())
                    .and_then(|x| x.get("Replacement"))
            })
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if let Some(ref txt) = disk_content {
            find_substring_line_range(txt, needle)
                .or_else(|| find_substring_line_range(txt, repl))
                .unwrap_or((1, 1))
        } else {
            (1, 1)
        }
    } else if op == "append" {
        let existing_lines = disk_content
            .as_deref()
            .map(|t| t.lines().count())
            .unwrap_or(0);
        let added = args
            .get("Content")
            .or_else(|| args.get("content"))
            .and_then(|v| v.as_str())
            .map(|c| c.lines().count().max(1))
            .unwrap_or(1);
        let start = existing_lines.max(1);
        (start, start + added.saturating_sub(1))
    } else {
        let new_txt = args
            .get("Content")
            .or_else(|| args.get("content"))
            .or_else(|| args.get("CodeContent"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if let Some(ref old) = disk_content {
            first_diff_line(old, new_txt)
        } else {
            (1, new_txt.lines().count().clamp(1, 12))
        }
    };

    let agent_id = payload
        .get("conversationId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    Some(NoteActivityInfo {
        rel,
        op,
        line: line.max(1),
        end_line: end_line.max(line.max(1)),
        agent_id,
    })
}

fn post_note_activity(session: &str, phase: &str, info: &NoteActivityInfo) {
    let api_url = std::env::var("AGYDESK_API_URL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:8780".to_string());
    let host_port = api_url
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .split('/')
        .next()
        .unwrap_or("127.0.0.1:8780");
    let body = json!({
        "session": session,
        "agent_id": info.agent_id,
        "phase": phase,
        "rel": info.rel,
        "op": info.op,
        "line": info.line,
        "end_line": info.end_line,
    })
    .to_string();
    let Ok(mut stream) = TcpStream::connect(host_port) else {
        return;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(250)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(250)));
    let guard_key = std::env::var("AGYDESK_GUARD_TOKEN").unwrap_or_default();
    let req = format!(
        "POST /api/guard/note_activity HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nX-AgyDesk-Guard-Key: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        host_port,
        guard_key.trim(),
        body.len(),
        body
    );
    let _ = stream.write_all(req.as_bytes());
    let mut sink = [0u8; 256];
    let _ = stream.read(&mut sink);
}

/// Entrypoint for `agydesk-guard.exe` invoked by `PreToolUse` / `PostToolUse` hook.
pub fn run_cli_guard() -> i32 {
    let mut input = String::new();
    let _ = io::stdin().read_to_string(&mut input);
    let payload: Value = serde_json::from_str(&input).unwrap_or_else(|_| json!({}));
    let env_scope = std::env::var("AGYDESK_SCOPE").unwrap_or_default();
    let session = std::env::var("AGYDESK_SESSION").unwrap_or_default();
    let hook_event = payload
        .get("hookEventName")
        .and_then(|v| v.as_str())
        .unwrap_or("PreToolUse");
    let policy = GuardPolicy::from_config();
    if hook_event.eq_ignore_ascii_case("PostToolUse") {
        if let Some(act) = extract_note_activity(&payload, &policy.vault_dir) {
            post_note_activity(&session, "done", &act);
        }
        println!("{{}}");
        return 0;
    }
    let scope = if matches!(
        env_scope.as_str(),
        "full" | "full_smart" | "full_confirm" | "full_live"
    ) && !session.trim().is_empty()
    {
        fetch_live_cli_scope(&session, &env_scope)
    } else {
        env_scope
    };
    let call_key = extract_call_key(&payload);
    let decision = match evaluate_hook_decision(&payload, &scope, &policy) {
        GuardDecision::Allow => allow(),
        GuardDecision::Deny(r) => deny(&r),
        GuardDecision::AskApproval {
            tool,
            action,
            root_key,
            root_label,
            path,
            dst_path,
        } => request_ui_approval(
            &session,
            &tool,
            &action,
            &root_key,
            &root_label,
            &path,
            dst_path.as_deref(),
            call_key.as_deref(),
        ),
    };
    if decision.get("decision").and_then(|v| v.as_str()) == Some("allow") {
        if let Some(act) = extract_note_activity(&payload, &policy.vault_dir) {
            post_note_activity(&session, "start", &act);
        }
    }
    println!("{}", decision);
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_policy() -> GuardPolicy {
        GuardPolicy {
            vault_dir: PathBuf::from(r"C:\Users\demo\Desktop\AgyDesk_Belgeler"),
            drive_dir: Some(PathBuf::from(r"G:\Drive'ım")),
            drive_vault_dir: Some(PathBuf::from(r"G:\Drive'ım\AgyDesk_Belgeler")),
            personal_dirs: vec![
                ("downloads".to_string(), "İndirilenler".to_string(), PathBuf::from(r"C:\Users\demo\Downloads")),
                ("desktop".to_string(), "Masaüstü".to_string(), PathBuf::from(r"C:\Users\demo\Desktop")),
                ("documents".to_string(), "Belgeler".to_string(), PathBuf::from(r"C:\Users\demo\Documents")),
                ("pictures".to_string(), "Resimler".to_string(), PathBuf::from(r"C:\Users\demo\Pictures")),
            ],
            project_dir: PathBuf::from(r"C:\Users\demo\ai-workstation"),
        }
    }

    fn hook_call(name: &str, args: Value) -> Value {
        json!({
            "cwd": r"C:\Users\demo\Desktop\AgyDesk_Belgeler",
            "toolCall": { "id": "t1", "name": name, "args": args }
        })
    }

    #[test]
    fn full_scope_allows_everything() {
        let p = test_policy();
        let res = evaluate_hook(
            &hook_call("run_command", json!({ "CommandLine": "cargo build" })),
            "full",
            &p,
        );
        assert_eq!(res["decision"], "allow");
    }

    #[test]
    fn mode_to_cli_scope_maps_all_modes() {
        assert_eq!(mode_to_cli_scope("r"), "full");
        assert_eq!(mode_to_cli_scope("y"), "full_smart");
        assert_eq!(mode_to_cli_scope("g"), "full_confirm");
        assert_eq!(mode_to_cli_scope("unknown"), "full_confirm");
    }

    #[test]
    fn full_smart_and_confirm_scopes_gate_approvals() {
        let p = test_policy();
        let cmd = hook_call(
            "run_command",
            json!({ "CommandLine": "Copy-Item a.ipynb G:\\Drive'ım\\a.ipynb -Force" }),
        );
        let wr = hook_call("write_file", json!({ "Path": r"C:\Users\demo\test.py" }));
        let rd = hook_call("read_file", json!({ "Path": r"C:\Users\demo\test.py" }));

        let smart_cmd = evaluate_hook(&cmd, "full_smart", &p);
        assert_eq!(smart_cmd["decision"], "ask");
        assert_eq!(smart_cmd["root_key"], "shell");
        assert_eq!(evaluate_hook(&wr, "full_smart", &p)["decision"], "allow");
        assert_eq!(evaluate_hook(&rd, "full_smart", &p)["decision"], "allow");

        let conf_cmd = evaluate_hook(&cmd, "full_confirm", &p);
        assert_eq!(conf_cmd["decision"], "ask");
        assert_eq!(conf_cmd["root_key"], "shell");
        let conf_wr = evaluate_hook(&wr, "full_confirm", &p);
        assert_eq!(conf_wr["decision"], "ask");
        assert_eq!(conf_wr["root_key"], "write");
        assert_eq!(evaluate_hook(&rd, "full_confirm", &p)["decision"], "allow");
    }

    #[test]
    fn restricted_blocks_shell_mcp_and_project_paths() {
        let p = test_policy();
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": "echo hi" })), "restricted", &p)["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(&hook_call("call_mcp_tool", json!({ "ServerName": "graphify", "ToolName": "query_graph" })), "restricted", &p)["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(&hook_call("call_mcp_tool", json!({ "ServerName": "playwright", "ToolName": "browser_navigate" })), "restricted", &p)["decision"],
            "ask"
        );
        assert_eq!(
            evaluate_hook(&hook_call("read_file", json!({ "Path": r"C:\Users\demo\ai-workstation\frontend\app.js" })), "restricted", &p)["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(&hook_call("write_file", json!({ "Path": r"C:\Users\demo\ai-workstation\frontend\app.js" })), "restricted", &p)["decision"],
            "deny"
        );
        // Traversal escape attempt
        assert_eq!(
            evaluate_hook(&hook_call("read_file", json!({ "Path": r"C:\Users\demo\Desktop\AgyDesk_Belgeler\..\..\ai-workstation\README.md" })), "restricted", &p)["decision"],
            "deny"
        );
        // Self-tamper on .agents
        assert_eq!(
            evaluate_hook(&hook_call("write_file", json!({ "Path": r"C:\Users\demo\Desktop\AgyDesk_Belgeler\.agents\hooks.json" })), "restricted", &p)["decision"],
            "deny"
        );
        // Personal Drive folder write blocked
        assert_eq!(
            evaluate_hook(&hook_call("write_file", json!({ "Path": r"G:\Drive'ım\İKA\rapor.docx" })), "restricted", &p)["decision"],
            "deny"
        );
        // Non-image subagent blocked
        assert_eq!(
            evaluate_hook(&hook_call("invoke_subagent", json!({ "TypeName": "self" })), "restricted", &p)["decision"],
            "deny"
        );
    }

    #[test]
    fn restricted_allows_vault_drive_read_drive_vault_write_image_and_web() {
        let p = test_policy();
        assert_eq!(
            evaluate_hook(&hook_call("read_file", json!({ "Path": r"C:\Users\demo\Desktop\AgyDesk_Belgeler\AgyDesk_Notlar\test.md" })), "restricted", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("write_file", json!({ "Path": r"C:\Users\demo\Desktop\AgyDesk_Belgeler\AgyDesk_Notlar\yeni.md" })), "restricted", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("read_file", json!({ "Path": r"G:\Drive'ım\Dönem 7\not.pdf" })), "restricted", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("write_file", json!({ "Path": r"G:\Drive'ım\AgyDesk_Belgeler\AgyDesk_Notlar\yeni.md" })), "restricted", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("invoke_subagent", json!({ "TypeName": "image-generator" })), "restricted", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("generate_image", json!({ "Prompt": "dc motor diagram" })), "restricted", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("search_web", json!({ "query": "laplace transform" })), "restricted", &p)["decision"],
            "allow"
        );
    }

    #[test]
    fn restricted_allows_only_safe_pdf_export_and_blocks_injection() {
        let p = test_policy();
        let ok_md = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --md-to-pdf "C:\Users\demo\Desktop\AgyDesk_Belgeler\AgyDesk_Notlar\test.md" "C:\Users\demo\Desktop\AgyDesk_Belgeler\AgyDesk_Dokuman\test.pdf""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": ok_md })), "restricted", &p)["decision"],
            "allow"
        );
        let ok_html = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --html-to-pdf "AgyDesk_Notlar\test.html" "AgyDesk_Dokuman\test.pdf""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": ok_html })), "restricted", &p)["decision"],
            "allow"
        );
        // Shell injection blocked
        let inj = format!("{}; whoami", ok_md);
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": inj })), "restricted", &p)["decision"],
            "deny"
        );
        // Output outside vault blocked
        let escape = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --md-to-pdf "AgyDesk_Notlar\test.md" "C:\Users\demo\ai-workstation\evil.pdf""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": escape })), "restricted", &p)["decision"],
            "deny"
        );
    }

    #[test]
    fn restricted_allows_safe_file_ops_and_blocks_escapes() {
        let p = test_policy();
        // Vault PDF -> Drive Vault (allowed)
        let ok_copy_pdf = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --copy "C:\Users\demo\Desktop\AgyDesk_Belgeler\AgyDesk_Dokuman\Is_Sagligi_ve_Guvenligi\cikmis.pdf" "G:\Drive'ım\AgyDesk_Belgeler\AgyDesk_Dokuman\Is_Sagligi_ve_Guvenligi\cikmis.pdf""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": ok_copy_pdf })), "restricted", &p)["decision"],
            "allow"
        );
        // Personal Drive -> Vault (read-only Drive to Vault copy allowed)
        let ok_drive_to_vault = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --copy "G:\Drive'ım\Dönem 7\ders.pdf" "AgyDesk_Dokuman\ders.pdf""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": ok_drive_to_vault })), "restricted", &p)["decision"],
            "allow"
        );
        // Sync folder Vault -> Drive Vault (allowed)
        let ok_sync = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --sync "AgyDesk_Dokuman\Is_Sagligi_ve_Guvenligi" "G:\Drive'ım\AgyDesk_Belgeler\AgyDesk_Dokuman\Is_Sagligi_ve_Guvenligi""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": ok_sync })), "restricted", &p)["decision"],
            "allow"
        );
        // Move inside Vault (allowed)
        let ok_move = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --move "AgyDesk_Dokuman\eski.pdf" "AgyDesk_Dokuman\yeni.pdf""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": ok_move })), "restricted", &p)["decision"],
            "allow"
        );
        // Move OUT of personal Drive blocked (personal Drive is read-only)
        let bad_move_drive = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --move "G:\Drive'ım\Dönem 7\ders.pdf" "AgyDesk_Dokuman\ders.pdf""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": bad_move_drive })), "restricted", &p)["decision"],
            "deny"
        );
        // Copy into personal Drive outside AgyDesk_Belgeler blocked
        let bad_copy_drive = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --copy "AgyDesk_Dokuman\ders.pdf" "G:\Drive'ım\İKA\ders.pdf""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": bad_copy_drive })), "restricted", &p)["decision"],
            "deny"
        );
        // Copy from project repo blocked
        let bad_copy_proj = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --copy "C:\Users\demo\ai-workstation\atolye.db" "AgyDesk_Dokuman\atolye.db""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": bad_copy_proj })), "restricted", &p)["decision"],
            "deny"
        );
        // Touching .agents blocked
        let bad_agents = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --copy "AgyDesk_Notlar\test.md" ".agents\hooks.json""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": bad_agents })), "restricted", &p)["decision"],
            "deny"
        );
        // Shell injection blocked
        let bad_inj = format!("{} && calc.exe", ok_copy_pdf);
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": bad_inj })), "restricted", &p)["decision"],
            "deny"
        );
    }

    #[test]
    fn copy_dir_recursive_preserves_binary_and_skips_agents() {
        let base = std::env::temp_dir().join(format!("agydesk_guard_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let src = base.join("src");
        let dst = base.join("dst");
        std::fs::create_dir_all(src.join(".agents")).unwrap();
        let pdf_bytes: Vec<u8> = vec![0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x37, 0x00, 0xFF];
        std::fs::write(src.join("Sinav_2025.pdf"), &pdf_bytes).unwrap();
        std::fs::write(src.join(".agents").join("hooks.json"), b"{}").unwrap();

        let (c1, s1) = copy_dir_recursive(&src, &dst, true).unwrap();
        assert_eq!((c1, s1), (1, 0));
        assert_eq!(std::fs::read(dst.join("Sinav_2025.pdf")).unwrap(), pdf_bytes);
        assert!(!dst.join(".agents").exists());

        // Second sync skips identical up-to-date file
        let (c2, s2) = copy_dir_recursive(&src, &dst, true).unwrap();
        assert_eq!((c2, s2), (0, 1));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn study_scope_asks_approval_for_personal_dirs_but_hard_denies_projects() {
        let p = test_policy();
        // Downloads read -> ask in study, deny in restricted (AgyNote)
        let dl_read = hook_call("read_file", json!({ "Path": r"C:\Users\demo\Downloads\odev.pdf" }));
        let res_study = evaluate_hook(&dl_read, "study", &p);
        assert_eq!(res_study["decision"], "ask");
        assert_eq!(res_study["root_key"], "downloads");
        assert_eq!(evaluate_hook(&dl_read, "restricted", &p)["decision"], "deny");

        // Downloads write -> ask in study
        let dl_write = hook_call("write_file", json!({ "Path": r"C:\Users\demo\Downloads\ozet.md" }));
        assert_eq!(evaluate_hook(&dl_write, "study", &p)["decision"], "ask");

        // Desktop outside vault -> ask; inside vault -> auto allow
        let desk_out = hook_call("read_file", json!({ "Path": r"C:\Users\demo\Desktop\rapor.pdf" }));
        assert_eq!(evaluate_hook(&desk_out, "study", &p)["decision"], "ask");
        let desk_in = hook_call("read_file", json!({ "Path": r"C:\Users\demo\Desktop\AgyDesk_Belgeler\not.md" }));
        assert_eq!(evaluate_hook(&desk_in, "study", &p)["decision"], "allow");

        // Personal Drive write -> ask in study, deny in restricted
        let drv_write = hook_call("write_file", json!({ "Path": r"G:\Drive'ım\İKA\rapor.md" }));
        let res_drv = evaluate_hook(&drv_write, "study", &p);
        assert_eq!(res_drv["decision"], "ask");
        assert_eq!(res_drv["root_key"], "drive");
        assert_eq!(evaluate_hook(&drv_write, "restricted", &p)["decision"], "deny");

        // Copy from Downloads -> Vault -> ask in study, deny in restricted
        let dl_copy = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --copy "C:\Users\demo\Downloads\slayt.pdf" "AgyDesk_Dokuman\slayt.pdf""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": dl_copy })), "study", &p)["decision"],
            "ask"
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": dl_copy })), "restricted", &p)["decision"],
            "deny"
        );

        // Project repo, .git, .gemini, .agents -> HARD DENY even in study
        assert_eq!(
            evaluate_hook(&hook_call("read_file", json!({ "Path": r"C:\Users\demo\ai-workstation\src-rust\src\main.rs" })), "study", &p)["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(&hook_call("read_file", json!({ "Path": r"C:\Users\demo\Documents\myrepo\.git\config" })), "study", &p)["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(&hook_call("read_file", json!({ "Path": r"C:\Users\demo\.gemini\settings.json" })), "study", &p)["decision"],
            "deny"
        );
        // General shell in study -> approval-gated (ask), while restricted (AgyNote) -> hard deny
        let shell_res = evaluate_hook(&hook_call("run_command", json!({ "CommandLine": "python -c \"print(2+2)\"" })), "study", &p);
        assert_eq!(shell_res["decision"], "ask");
        assert_eq!(shell_res["root_key"], "shell");
        assert_eq!(shell_res["action"], "Terminal Komutu Çalıştırma");
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": "python -c \"print(2+2)\"" })), "restricted", &p)["decision"],
            "deny"
        );
        // Shell touching project repo / config dirs -> HARD DENY even in study
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": r"type C:\Users\demo\ai-workstation\README.md" })), "study", &p)["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": r"dir C:\Users\demo\.gemini" })), "study", &p)["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": "git status .git" })), "study", &p)["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": "sqlite3 atolye.db .tables" })), "study", &p)["decision"],
            "deny"
        );
        // Regression: project_dir named "agydesk" must NOT block "AgyDesk_Belgeler" / "AgyDesk_Notlar" paths
        let mut p_agydesk = test_policy();
        p_agydesk.project_dir = PathBuf::from(r"C:\Users\demo\agydesk");
        assert_eq!(
            evaluate_hook(
                &hook_call("run_command", json!({ "CommandLine": r#"Get-ChildItem "C:\Users\demo\Desktop\AgyDesk_Belgeler\Kontrol Sistemlerine Giriş""# })),
                "study",
                &p_agydesk
            )["decision"],
            "ask"
        );
        assert_eq!(
            evaluate_hook(
                &hook_call("run_command", json!({ "CommandLine": r#"dir "C:\Users\demo\agydesk_belgeler""# })),
                "study",
                &p_agydesk
            )["decision"],
            "ask"
        );
        assert_eq!(
            evaluate_hook(
                &hook_call("run_command", json!({ "CommandLine": r#"dir "C:\Users\demo\agydesk\src-rust""# })),
                "study",
                &p_agydesk
            )["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(
                &hook_call("run_command", json!({ "CommandLine": "cd agydesk" })),
                "study",
                &p_agydesk
            )["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(
                &hook_call("run_command", json!({ "CommandLine": "sqlite3 agydesk.db .tables" })),
                "study",
                &p_agydesk
            )["decision"],
            "deny"
        );
        // Stale ai-workstation\agydesk-guard.exe path from pre-rename chats -> actionable redirect message
        let stale_guard = evaluate_hook(
            &hook_call("run_command", json!({ "CommandLine": r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --list "C:\Users\demo\Desktop\AgyDesk_Belgeler""# })),
            "study",
            &p_agydesk,
        );
        assert_eq!(stale_guard["decision"], "deny");
        assert!(stale_guard["reason"]
            .as_str()
            .unwrap_or("")
            .contains(r"C:\Users\demo\agydesk\agydesk-guard.exe"));
        // Current agydesk\agydesk-guard.exe --list on vault -> auto-allow
        assert_eq!(
            evaluate_hook(
                &hook_call("run_command", json!({ "CommandLine": r#"C:\Users\demo\agydesk\agydesk-guard.exe --list "C:\Users\demo\Desktop\AgyDesk_Belgeler""# })),
                "study",
                &p_agydesk,
            )["decision"],
            "allow"
        );
    }

    #[test]
    fn guard_read_doc_policy_and_docx_extraction() {
        let p = test_policy();
        // Vault DOCX + legacy PPT/XLS -> auto allow in both restricted and study
        let vault_doc = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --read-doc "C:\Users\demo\Desktop\AgyDesk_Belgeler\AgyDesk_Dokuman\Grup14_Odev_Soru.docx""#;
        let vault_ppt = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --read-doc "C:\Users\demo\Desktop\AgyDesk_Belgeler\Alanlar\Donem_7\Kontrol_Sistemlerine_Giris\Ders_04_System_Modeling.ppt""#;
        let vault_xls = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --read-doc "C:\Users\demo\Desktop\AgyDesk_Belgeler\Alanlar\Donem_7\tablo.xls""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": vault_doc })), "restricted", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": vault_doc })), "study", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": vault_ppt })), "study", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": vault_xls })), "restricted", &p)["decision"],
            "allow"
        );
        // Downloads DOCX -> ask in study, deny in restricted
        let dl_doc = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --read-doc "C:\Users\demo\Downloads\odev.docx""#;
        let res_dl = evaluate_hook(&hook_call("run_command", json!({ "CommandLine": dl_doc })), "study", &p);
        assert_eq!(res_dl["decision"], "ask");
        assert_eq!(res_dl["root_key"], "downloads");
        assert_eq!(res_dl["action"], "Belge Okuma");
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": dl_doc })), "restricted", &p)["decision"],
            "deny"
        );
        // Project dir or shell injection -> HARD DENY
        let proj_doc = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --read-doc "C:\Users\demo\ai-workstation\secret.docx""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": proj_doc })), "study", &p)["decision"],
            "deny"
        );
        let inj_doc = format!("{}; whoami", vault_doc);
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": inj_doc })), "study", &p)["decision"],
            "deny"
        );

        // Synthetic DOCX extraction (heading, paragraph, OMML math <m:t>, table)
        let tmp = std::env::temp_dir().join(format!("agydesk_docx_test_{}.docx", std::process::id()));
        {
            let f = std::fs::File::create(&tmp).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("word/document.xml", opts).unwrap();
            let doc_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Ödev Teslim Şartları</w:t></w:r></w:p>
    <w:p><w:r><w:t>Transfer fonksiyonu: </w:t></w:r><m:oMath><m:r><m:t>G(s)=10/(s+2)</m:t></m:r></m:oMath></w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>Bölüm</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Puan</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Simulink (.slx)</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>40</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
  </w:body>
</w:document>"#;
            zw.write_all(doc_xml.as_bytes()).unwrap();
            zw.finish().unwrap();
        }
        let extracted = extract_docx_text(&tmp).unwrap();
        let _ = std::fs::remove_file(&tmp);
        assert!(extracted.contains("# Ödev Teslim Şartları"));
        assert!(extracted.contains("G(s)=10/(s+2)"));
        assert!(extracted.contains("| Bölüm | Puan |"));
        assert!(extracted.contains("| Simulink (.slx) | 40 |"));
    }

    #[test]
    fn guard_list_dir_policy_and_ordering() {
        let p = test_policy();
        // Downloads --list -> ask in study, deny in restricted
        let dl_list = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --list "C:\Users\demo\Downloads""#;
        let res_study = evaluate_hook(&hook_call("run_command", json!({ "CommandLine": dl_list })), "study", &p);
        assert_eq!(res_study["decision"], "ask");
        assert_eq!(res_study["root_key"], "downloads");
        assert_eq!(res_study["action"], "Klasör Listeleme");
        assert!(res_study["dst_path"].is_null());
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": dl_list })), "restricted", &p)["decision"],
            "deny"
        );

        // Vault and Drive --list -> auto allow in both restricted and study
        let vault_list = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --list "C:\Users\demo\Desktop\AgyDesk_Belgeler""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": vault_list })), "restricted", &p)["decision"],
            "allow"
        );
        let drive_list = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --list "G:\Drive'ım""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": drive_list })), "study", &p)["decision"],
            "allow"
        );

        // Project dir, .git, shell injection -> HARD DENY even in study
        let proj_list = r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --list "C:\Users\demo\ai-workstation""#;
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": proj_list })), "study", &p)["decision"],
            "deny"
        );
        let inj_list = format!("{}; whoami", dl_list);
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": inj_list })), "study", &p)["decision"],
            "deny"
        );

        // list_dir_entries skips sensitive dirs and returns entries
        let base = std::env::temp_dir().join(format!("agydesk_list_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join(".git")).unwrap();
        std::fs::create_dir_all(base.join("AltKlasor")).unwrap();
        std::fs::write(base.join("not.pdf"), b"abc").unwrap();
        let items = list_dir_entries(&base, &p).unwrap();
        let names: Vec<&str> = items.iter().map(|i| i.3.as_str()).collect();
        assert!(names.contains(&"not.pdf"));
        assert!(names.contains(&"AltKlasor"));
        assert!(!names.contains(&".git"));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn study_scope_allows_browser_mcp_with_approval_and_blocks_other_mcp() {
        let p = test_policy();
        let schema_read = hook_call(
            "read_file",
            json!({ "Path": r"C:\Users\demo\.gemini\antigravity-cli\mcp\chrome-devtools\list_pages.json" }),
        );
        assert_eq!(evaluate_hook(&schema_read, "study", &p)["decision"], "allow");
        assert_eq!(evaluate_hook(&schema_read, "restricted", &p)["decision"], "allow");

        let schema_write = hook_call(
            "write_file",
            json!({ "Path": r"C:\Users\demo\.gemini\antigravity-cli\mcp\chrome-devtools\list_pages.json" }),
        );
        assert_eq!(evaluate_hook(&schema_write, "study", &p)["decision"], "deny");
        let cfg_read = hook_call(
            "read_file",
            json!({ "Path": r"C:\Users\demo\.gemini\config\mcp_config.json" }),
        );
        assert_eq!(evaluate_hook(&cfg_read, "study", &p)["decision"], "deny");

        let cdp_call = hook_call(
            "call_mcp_tool",
            json!({ "ServerName": "chrome-devtools", "ToolName": "list_pages", "Arguments": {} }),
        );
        let res_study = evaluate_hook(&cdp_call, "study", &p);
        assert_eq!(res_study["decision"], "ask");
        assert_eq!(res_study["root_key"], "browser");
        let res_restricted = evaluate_hook(&cdp_call, "restricted", &p);
        assert_eq!(res_restricted["decision"], "ask");
        assert_eq!(res_restricted["root_key"], "browser");

        // AgyCal helpers allowed in both AgyNote (restricted) and AgyStudy (study)
        let cal_list = hook_call(
            "run_command",
            json!({ "CommandLine": format!("\"{}\" --cal-list", p.project_dir.join("agydesk-guard.exe").display()) }),
        );
        assert_eq!(evaluate_hook(&cal_list, "restricted", &p)["decision"], "allow");
        assert_eq!(evaluate_hook(&cal_list, "study", &p)["decision"], "allow");

        let bad_upload = hook_call(
            "call_mcp_tool",
            json!({
                "ServerName": "chrome-devtools",
                "ToolName": "upload_file",
                "Arguments": { "filePath": r"C:\Users\demo\ai-workstation\atolye.db" }
            }),
        );
        assert_eq!(evaluate_hook(&bad_upload, "study", &p)["decision"], "deny");

        let graph_call = hook_call(
            "call_mcp_tool",
            json!({ "ServerName": "graphify", "ToolName": "query_graph", "Arguments": {} }),
        );
        assert_eq!(evaluate_hook(&graph_call, "study", &p)["decision"], "deny");
    }

    #[test]
    fn allows_gemini_brain_images_read_and_copy_but_blocks_non_images_and_writes() {
        let p = test_policy();
        let brain_png = r"C:\Users\demo\.gemini\antigravity-cli\brain\conv-123\diagram.png";
        let brain_webp = r"C:\Users\demo\.gemini\antigravity\brain\conv-123\photo.webp";
        let brain_jsonl = r"C:\Users\demo\.gemini\antigravity-cli\brain\conv-123\transcript.jsonl";

        // Reading generated images in brain is auto-allowed in both study and restricted
        assert_eq!(
            evaluate_hook(&hook_call("read_file", json!({ "Path": brain_png })), "study", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("read_file", json!({ "Path": brain_png })), "restricted", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("view_file", json!({ "Path": brain_webp })), "study", &p)["decision"],
            "allow"
        );

        // Non-image files in brain and writes to brain remain strictly denied
        assert_eq!(
            evaluate_hook(&hook_call("read_file", json!({ "Path": brain_jsonl })), "study", &p)["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(&hook_call("write_file", json!({ "Path": brain_png })), "study", &p)["decision"],
            "deny"
        );
        assert_eq!(
            evaluate_hook(&hook_call("list_dir", json!({ "Path": r"C:\Users\demo\.gemini\antigravity-cli\brain\conv-123" })), "study", &p)["decision"],
            "deny"
        );

        // Copying generated brain image into Vault via agydesk-guard --copy is auto-allowed
        let ok_copy = format!(
            r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --copy "{}" "C:\Users\demo\Desktop\AgyDesk_Belgeler\Alanlar\Mikrodalga\_gorseller\diagram.png""#,
            brain_png
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": ok_copy })), "study", &p)["decision"],
            "allow"
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": ok_copy })), "restricted", &p)["decision"],
            "allow"
        );

        // --move from brain, --copy of non-image from brain, and --copy INTO brain are denied
        let bad_move = format!(
            r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --move "{}" "C:\Users\demo\Desktop\AgyDesk_Belgeler\diagram.png""#,
            brain_png
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": bad_move })), "study", &p)["decision"],
            "deny"
        );
        let bad_non_img = format!(
            r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --copy "{}" "C:\Users\demo\Desktop\AgyDesk_Belgeler\leak.txt""#,
            brain_jsonl
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": bad_non_img })), "study", &p)["decision"],
            "deny"
        );
        let bad_dst_brain = format!(
            r#"C:\Users\demo\ai-workstation\agydesk-guard.exe --copy "C:\Users\demo\Desktop\AgyDesk_Belgeler\a.png" "{}""#,
            brain_png
        );
        assert_eq!(
            evaluate_hook(&hook_call("run_command", json!({ "CommandLine": bad_dst_brain })), "study", &p)["decision"],
            "deny"
        );
    }

    #[test]
    fn ensure_vault_guard_hook_merges_and_fails_closed_when_missing_binary() {
        let tmp = std::env::temp_dir().join(format!("agydesk_hook_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(tmp.join(".agents")).unwrap();

        // Missing guard binary must fail-closed.
        let missing_bin = tmp.join("nonexistent-guard.exe");
        assert!(ensure_vault_guard_hook_in(&tmp, &missing_bin, false).is_err());

        // Existing custom user hook must be preserved when merging agydesk-vault-guard.
        let hooks_file = tmp.join(".agents").join("hooks.json");
        std::fs::write(
            &hooks_file,
            r#"{"custom-linter":{"PostToolUse":[{"matcher":"write_file","hooks":[{"command":"lint"}]}]}}"#,
        )
        .unwrap();
        let fake_guard = tmp.join("agydesk-guard.exe");
        std::fs::write(&fake_guard, b"MZ").unwrap();

        ensure_vault_guard_hook_in(&tmp, &fake_guard, false).expect("hook install must succeed");
        let parsed: Value =
            serde_json::from_str(&std::fs::read_to_string(&hooks_file).unwrap()).unwrap();
        assert!(parsed.get("custom-linter").is_some(), "existing hook preserved");
        assert_eq!(
            parsed["agydesk-vault-guard"]["PreToolUse"][0]["matcher"],
            "*"
        );
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn extract_call_key_identifies_unique_tool_call() {
        let payload = json!({
            "conversationId": "conv-123",
            "stepIdx": 7,
            "toolCall": { "id": "toolu_01", "name": "run_command", "args": {} }
        });
        assert_eq!(
            extract_call_key(&payload).as_deref(),
            Some("conv-123|7|toolu_01")
        );
        assert_eq!(extract_call_key(&json!({"toolCall": {"name": "run_command"}})), None);
    }
}
