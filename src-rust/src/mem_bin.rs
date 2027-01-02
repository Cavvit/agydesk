#[allow(dead_code)]
mod config;
#[allow(dead_code)]
mod memory_graph;

use memory_graph::TelemetryEvent;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct ConvHookState {
    last_hash: u64,
    last_stop_hash: u64,
    last_prompt: String,
    seen_keys: Vec<String>,
    total_tokens: usize,
    inject_count: usize,
    ts: i64,
    last_injected_nodes: Vec<Value>,
    last_injected_mems: Vec<Value>,
    last_injected_pins: Vec<Value>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum HookClient {
    Antigravity,
    ClaudeCode,
}

#[derive(Debug)]
struct ParsedPromptHook {
    client: HookClient,
    prompt: String,
    conv_id: String,
    cwd: Option<String>,
}

#[derive(Debug)]
struct ParsedStopHook {
    client: HookClient,
    conv_id: String,
    user_text: Option<String>,
    reply: Option<String>,
    transcript_path: Option<String>,
    cwd: Option<String>,
}

fn non_empty_str(v: Option<&Value>) -> Option<String> {
    v.and_then(|x| x.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
}

fn parse_prompt_hook(payload: &Value) -> Option<ParsedPromptHook> {
    let event_name = payload
        .get("hook_event_name")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if payload.get("prompt").is_some() || event_name == "UserPromptSubmit" {
        let prompt = non_empty_str(payload.get("prompt"))?;
        let conv_id = non_empty_str(payload.get("session_id"))
            .unwrap_or_else(|| "claude_default".to_string());
        let cwd = non_empty_str(payload.get("cwd"));
        return Some(ParsedPromptHook {
            client: HookClient::ClaudeCode,
            prompt,
            conv_id,
            cwd,
        });
    }
    if payload.get("lastUserInput").is_some() {
        let prompt = non_empty_str(payload.get("lastUserInput"))?;
        let conv_id = non_empty_str(payload.get("conversationId"))
            .unwrap_or_else(|| "cli_default".to_string());
        let cwd = non_empty_str(payload.get("cwd"));
        return Some(ParsedPromptHook {
            client: HookClient::Antigravity,
            prompt,
            conv_id,
            cwd,
        });
    }
    None
}

fn format_prompt_hook_output(client: HookClient, context: &str) -> Value {
    match client {
        HookClient::ClaudeCode => json!({
            "hookSpecificOutput": {
                "hookEventName": "UserPromptSubmit",
                "additionalContext": context
            }
        }),
        HookClient::Antigravity => json!({
            "injectSteps": [
                {
                    "systemMessage": {
                        "systemMessage": context
                    }
                }
            ]
        }),
    }
}

fn parse_stop_hook(payload: &Value) -> Option<ParsedStopHook> {
    let event_name = payload
        .get("hook_event_name")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let is_claude = payload.get("last_assistant_message").is_some()
        || payload.get("session_id").is_some()
        || event_name == "Stop";

    if is_claude {
        if payload
            .get("stop_hook_active")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
        {
            return None;
        }
        let conv_id = non_empty_str(payload.get("session_id"))
            .unwrap_or_else(|| "claude_default".to_string());
        let user_text = non_empty_str(payload.get("prompt"))
            .or_else(|| non_empty_str(payload.get("lastUserInput")));
        let reply = non_empty_str(payload.get("last_assistant_message"));
        let transcript_path = non_empty_str(payload.get("transcript_path"));
        let cwd = non_empty_str(payload.get("cwd"));
        return Some(ParsedStopHook {
            client: HookClient::ClaudeCode,
            conv_id,
            user_text,
            reply,
            transcript_path,
            cwd,
        });
    }

    let term_reason = payload
        .get("terminationReason")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if term_reason != "NO_TOOL_CALL" {
        return None;
    }
    let user_text = non_empty_str(payload.get("lastUserInput"))?;
    let conv_id = non_empty_str(payload.get("conversationId"))
        .unwrap_or_else(|| "cli_default".to_string());
    let transcript_path = non_empty_str(payload.get("transcriptPath"));
    let cwd = non_empty_str(payload.get("cwd"));
    Some(ParsedStopHook {
        client: HookClient::Antigravity,
        conv_id,
        user_text: Some(user_text),
        reply: None,
        transcript_path,
        cwd,
    })
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct HookStateFile {
    convs: HashMap<String, ConvHookState>,
}

fn now_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn fnv1a_64(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn preview_64(s: &str) -> String {
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i >= 64 {
            out.push('…');
            break;
        }
        out.push(if ch == '\n' || ch == '\r' { ' ' } else { ch });
    }
    out
}

fn legacy_state_file_path() -> PathBuf {
    std::env::temp_dir().join("agydesk_mem_hook_state.json")
}

/// Hook state lives next to the memory DB so it survives temp cleanup/reboot.
fn state_file_path() -> PathBuf {
    match config::DB_PATH.parent() {
        Some(d) if !d.as_os_str().is_empty() => d.join("agydesk_mem_hook_state.json"),
        _ => legacy_state_file_path(),
    }
}

fn load_hook_state() -> HookStateFile {
    let p = state_file_path();
    fs::read_to_string(&p)
        .or_else(|_| fs::read_to_string(legacy_state_file_path()))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_hook_state(mut st: HookStateFile) {
    if st.convs.len() > 200 {
        let mut entries: Vec<(String, i64)> = st
            .convs
            .iter()
            .map(|(k, v)| (k.clone(), v.ts))
            .collect();
        entries.sort_by_key(|x| x.1);
        let drop_n = entries.len().saturating_sub(200);
        for (k, _) in entries.into_iter().take(drop_n) {
            st.convs.remove(&k);
        }
    }
    if let Ok(raw) = serde_json::to_string(&st) {
        let p = state_file_path();
        if let Some(d) = p.parent() {
            let _ = fs::create_dir_all(d);
        }
        let _ = fs::write(p, raw);
    }
}

fn run_hook() -> i32 {
    if std::env::var("AGYDESK_SCOPE").is_ok() {
        memory_graph::log_telemetry_event(&TelemetryEvent {
            ts: now_ts(),
            source: "cli".into(),
            query_preview: "(agydesk_env)".into(),
            gate_open: false,
            top_score: 0.0,
            est_tokens: 0,
            latency_ms: 0,
            top_node: String::new(),
            skip_reason: "agydesk_bypass".into(),
        });
        println!("{{}}");
        return 0;
    }
    let mut stdin_buf = String::new();
    if std::io::stdin().read_to_string(&mut stdin_buf).is_err() || stdin_buf.trim().is_empty() {
        println!("{{}}");
        return 0;
    }
    let Ok(payload) = serde_json::from_str::<Value>(&stdin_buf) else {
        memory_graph::log_telemetry_event(&TelemetryEvent {
            ts: now_ts(),
            source: "cli".into(),
            query_preview: "(invalid_json)".into(),
            gate_open: false,
            top_score: 0.0,
            est_tokens: 0,
            latency_ms: 0,
            top_node: String::new(),
            skip_reason: "schema_warning".into(),
        });
        println!("{{}}");
        return 0;
    };
    let Some(parsed) = parse_prompt_hook(&payload) else {
        if payload.get("lastUserInput").is_none() && payload.get("prompt").is_none() {
            memory_graph::log_telemetry_event(&TelemetryEvent {
                ts: now_ts(),
                source: "cli".into(),
                query_preview: "(missing prompt/lastUserInput)".into(),
                gate_open: false,
                top_score: 0.0,
                est_tokens: 0,
                latency_ms: 0,
                top_node: String::new(),
                skip_reason: "schema_warning".into(),
            });
        }
        println!("{{}}");
        return 0;
    };
    let last_input = parsed.prompt.as_str();
    let conv_id = parsed.conv_id.clone();

    let input_hash = fnv1a_64(last_input);
    let mut state = load_hook_state();
    let entry = state.convs.entry(conv_id.clone()).or_default();
    if entry.last_hash == input_hash {
        memory_graph::log_telemetry_event(&TelemetryEvent {
            ts: now_ts(),
            source: "cli".into(),
            query_preview: preview_64(last_input),
            gate_open: false,
            top_score: 0.0,
            est_tokens: 0,
            latency_ms: 0,
            top_node: String::new(),
            skip_reason: "dedup".into(),
        });
        println!("{{}}");
        return 0;
    }

    let seen_set: HashSet<String> = entry.seen_keys.iter().cloned().collect();
    let cli_sess = format!("cli:{}", conv_id);
    let query_scope = match parsed.cwd.as_deref() {
        Some(cwd) => memory_graph::project_scope_from_cwd(cwd),
        None => "full".to_string(),
    };
    // Per-turn budget (1600 chars ~ 400 tokens) without conversation-wide 3-inject/900-token cutoff;
    // read_only=false so terminal follow-up queries persist working_memory.
    let res = memory_graph::query_memory_adaptive(
        last_input,
        None,
        Some(&cli_sess),
        &query_scope,
        "cli",
        1600,
        &seen_set,
        false,
        2.20,
    );

    entry.last_hash = input_hash;
    entry.last_prompt = last_input.to_string();
    entry.ts = now_ts();

    let top_node_name = res
        .fired_nodes
        .first()
        .and_then(|n| n.get("title").and_then(|v| v.as_str()))
        .unwrap_or("")
        .to_string();

    if !res.gate_open || res.context.is_empty() {
        save_hook_state(state);
        let skip_rsn = if res.decision_zone == "gray_zone" {
            "gray_zone"
        } else {
            "below_threshold"
        };
        memory_graph::log_telemetry_event(&TelemetryEvent {
            ts: now_ts(),
            source: "cli".into(),
            query_preview: preview_64(last_input),
            gate_open: false,
            top_score: res.top_score,
            est_tokens: 0,
            latency_ms: res.latency_ms,
            top_node: String::new(),
            skip_reason: skip_rsn.into(),
        });
        println!("{{}}");
        return 0;
    }

    entry.total_tokens += res.est_tokens;
    entry.inject_count += 1;
    entry.last_injected_nodes = res.fired_nodes.clone();
    entry.last_injected_mems = res.memories.clone();
    entry.last_injected_pins = res.pinned.clone();

    for n in &res.fired_nodes {
        if let Some(p) = n.get("path").and_then(|v| v.as_str()) {
            let k = format!("node:{}", p);
            if !entry.seen_keys.contains(&k) {
                entry.seen_keys.push(k);
            }
        }
    }
    for p in &res.pinned {
        if let Some(id) = p.get("id").and_then(|v| v.as_i64()) {
            let k = format!("pin:{}", id);
            if !entry.seen_keys.contains(&k) {
                entry.seen_keys.push(k);
            }
        }
    }
    for m in &res.memories {
        if let Some(id) = m.get("id").and_then(|v| v.as_i64()) {
            let k = format!("mem:{}", id);
            if !entry.seen_keys.contains(&k) {
                entry.seen_keys.push(k);
            }
        }
    }
    if entry.seen_keys.len() > 80 {
        let excess = entry.seen_keys.len() - 80;
        entry.seen_keys.drain(0..excess);
    }
    save_hook_state(state);

    memory_graph::log_telemetry_event(&TelemetryEvent {
        ts: now_ts(),
        source: "cli".into(),
        query_preview: preview_64(last_input),
        gate_open: true,
        top_score: res.top_score,
        est_tokens: res.est_tokens,
        latency_ms: res.latency_ms,
        top_node: top_node_name,
        skip_reason: "ok".into(),
    });

    let out = format_prompt_hook_output(parsed.client, &res.context);
    println!("{}", out);
    0
}

fn read_tail_utf8(path: &str, max_bytes: u64) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let start = len.saturating_sub(max_bytes);
    f.seek(SeekFrom::Start(start)).ok()?;
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).to_string())
}

fn extract_last_planner_reply(transcript_path: &str) -> Option<String> {
    let tail = read_tail_utf8(transcript_path, 65_536)?;
    for line in tail.lines().rev() {
        let t = line.trim();
        if !t.starts_with('{') {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(t) else {
            continue;
        };
        if v.get("type").and_then(|x| x.as_str()) == Some("PLANNER_RESPONSE") {
            if let Some(c) = v.get("content").and_then(|x| x.as_str()) {
                let clean = c.trim();
                if !clean.is_empty() {
                    return Some(clean.to_string());
                }
            }
        }
    }
    None
}

fn extract_last_claude_assistant_reply(transcript_path: &str) -> Option<String> {
    let tail = read_tail_utf8(transcript_path, 131_072)?;
    for line in tail.lines().rev() {
        let t = line.trim();
        if !t.starts_with('{') {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(t) else {
            continue;
        };
        let is_asst = v.get("type").and_then(|x| x.as_str()) == Some("assistant")
            || v.get("message")
                .and_then(|m| m.get("role"))
                .and_then(|r| r.as_str())
                == Some("assistant");
        if !is_asst {
            continue;
        }
        if let Some(content) = v.get("message").and_then(|m| m.get("content")) {
            if let Some(s) = content.as_str() {
                let clean = s.trim();
                if !clean.is_empty() {
                    return Some(clean.to_string());
                }
            } else if let Some(arr) = content.as_array() {
                let parts: Vec<&str> = arr
                    .iter()
                    .filter_map(|b| {
                        if b.get("type").and_then(|t| t.as_str()) == Some("text") {
                            b.get("text").and_then(|t| t.as_str())
                        } else {
                            None
                        }
                    })
                    .collect();
                let joined = parts.join("\n").trim().to_string();
                if !joined.is_empty() {
                    return Some(joined);
                }
            }
        }
    }
    None
}

fn run_hook_stop() -> i32 {
    let allow = "{\"decision\":\"allow\"}";
    if std::env::var("AGYDESK_SCOPE").is_ok() {
        println!("{}", allow);
        return 0;
    }
    let mut stdin_buf = String::new();
    if std::io::stdin().read_to_string(&mut stdin_buf).is_err() || stdin_buf.trim().is_empty() {
        println!("{}", allow);
        return 0;
    }
    let Ok(payload) = serde_json::from_str::<Value>(&stdin_buf) else {
        println!("{}", allow);
        return 0;
    };
    let is_claude_raw = payload.get("last_assistant_message").is_some()
        || payload.get("session_id").is_some()
        || payload.get("hook_event_name").and_then(|v| v.as_str()) == Some("Stop");
    let ok_out = if is_claude_raw { "{}" } else { allow };

    let Some(parsed) = parse_stop_hook(&payload) else {
        println!("{}", ok_out);
        return 0;
    };

    let mut state = load_hook_state();
    let entry = state.convs.entry(parsed.conv_id.clone()).or_default();

    let user_text = parsed
        .user_text
        .unwrap_or_else(|| entry.last_prompt.clone());
    let user_text = user_text.trim();
    if user_text.chars().count() < 12 {
        println!("{}", ok_out);
        return 0;
    }

    let reply_opt = parsed.reply.or_else(|| {
        let tp = parsed.transcript_path.as_deref()?;
        match parsed.client {
            HookClient::ClaudeCode => extract_last_claude_assistant_reply(tp),
            HookClient::Antigravity => extract_last_planner_reply(tp),
        }
    });

    let Some(reply) = reply_opt else {
        println!("{}", ok_out);
        return 0;
    };
    let stop_hash = fnv1a_64(&format!("{}::{}", user_text, reply.chars().take(120).collect::<String>()));
    if entry.last_stop_hash == stop_hash {
        println!("{}", ok_out);
        return 0;
    }

    if reply.chars().count() >= 40 {
        let cli_sess = format!("cli:{}", parsed.conv_id);
        let cwd_str = parsed.cwd.as_deref().unwrap_or("");
        let mem_scope = memory_graph::project_scope_from_cwd(cwd_str);
        memory_graph::record_turn_memory_scoped_with_cwd(
            &cli_sess,
            &mem_scope,
            user_text,
            &reply,
            None,
            cwd_str,
        );
        if !entry.last_injected_nodes.is_empty()
            || !entry.last_injected_mems.is_empty()
            || !entry.last_injected_pins.is_empty()
        {
            let _ = memory_graph::record_reply_overlap(
                "cli",
                &reply,
                &entry.last_injected_nodes,
                &entry.last_injected_mems,
                &entry.last_injected_pins,
            );
            entry.last_injected_nodes.clear();
            entry.last_injected_mems.clear();
            entry.last_injected_pins.clear();
        }
        entry.last_stop_hash = stop_hash;
        entry.ts = now_ts();
        save_hook_state(state);
    }

    println!("{}", ok_out);
    0
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--hook") {
        std::process::exit(run_hook());
    }
    if args.iter().any(|a| a == "--hook-stop") {
        std::process::exit(run_hook_stop());
    }
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("help");
    match cmd {
        "sync" => {
            let force = args.iter().any(|a| a == "--force");
            match memory_graph::sync_vault_index_force(force) {
                Ok(stats) => {
                    println!("{}", serde_json::to_string_pretty(&stats).unwrap_or_default());
                }
                Err(e) => {
                    eprintln!("Hata: {}", e);
                    std::process::exit(1);
                }
            }
        }
        "stats" => {
            println!(
                "{}",
                serde_json::to_string_pretty(&memory_graph::get_stats()).unwrap_or_default()
            );
        }
        "query" => {
            let mut q_parts: Vec<String> = Vec::new();
            let mut scope = "full".to_string();
            let mut threshold = 2.20f64;
            let mut i = 2;
            while i < args.len() {
                match args[i].as_str() {
                    "--scope" if i + 1 < args.len() => {
                        scope = args[i + 1].clone();
                        i += 2;
                    }
                    "--threshold" if i + 1 < args.len() => {
                        threshold = args[i + 1].parse().unwrap_or(2.20);
                        i += 2;
                    }
                    "--json" => {
                        i += 1;
                    }
                    other => {
                        q_parts.push(other.to_string());
                        i += 1;
                    }
                }
            }
            let q = q_parts.join(" ");
            let res = memory_graph::debug_query_scoped(&q, None, &scope, threshold);
            println!("{}", serde_json::to_string_pretty(&res).unwrap_or_default());
        }
        "save" => {
            let topic = args.get(2).cloned().unwrap_or_default();
            let content = args.get(3).cloned().unwrap_or_default();
            let mut scope = "global".to_string();
            let mut tags = String::new();
            let mut write_md = true;
            let mut i = 4;
            while i < args.len() {
                match args[i].as_str() {
                    "--scope" if i + 1 < args.len() => {
                        scope = args[i + 1].clone();
                        i += 2;
                    }
                    "--tags" if i + 1 < args.len() => {
                        tags = args[i + 1].clone();
                        i += 2;
                    }
                    "--no-md" => {
                        write_md = false;
                        i += 1;
                    }
                    _ => i += 1,
                }
            }
            match memory_graph::pin_memory(&scope, &topic, &content, &tags, write_md) {
                Ok(v) => println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default()),
                Err(e) => {
                    eprintln!("Hata: {}", e);
                    std::process::exit(1);
                }
            }
        }
        "doctor" => {
            let prune = args.iter().any(|a| a == "--prune");
            let doc = memory_graph::run_doctor(prune);
            println!("{}", serde_json::to_string_pretty(&doc).unwrap_or_default());
        }
        "block" | "unblock" => {
            let add = cmd == "block";
            let kind = args.get(2).map(|s| s.as_str()).unwrap_or("");
            let key = args.get(3).map(|s| s.as_str()).unwrap_or("");
            let reason = args.get(4).map(|s| s.as_str()).unwrap_or("");
            match memory_graph::set_blocklist(kind, key, reason, add) {
                Ok(v) => println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default()),
                Err(e) => {
                    eprintln!("Hata: {}", e);
                    std::process::exit(1);
                }
            }
        }
        "report" => {
            if args.iter().any(|a| a == "--clear") {
                let _ = memory_graph::clear_telemetry();
                println!("{{\"ok\":true,\"cleared\":true}}");
            } else if args.iter().any(|a| a == "--on") {
                let st = memory_graph::set_telemetry_enabled(true).unwrap_or(true);
                println!("{{\"ok\":true,\"enabled\":{}}}", st);
            } else if args.iter().any(|a| a == "--off") {
                let st = memory_graph::set_telemetry_enabled(false).unwrap_or(false);
                println!("{{\"ok\":true,\"enabled\":{}}}", st);
            } else {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&memory_graph::get_telemetry_report(25))
                        .unwrap_or_default()
                );
            }
        }
        "adapt" => {
            if args.iter().any(|a| a == "--reset") {
                match memory_graph::reset_adaptive_params() {
                    Ok(v) => println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default()),
                    Err(e) => {
                        eprintln!("Hata: {}", e);
                        std::process::exit(1);
                    }
                }
            } else {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&memory_graph::get_adaptive_report())
                        .unwrap_or_default()
                );
            }
        }
        "restore" => match memory_graph::restore_curated_backup() {
            Ok(v) => println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default()),
            Err(e) => {
                eprintln!("Hata: {}", e);
                std::process::exit(1);
            }
        },
        _ => {
            println!("Kullanım: agydesk-mem [--hook | --hook-stop | sync [--force] | stats | query <metin> | save <konu> <icerik> | doctor [--prune] | block/unblock | report [--clear|--on|--off] | adapt [--reset] | restore]");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_code_prompt_hook_parses_and_formats_additional_context() {
        let payload = json!({
            "hook_event_name": "UserPromptSubmit",
            "session_id": "sess-claude-42",
            "cwd": r"C:\Users\cavit\agydesk",
            "prompt": "PID faz payı kararımız neydi?"
        });
        let parsed = parse_prompt_hook(&payload).expect("Claude Code prompt payload must parse");
        assert_eq!(parsed.client, HookClient::ClaudeCode);
        assert_eq!(parsed.conv_id, "sess-claude-42");
        assert_eq!(parsed.cwd.as_deref(), Some(r"C:\Users\cavit\agydesk"));
        assert_eq!(parsed.prompt, "PID faz payı kararımız neydi?");

        let out = format_prompt_hook_output(parsed.client, "[HAFIZA GRAFI]\n• PID notu");
        assert_eq!(
            out["hookSpecificOutput"]["hookEventName"],
            "UserPromptSubmit"
        );
        assert_eq!(
            out["hookSpecificOutput"]["additionalContext"],
            "[HAFIZA GRAFI]\n• PID notu"
        );
        assert!(out.get("injectSteps").is_none());
    }

    #[test]
    fn antigravity_prompt_hook_preserves_inject_steps_format() {
        let payload = json!({
            "conversationId": "agy-conv-7",
            "lastUserInput": "Zihin ağacı durumunu özetle"
        });
        let parsed = parse_prompt_hook(&payload).expect("Antigravity payload must parse");
        assert_eq!(parsed.client, HookClient::Antigravity);
        assert_eq!(parsed.conv_id, "agy-conv-7");

        let out = format_prompt_hook_output(parsed.client, "ctx-body");
        assert_eq!(
            out["injectSteps"][0]["systemMessage"]["systemMessage"],
            "ctx-body"
        );
        assert!(out.get("hookSpecificOutput").is_none());
    }

    #[test]
    fn claude_code_stop_hook_parses_last_assistant_message_and_cwd() {
        let payload = json!({
            "hook_event_name": "Stop",
            "session_id": "sess-claude-42",
            "cwd": r"C:\Users\cavit\TermalHDR",
            "last_assistant_message": "TermalHDR eğitiminde YOLOv8l için batch 16 seçtik ve doğruladık.",
            "stop_hook_active": false
        });
        let parsed = parse_stop_hook(&payload).expect("Claude Code stop payload must parse");
        assert_eq!(parsed.client, HookClient::ClaudeCode);
        assert_eq!(parsed.conv_id, "sess-claude-42");
        assert_eq!(parsed.cwd.as_deref(), Some(r"C:\Users\cavit\TermalHDR"));
        assert!(parsed
            .reply
            .as_deref()
            .unwrap_or("")
            .contains("YOLOv8l"));

        let active_guard = json!({
            "hook_event_name": "Stop",
            "session_id": "sess-claude-42",
            "stop_hook_active": true
        });
        assert!(
            parse_stop_hook(&active_guard).is_none(),
            "stop_hook_active=true must be skipped to avoid loops"
        );
    }
}
