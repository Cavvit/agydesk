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
    seen_keys: Vec<String>,
    total_tokens: usize,
    inject_count: usize,
    ts: i64,
    last_injected_nodes: Vec<Value>,
    last_injected_mems: Vec<Value>,
    last_injected_pins: Vec<Value>,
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
    if payload.get("lastUserInput").is_none() {
        memory_graph::log_telemetry_event(&TelemetryEvent {
            ts: now_ts(),
            source: "cli".into(),
            query_preview: "(missing lastUserInput)".into(),
            gate_open: false,
            top_score: 0.0,
            est_tokens: 0,
            latency_ms: 0,
            top_node: String::new(),
            skip_reason: "schema_warning".into(),
        });
        println!("{{}}");
        return 0;
    }
    let last_input = payload
        .get("lastUserInput")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if last_input.is_empty() {
        println!("{{}}");
        return 0;
    }
    let conv_id = payload
        .get("conversationId")
        .and_then(|v| v.as_str())
        .unwrap_or("cli_default")
        .to_string();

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
    let res = memory_graph::query_memory_adaptive(
        last_input,
        None,
        Some(&cli_sess),
        "full",
        "cli",
        1100,
        &seen_set,
        true,
        2.20,
    );

    entry.last_hash = input_hash;
    entry.ts = now_ts();

    let top_node_name = res
        .fired_nodes
        .first()
        .and_then(|n| n.get("title").and_then(|v| v.as_str()))
        .unwrap_or("")
        .to_string();

    let over_cap = entry.total_tokens >= 900 || entry.inject_count >= 3;
    let emergency_ok = res.top_score >= 4.5 && entry.inject_count < 4;
    if res.gate_open && over_cap && !emergency_ok {
        save_hook_state(state);
        memory_graph::log_telemetry_event(&TelemetryEvent {
            ts: now_ts(),
            source: "cli".into(),
            query_preview: preview_64(last_input),
            gate_open: false,
            top_score: res.top_score,
            est_tokens: 0,
            latency_ms: res.latency_ms,
            top_node: top_node_name,
            skip_reason: "budget_cap".into(),
        });
        println!("{{}}");
        return 0;
    }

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

    let out = json!({
        "injectSteps": [
            {
                "systemMessage": {
                    "systemMessage": res.context
                }
            }
        ]
    });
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
    let term_reason = payload
        .get("terminationReason")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if term_reason != "NO_TOOL_CALL" {
        println!("{}", allow);
        return 0;
    }
    let last_input = payload
        .get("lastUserInput")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if last_input.chars().count() < 20 {
        println!("{}", allow);
        return 0;
    }
    let conv_id = payload
        .get("conversationId")
        .and_then(|v| v.as_str())
        .unwrap_or("cli_default")
        .to_string();
    let transcript_path = payload
        .get("transcriptPath")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if transcript_path.is_empty() {
        println!("{}", allow);
        return 0;
    }

    let stop_hash = fnv1a_64(last_input);
    let mut state = load_hook_state();
    let entry = state.convs.entry(conv_id.clone()).or_default();
    if entry.last_stop_hash == stop_hash {
        println!("{}", allow);
        return 0;
    }

    if let Some(reply) = extract_last_planner_reply(transcript_path) {
        if reply.chars().count() >= 80 {
            let cli_sess = format!("cli:{}", conv_id);
            memory_graph::record_turn_memory_scoped(&cli_sess, "project", last_input, &reply, None);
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
    }

    println!("{}", allow);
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
