use crate::config::{AGY_BIN, DB_PATH, PROVIDERS, WORKSPACE};
use once_cell::sync::Lazy;
use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const CREATE_NO_WINDOW: u32 = 0x08000000;
const USAGE_TTL_S: f64 = 300.0;

#[derive(Clone)]
pub struct LiveQuotaInfo {
    group: String,
    label: String,
    models: String,
    used_pct: u32,
    remaining_pct: u32,
    reset_s: i64,
    detail: String,
    buckets: Vec<Value>,
    providers: Vec<String>,
}

#[derive(Clone)]
pub struct LiveUsageSnapshot {
    groups: Vec<LiveQuotaInfo>,
    by_provider: HashMap<String, LiveQuotaInfo>,
}

struct UsageCache {
    ts: f64,
    data: Option<LiveUsageSnapshot>,
}

static USAGE_CACHE: Lazy<Mutex<UsageCache>> = Lazy::new(|| {
    Mutex::new(UsageCache {
        ts: 0.0,
        data: None,
    })
});

fn parse_iso8601_utc(s: &str) -> Option<f64> {
    let s = s.trim();
    if s.len() < 19 {
        return None;
    }
    let y: i64 = s.get(0..4)?.parse().ok()?;
    let m: i64 = s.get(5..7)?.parse().ok()?;
    let d: i64 = s.get(8..10)?.parse().ok()?;
    let hh: i64 = s.get(11..13)?.parse().ok()?;
    let mm: i64 = s.get(14..16)?.parse().ok()?;
    let ss: i64 = s.get(17..19)?.parse().ok()?;
    let y_adj = y - if m <= 2 { 1 } else { 0 };
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = y_adj - era * 400;
    let mp = m + if m > 2 { -3 } else { 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some((days * 86400 + hh * 3600 + mm * 60 + ss) as f64)
}

fn iso_to_reset_s(iso_str: &str, now: f64) -> i64 {
    let Some(ts) = parse_iso8601_utc(iso_str) else {
        return 0;
    };
    ((ts - now) as i64).max(0)
}

fn fmt_dur_tr(reset_s: i64) -> String {
    if reset_s <= 0 {
        return String::new();
    }
    let days = reset_s / 86400;
    let hours = (reset_s % 86400) / 3600;
    let mins = (reset_s % 3600) / 60;
    if days > 0 {
        if hours > 0 {
            format!("{} gün {} sa", days, hours)
        } else {
            format!("{} gün", days)
        }
    } else if hours > 0 {
        if mins > 0 {
            format!("{} sa {} dk", hours, mins)
        } else {
            format!("{} sa", hours)
        }
    } else {
        format!("{} dk", mins.max(1))
    }
}

fn friendly_group_label(g_name: &str) -> String {
    let trimmed = g_name.trim();
    match trimmed.to_lowercase().as_str() {
        "gemini models" => "Gemini Modelleri".to_string(),
        "claude and gpt models" => "Claude & GPT Modelleri".to_string(),
        _ if !trimmed.is_empty() => trimmed.to_string(),
        _ => "Bulut Modelleri".to_string(),
    }
}

fn extract_group_models(g_desc: &str) -> String {
    let trimmed = g_desc.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let low = trimmed.to_lowercase();
    for prefix in [
        "models within this group:",
        "models in this group:",
        "included models:",
    ] {
        if low.starts_with(prefix) {
            return trimmed[prefix.len()..].trim().to_string();
        }
    }
    trimmed.to_string()
}

fn group_slug(g_name: &str) -> String {
    let mut s = String::new();
    let mut prev_dash = false;
    for ch in g_name.trim().to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            s.push(ch);
            prev_dash = false;
        } else if !prev_dash && !s.is_empty() {
            s.push('-');
            prev_dash = true;
        }
    }
    s.trim_matches('-').to_string()
}

fn match_providers_for_group(g_name: &str, g_desc: &str, b_ids: &str) -> Vec<&'static str> {
    fn push_uniq(list: &mut Vec<&'static str>, p: &'static str) {
        if !list.contains(&p) {
            list.push(p);
        }
    }
    let low = format!("{} {} {}", g_name, g_desc, b_ids).to_lowercase();
    let mut matched: Vec<&'static str> = Vec::new();

    if low.contains("argon") {
        push_uniq(&mut matched, "gemini-argon");
    }
    if low.contains("neon") {
        push_uniq(&mut matched, "gemini-neon");
    }
    if low.contains("hydrogen") || low.contains("flash") {
        push_uniq(&mut matched, "gemini-hydrogen");
    }
    if low.contains("opus") {
        push_uniq(&mut matched, "claude-opus");
    }
    if low.contains("sonnet") {
        push_uniq(&mut matched, "claude-sonnet");
    }

    let has_any_gemini = matched.iter().any(|p| p.starts_with("gemini-"));
    if !has_any_gemini && low.contains("gemini") {
        push_uniq(&mut matched, "gemini-argon");
        push_uniq(&mut matched, "gemini-neon");
        push_uniq(&mut matched, "gemini-hydrogen");
    }

    let has_any_claude = matched.iter().any(|p| p.starts_with("claude-"));
    if !has_any_claude && (low.contains("claude") || low.contains("gpt") || b_ids.contains("3p-")) {
        push_uniq(&mut matched, "claude-opus");
        push_uniq(&mut matched, "claude-sonnet");
    }

    matched
}

fn summarize_group_buckets(
    g_name: &str,
    g_desc: &str,
    raw_buckets: &[Value],
    now: f64,
) -> LiveQuotaInfo {
    let mut buckets = Vec::new();
    let mut pieces = Vec::new();
    let mut active_candidates: Vec<(u32, i64)> = Vec::new();

    for b in raw_buckets {
        let disabled = b.get("disabled").and_then(|v| v.as_bool()).unwrap_or(false);
        let rem_frac = b
            .get("remaining_fraction")
            .and_then(|v| v.as_f64())
            .unwrap_or(if disabled { 1.0 } else { 0.0 });
        let rem_pct = ((rem_frac * 100.0).round() as i64).clamp(0, 100) as u32;
        let reset_time = b
            .get("reset_time")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let reset_s = if disabled {
            0
        } else {
            iso_to_reset_s(&reset_time, now)
        };
        let b_name = b.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let win = b
            .get("window")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| {
                if b_name.to_lowercase().contains("five hour") {
                    "5h".to_string()
                } else {
                    "weekly".to_string()
                }
            });
        let w_label = if win == "5h" {
            "5 sa".to_string()
        } else if win == "weekly" {
            "Haftalık".to_string()
        } else if !b_name.is_empty() {
            b_name.to_string()
        } else {
            "Limit".to_string()
        };
        let b_id = b
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or(&win)
            .to_string();

        buckets.push(json!({
            "id": b_id,
            "name": if b_name.is_empty() { &w_label } else { b_name },
            "window": win,
            "remaining_pct": rem_pct,
            "disabled": disabled,
            "reset_s": reset_s,
            "reset_time": reset_time
        }));

        if disabled {
            pieces.push(format!("{}: devre dışı", w_label));
        } else {
            let dur = fmt_dur_tr(reset_s);
            if dur.is_empty() {
                pieces.push(format!("{}: %{}", w_label, rem_pct));
            } else {
                pieces.push(format!("{}: %{} ({})", w_label, rem_pct, dur));
            }
            active_candidates.push((rem_pct, reset_s));
        }
    }

    let (rem_pct, used_pct, reset_s) = if !active_candidates.is_empty() {
        active_candidates.sort_by_key(|&(rem, rst)| (rem, if rst > 0 { rst } else { i64::MAX }));
        let (r, rst) = active_candidates[0];
        (r, 100u32.saturating_sub(r), rst)
    } else {
        (100, 0, 0)
    };

    LiveQuotaInfo {
        group: g_name.to_string(),
        label: friendly_group_label(g_name),
        models: extract_group_models(g_desc),
        used_pct,
        remaining_pct: rem_pct,
        reset_s,
        detail: if pieces.is_empty() {
            g_name.to_string()
        } else {
            pieces.join(" · ")
        },
        buckets,
        providers: Vec::new(),
    }
}

fn parse_agy_usage_json(raw: &str, now: f64) -> Option<LiveUsageSnapshot> {
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }
    let obj: Value = serde_json::from_str(text).ok()?;
    let groups_arr = obj
        .get("command")?
        .get("data")?
        .get("groups")?
        .as_array()?;
    if groups_arr.is_empty() {
        return None;
    }

    let mut groups: Vec<LiveQuotaInfo> = Vec::new();
    let mut group_matches: Vec<Vec<&'static str>> = Vec::new();

    for g in groups_arr {
        let g_name = g.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let g_desc = g.get("description").and_then(|v| v.as_str()).unwrap_or("");
        let Some(raw_buckets) = g.get("buckets").and_then(|v| v.as_array()) else {
            continue;
        };
        if raw_buckets.is_empty() {
            continue;
        }
        let b_ids: String = raw_buckets
            .iter()
            .filter_map(|b| b.get("id").and_then(|v| v.as_str()))
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase();

        let info = summarize_group_buckets(g_name, g_desc, raw_buckets, now);
        let matched = match_providers_for_group(g_name, g_desc, &b_ids);
        groups.push(info);
        group_matches.push(matched);
    }

    if groups.is_empty() {
        return None;
    }

    // Assign each internal provider to its most specific matching group
    // (e.g. a dedicated Argon group wins over a broad Gemini group; unified Gemini pool covers all).
    let mut provider_owner: HashMap<&'static str, (usize, usize)> = HashMap::new();
    for (idx, matched) in group_matches.iter().enumerate() {
        let specificity = matched.len().max(1);
        for &prov in matched {
            let replace = match provider_owner.get(prov) {
                None => true,
                Some(&(_, prev_spec)) => specificity < prev_spec,
            };
            if replace {
                provider_owner.insert(prov, (idx, specificity));
            }
        }
    }

    // Fallback: if any gemini provider wasn't explicitly named, bind to the broadest Gemini group.
    if let Some((gem_idx, _)) = groups.iter().enumerate().find(|(_, g)| {
        g.group.to_lowercase().contains("gemini") || g.models.to_lowercase().contains("gemini")
    }) {
        for prov in ["gemini-argon", "gemini-neon", "gemini-hydrogen"] {
            provider_owner.entry(prov).or_insert((gem_idx, 99));
        }
    }

    let mut by_provider: HashMap<String, LiveQuotaInfo> = HashMap::new();
    for (prov, &(idx, _)) in &provider_owner {
        groups[idx].providers.push((*prov).to_string());
    }
    for g in &mut groups {
        g.providers.sort();
    }
    for (prov, &(idx, _)) in &provider_owner {
        by_provider.insert((*prov).to_string(), groups[idx].clone());
    }

    Some(LiveUsageSnapshot {
        groups,
        by_provider,
    })
}

pub fn fetch_agy_usage(force: bool) -> Option<LiveUsageSnapshot> {
    let now = now_ts();
    if !force {
        if let Ok(cache) = USAGE_CACHE.lock() {
            if let Some(ref data) = cache.data {
                if (now - cache.ts) < USAGE_TTL_S {
                    return Some(data.clone());
                }
            }
        }
    }

    let bin = &*AGY_BIN;
    let mut cmd = if bin.to_lowercase().ends_with(".cmd") || bin.to_lowercase().ends_with(".bat") {
        let mut c = Command::new("cmd.exe");
        c.args(["/C", bin]);
        c
    } else {
        Command::new(bin)
    };
    cmd.args(["-p", "/usage", "--output-format", "json"])
        .current_dir(&*WORKSPACE)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);

    if let Ok(output) = cmd.output() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        if let Some(parsed) = parse_agy_usage_json(&stdout, now) {
            if let Ok(mut cache) = USAGE_CACHE.lock() {
                cache.ts = now;
                cache.data = Some(parsed.clone());
            }
            if let Ok(c) = open_conn() {
                let _ = c.execute(
                    "INSERT INTO agy_usage_cache(id,raw,ts) VALUES(1,?1,?2)
                     ON CONFLICT(id) DO UPDATE SET raw=excluded.raw, ts=excluded.ts",
                    params![stdout.as_ref(), now],
                );
                for (prov, info) in &parsed.by_provider {
                    if info.used_pct >= 100 && info.reset_s > 0 {
                        let until = now + (info.reset_s.max(60) as f64);
                        let _ = c.execute(
                            "INSERT INTO exhausted(provider,until_ts) VALUES(?1,?2)
                             ON CONFLICT(provider) DO UPDATE SET until_ts=excluded.until_ts",
                            params![prov, until],
                        );
                    } else if info.used_pct < 100 {
                        let _ = c.execute("DELETE FROM exhausted WHERE provider=?1", params![prov]);
                    }
                }
            }
            return Some(parsed);
        } else if let Ok(mut cache) = USAGE_CACHE.lock() {
            cache.ts = now;
        }
    } else if let Ok(mut cache) = USAGE_CACHE.lock() {
        cache.ts = now;
    }

    if let Some(cached) = USAGE_CACHE.lock().ok().and_then(|c| c.data.clone()) {
        return Some(cached);
    }
    if let Ok(c) = open_conn() {
        if let Ok(raw) = c.query_row("SELECT raw FROM agy_usage_cache WHERE id=1", [], |r| {
            r.get::<_, String>(0)
        }) {
            if let Some(parsed) = parse_agy_usage_json(&raw, now) {
                if let Ok(mut cache) = USAGE_CACHE.lock() {
                    cache.data = Some(parsed.clone());
                }
                return Some(parsed);
            }
        }
    }
    None
}


fn now_ts() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

fn open_conn() -> rusqlite::Result<Connection> {
    let c = Connection::open(&*DB_PATH)?;
    let _ = c.busy_timeout(std::time::Duration::from_millis(3000));
    Ok(c)
}

pub fn init() {
    let Ok(c) = open_conn() else { return };
    let _ = c.execute_batch(
        "CREATE TABLE IF NOT EXISTS usage(
          id INTEGER PRIMARY KEY, provider TEXT, ts REAL, tokens INTEGER, real INTEGER);
        CREATE TABLE IF NOT EXISTS log(
          id INTEGER PRIMARY KEY, ts REAL, session TEXT, msg TEXT, kind TEXT);
        CREATE TABLE IF NOT EXISTS checkpoint(
          id INTEGER PRIMARY KEY, ts REAL, session TEXT, ref TEXT, note TEXT, undone INTEGER DEFAULT 0);
        CREATE TABLE IF NOT EXISTS sessions(
          session TEXT PRIMARY KEY, conv_id TEXT, updated_ts REAL);
        CREATE TABLE IF NOT EXISTS exhausted(
          provider TEXT PRIMARY KEY, until_ts REAL);
        CREATE TABLE IF NOT EXISTS chat_msgs(
          id INTEGER PRIMARY KEY, session TEXT, w TEXT, h TEXT, ts REAL);
        CREATE TABLE IF NOT EXISTS cal_events(
          id INTEGER PRIMARY KEY, day INTEGER, title TEXT, kind TEXT, kasa TEXT);
        CREATE TABLE IF NOT EXISTS ui_state(
          key TEXT PRIMARY KEY, val TEXT, updated_ts REAL);
        CREATE TABLE IF NOT EXISTS agy_usage_cache(
          id INTEGER PRIMARY KEY CHECK(id=1), raw TEXT, ts REAL);
        CREATE TABLE IF NOT EXISTS trusted_html(
          path TEXT PRIMARY KEY, granted_ts REAL);
        CREATE TABLE IF NOT EXISTS task_lists(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          color TEXT DEFAULT '',
          icon TEXT DEFAULT '☐',
          kasa TEXT DEFAULT '',
          sort_mode TEXT DEFAULT 'manual',
          position INTEGER DEFAULT 0,
          visible INTEGER DEFAULT 1,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tasks(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          list_id INTEGER NOT NULL REFERENCES task_lists(id) ON DELETE CASCADE,
          parent_id INTEGER DEFAULT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          notes TEXT DEFAULT '',
          due_date TEXT DEFAULT '',
          due_time TEXT DEFAULT '',
          deadline TEXT DEFAULT '',
          starred INTEGER DEFAULT 0,
          status TEXT DEFAULT 'open',
          condition_type TEXT DEFAULT '',
          condition_text TEXT DEFAULT '',
          condition_state TEXT DEFAULT '',
          depends_on_id INTEGER DEFAULT NULL REFERENCES tasks(id) ON DELETE SET NULL,
          fallback_mode TEXT DEFAULT 'skip',
          fallback_text TEXT DEFAULT '',
          position INTEGER DEFAULT 0,
          origin TEXT DEFAULT 'user',
          source_ref TEXT DEFAULT '',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          completed_at INTEGER DEFAULT NULL
        );
        CREATE TABLE IF NOT EXISTS gtasks_sync_map(
          entity_type TEXT NOT NULL,
          local_id INTEGER NOT NULL,
          google_id TEXT NOT NULL,
          google_list TEXT DEFAULT '',
          last_hash TEXT NOT NULL,
          PRIMARY KEY (entity_type, local_id)
        );",
    );

    let n_tlists: i64 = c
        .query_row("SELECT COUNT(*) FROM task_lists", [], |r| r.get(0))
        .unwrap_or(0);
    if n_tlists == 0 {
        let now_i = now_ts() as i64;
        let _ = c.execute(
            "INSERT INTO task_lists(title,color,icon,kasa,sort_mode,position,visible,created_at) VALUES(?1,'','☐','','manual',0,1,?2)",
            params!["Görevlerim", now_i],
        );
    }

    if let Ok(raw) = c.query_row("SELECT raw FROM agy_usage_cache WHERE id=1", [], |r| {
        r.get::<_, String>(0)
    }) {
        if let Some(parsed) = parse_agy_usage_json(&raw, now_ts()) {
            if let Ok(mut cache) = USAGE_CACHE.lock() {
                if cache.data.is_none() {
                    cache.data = Some(parsed);
                }
            }
        }
    }

    let n_ev: i64 = c
        .query_row("SELECT COUNT(*) FROM cal_events", [], |r| r.get(0))
        .unwrap_or(0);
    // Migrate legacy gemini-flash quota counters to the shared gemini-hydrogen slot.
    let _ = c.execute(
        "UPDATE usage SET provider='gemini-hydrogen' WHERE provider='gemini-flash'",
        [],
    );
    let _ = c.execute(
        "UPDATE exhausted SET provider='gemini-hydrogen'
         WHERE provider='gemini-flash'
           AND NOT EXISTS (SELECT 1 FROM exhausted WHERE provider='gemini-hydrogen')",
        [],
    );
    let _ = c.execute("DELETE FROM exhausted WHERE provider='gemini-flash'", []);
    // seeds removed
    let _ = n_ev;
}

pub fn add_chat_msg(session: &str, w: &str, h: &str) {
    if let Ok(c) = open_conn() {
        let _ = c.execute(
            "INSERT INTO chat_msgs(session,w,h,ts) VALUES(?1,?2,?3,?4)",
            params![session, w, h, now_ts()],
        );
    }
}

pub fn get_chat_msgs() -> HashMap<String, Vec<Value>> {
    let mut out: HashMap<String, Vec<Value>> = HashMap::new();
    let Ok(c) = open_conn() else { return out };
    let Ok(mut stmt) = c.prepare("SELECT session, w, h, ts FROM chat_msgs ORDER BY id") else {
        return out;
    };
    if let Ok(rows) = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, Option<f64>>(3)?,
        ))
    }) {
        for r in rows.flatten() {
            let mut item = json!({ "w": r.1, "h": r.2 });
            if let Some(ts) = r.3 {
                item["ts"] = json!(ts);
            }
            out.entry(r.0).or_default().push(item);
        }
    }
    out
}

pub fn get_session_chat_msgs(session: &str, limit: usize) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let Ok(c) = open_conn() else { return out };
    let Ok(mut stmt) = c.prepare(
        "SELECT w, h FROM chat_msgs WHERE session=?1 ORDER BY id DESC LIMIT ?2",
    ) else {
        return out;
    };
    if let Ok(rows) = stmt.query_map(params![session, limit as i64], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    }) {
        for r in rows.flatten() {
            out.push(r);
        }
    }
    out.reverse();
    out
}

pub fn clear_chat_msgs(session: &str) {
    if let Ok(c) = open_conn() {
        let _ = c.execute("DELETE FROM chat_msgs WHERE session=?1", params![session]);
    }
}

pub fn mark_exhausted(provider: &str, reset_s: i64) {
    if let Ok(c) = open_conn() {
        let until = now_ts() + (reset_s.max(60) as f64);
        let _ = c.execute(
            "INSERT INTO exhausted(provider,until_ts) VALUES(?1,?2)
             ON CONFLICT(provider) DO UPDATE SET until_ts=excluded.until_ts",
            params![provider, until],
        );
    }
}

pub fn get_conv_id(session: &str) -> Option<String> {
    let c = open_conn().ok()?;
    c.query_row(
        "SELECT conv_id FROM sessions WHERE session=?1",
        params![session],
        |r| r.get(0),
    )
    .ok()
}

pub fn set_conv_id(session: &str, conv_id: Option<&str>) {
    let Ok(c) = open_conn() else { return };
    match conv_id {
        None => {
            let _ = c.execute("DELETE FROM sessions WHERE session=?1", params![session]);
        }
        Some(cid) => {
            let _ = c.execute(
                "INSERT INTO sessions(session,conv_id,updated_ts) VALUES(?1,?2,?3)
                 ON CONFLICT(session) DO UPDATE SET conv_id=excluded.conv_id, updated_ts=excluded.updated_ts",
                params![session, cid, now_ts()],
            );
        }
    }
}

pub fn get_compact_ctx(session: &str) -> Option<String> {
    let c = open_conn().ok()?;
    let key = format!("compact_ctx:{}", session);
    let val: String = c
        .query_row("SELECT val FROM ui_state WHERE key=?1", params![key], |r| {
            r.get(0)
        })
        .ok()?;
    if val.is_empty() {
        None
    } else {
        Some(val)
    }
}

pub fn set_compact_ctx(session: &str, summary: Option<&str>) {
    let Ok(c) = open_conn() else { return };
    let key = format!("compact_ctx:{}", session);
    match summary {
        None | Some("") => {
            let _ = c.execute("DELETE FROM ui_state WHERE key=?1", params![key]);
        }
        Some(s) => {
            let _ = c.execute(
                "INSERT INTO ui_state(key,val,updated_ts) VALUES(?1,?2,?3)
                 ON CONFLICT(key) DO UPDATE SET val=excluded.val, updated_ts=excluded.updated_ts",
                params![key, s, now_ts()],
            );
        }
    }
}

pub fn pop_compact_ctx(session: &str) -> Option<String> {
    let val = get_compact_ctx(session)?;
    set_compact_ctx(session, None);
    Some(val)
}

pub fn get_session_cwd(session: &str) -> Option<String> {
    let c = open_conn().ok()?;
    let key = format!("session_cwd:{}", session);
    let val: String = c
        .query_row("SELECT val FROM ui_state WHERE key=?1", params![key], |r| {
            r.get(0)
        })
        .ok()?;
    let trimmed = val.trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

pub fn set_session_cwd(session: &str, cwd: Option<&str>) {
    let Ok(c) = open_conn() else { return };
    let key = format!("session_cwd:{}", session);
    match cwd.map(|s| s.trim()) {
        None | Some("") => {
            let _ = c.execute("DELETE FROM ui_state WHERE key=?1", params![key]);
        }
        Some(path) => {
            let _ = c.execute(
                "INSERT INTO ui_state(key,val,updated_ts) VALUES(?1,?2,?3)
                 ON CONFLICT(key) DO UPDATE SET val=excluded.val, updated_ts=excluded.updated_ts",
                params![key, path, now_ts()],
            );
        }
    }
}

pub fn get_all_session_cwds() -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Ok(c) = open_conn() else { return out };
    let Ok(mut st) = c.prepare("SELECT key, val FROM ui_state WHERE key LIKE 'session_cwd:%'") else {
        return out;
    };
    let Ok(rows) = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) else {
        return out;
    };
    for row in rows.flatten() {
        if let Some(sess) = row.0.strip_prefix("session_cwd:") {
            let v = row.1.trim().to_string();
            if !v.is_empty() {
                out.insert(sess.to_string(), v);
            }
        }
    }
    out
}

pub fn record_usage(provider: &str, tokens: i64, real: bool) {
    if let Ok(c) = open_conn() {
        let _ = c.execute(
            "INSERT INTO usage(provider,ts,tokens,real) VALUES(?1,?2,?3,?4)",
            params![provider, now_ts(), tokens, if real { 1 } else { 0 }],
        );
    }
}

pub fn quota_status() -> Vec<Value> {
    quota_status_with(false, false)
}

pub fn quota_status_with(live: bool, refresh: bool) -> Vec<Value> {
    let mut out = Vec::new();
    let now = now_ts();
    let live_snap = if live || refresh {
        fetch_agy_usage(refresh)
    } else {
        USAGE_CACHE.lock().ok().and_then(|c| c.data.clone())
    };
    let Ok(c) = open_conn() else { return out };

    // Dynamic self-adapting mode: emit one row per real `agy /usage` quota group,
    // plus the unlimited local Ollama row.
    if let Some(ref snap) = live_snap {
        if !snap.groups.is_empty() {
            for g in &snap.groups {
                let slug = group_slug(&g.group);
                let gid = if slug.is_empty() {
                    "group:cloud".to_string()
                } else {
                    format!("group:{}", slug)
                };
                out.push(json!({
                    "id": gid,
                    "label": g.label,
                    "group": g.group,
                    "models": g.models,
                    "providers": g.providers,
                    "used_pct": g.used_pct,
                    "remaining_pct": g.remaining_pct,
                    "reset_s": g.reset_s,
                    "detail": g.detail,
                    "buckets": g.buckets,
                    "source": "agy_cli",
                    "cloud": true
                }));
            }
            for p in PROVIDERS.iter().filter(|p| p.limit.is_none()) {
                let n: i64 = c
                    .query_row(
                        "SELECT COUNT(*) FROM usage WHERE provider=?1",
                        params![p.id],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                out.push(json!({
                    "id": p.id,
                    "label": p.label,
                    "used_pct": Value::Null,
                    "count": n,
                    "reset_s": Value::Null,
                    "detail": format!("sınırsız · {} istek", n),
                    "cloud": false
                }));
            }
            return out;
        }
    }

    for p in PROVIDERS {
        let Some(limit) = p.limit else {
            let n: i64 = c
                .query_row(
                    "SELECT COUNT(*) FROM usage WHERE provider=?1",
                    params![p.id],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            out.push(json!({
                "id": p.id,
                "label": p.label,
                "used_pct": Value::Null,
                "count": n,
                "reset_s": Value::Null,
                "detail": format!("sınırsız · {} istek", n),
                "cloud": false
            }));
            continue;
        };

        let since = now - (p.window_h as f64) * 3600.0;
        let mut ts_list: Vec<f64> = Vec::new();
        if let Ok(mut st) =
            c.prepare("SELECT ts FROM usage WHERE provider=?1 AND ts>=?2 ORDER BY ts")
        {
            if let Ok(rows) = st.query_map(params![p.id, since], |r| r.get::<_, f64>(0)) {
                for t in rows.flatten() {
                    ts_list.push(t);
                }
            }
        }
        let n = ts_list.len() as u32;

        let ex: Option<f64> = c
            .query_row(
                "SELECT until_ts FROM exhausted WHERE provider=?1",
                params![p.id],
                |r| r.get(0),
            )
            .ok();

        if let Some(until_ts) = ex {
            if until_ts > now {
                out.push(json!({
                    "id": p.id,
                    "label": p.label,
                    "limit": limit,
                    "count": limit,
                    "used_pct": 100,
                    "reset_s": (until_ts - now) as i64,
                    "cloud": true
                }));
                continue;
            }
        }

        let reset = if let Some(&first) = ts_list.first() {
            ((first + (p.window_h as f64) * 3600.0 - now) as i64).max(0)
        } else {
            0
        };
        let pct = (((n as f64) / (limit as f64) * 100.0).round() as u32).min(100);
        out.push(json!({
            "id": p.id,
            "label": p.label,
            "limit": limit,
            "count": n,
            "used_pct": pct,
            "reset_s": reset,
            "cloud": true
        }));
    }
    out
}

pub fn used_pct(provider: &str) -> u32 {
    if let Ok(cache) = USAGE_CACHE.lock() {
        if let Some(ref snap) = cache.data {
            if let Some(info) = snap.by_provider.get(provider) {
                return info.used_pct;
            }
        }
    }
    for q in quota_status() {
        if q.get("id").and_then(|v| v.as_str()) == Some(provider) {
            return q.get("used_pct").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
        }
        if let Some(provs) = q.get("providers").and_then(|v| v.as_array()) {
            if provs.iter().any(|v| v.as_str() == Some(provider)) {
                return q.get("used_pct").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            }
        }
    }
    0
}

pub fn add_log(session: &str, msg: &str, kind: &str) {
    if let Ok(c) = open_conn() {
        let _ = c.execute(
            "INSERT INTO log(ts,session,msg,kind) VALUES(?1,?2,?3,?4)",
            params![now_ts(), session, msg, kind],
        );
    }
}

pub fn get_log(limit: i64) -> Vec<Value> {
    let mut out = Vec::new();
    let Ok(c) = open_conn() else { return out };
    let Ok(mut st) = c.prepare("SELECT id, ts, session, msg, kind FROM log ORDER BY id DESC LIMIT ?1") else {
        return out;
    };
    if let Ok(rows) = st.query_map(params![limit], |r| {
        Ok(json!({
            "id": r.get::<_, i64>(0)?,
            "ts": r.get::<_, f64>(1)?,
            "session": r.get::<_, String>(2)?,
            "msg": r.get::<_, String>(3)?,
            "kind": r.get::<_, String>(4)?,
        }))
    }) {
        for r in rows.flatten() {
            out.push(r);
        }
    }
    out
}

#[derive(Clone, Debug, Serialize)]
pub struct CheckpointRow {
    pub id: i64,
    pub ts: f64,
    pub session: String,
    pub reference: String,
    pub note: String,
}

pub fn add_checkpoint(session: &str, reference: &str, note: &str) {
    if let Ok(c) = open_conn() {
        let _ = c.execute(
            "INSERT INTO checkpoint(ts,session,ref,note) VALUES(?1,?2,?3,?4)",
            params![now_ts(), session, reference, note],
        );
    }
}

pub fn pending_checkpoints(session: &str) -> Vec<CheckpointRow> {
    let mut out = Vec::new();
    let Ok(c) = open_conn() else { return out };
    let Ok(mut st) = c.prepare(
        "SELECT id, ts, session, ref, note FROM checkpoint WHERE session=?1 AND undone=0 ORDER BY id",
    ) else {
        return out;
    };
    if let Ok(rows) = st.query_map(params![session], |r| {
        Ok(CheckpointRow {
            id: r.get(0)?,
            ts: r.get(1)?,
            session: r.get(2)?,
            reference: r.get(3)?,
            note: r.get(4)?,
        })
    }) {
        for r in rows.flatten() {
            out.push(r);
        }
    }
    out
}

pub fn mark_undone(session: &str) {
    if let Ok(c) = open_conn() {
        let _ = c.execute(
            "UPDATE checkpoint SET undone=1 WHERE session=?1",
            params![session],
        );
    }
}

pub fn get_cal_events() -> Vec<Value> {
    let mut out = Vec::new();
    let Ok(c) = open_conn() else { return out };
    let Ok(mut st) = c.prepare("SELECT id, day, title, kind, kasa FROM cal_events ORDER BY day, id") else {
        return out;
    };
    if let Ok(rows) = st.query_map([], |r| {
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
    out
}

pub fn add_cal_event(day: i64, title: &str, kind: &str, kasa: &str) -> Value {
    let clean = title.trim();
    if let Ok(c) = open_conn() {
        let _ = c.execute(
            "INSERT INTO cal_events(day,title,kind,kasa) VALUES(?1,?2,?3,?4)",
            params![day, clean, kind, kasa],
        );
        let id = c.last_insert_rowid();
        return json!({
            "id": id,
            "day": day,
            "title": clean,
            "kind": kind,
            "kasa": kasa
        });
    }
    json!({ "id": 0, "day": day, "title": clean, "kind": kind, "kasa": kasa })
}

pub fn del_cal_event(ev_id: i64) {
    if let Ok(c) = open_conn() {
        let _ = c.execute("DELETE FROM cal_events WHERE id=?1", params![ev_id]);
    }
}

pub fn get_cal_version_sig() -> (i64, i64, i64) {
    let Ok(c) = open_conn() else { return (0, 0, 0) };
    c.query_row(
        "SELECT COUNT(*), COALESCE(MAX(id), 0), COALESCE(SUM(LENGTH(title) * 31 + LENGTH(kasa) * 17 + day * 7 + id), 0) FROM cal_events",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .unwrap_or((0, 0, 0))
}

fn task_row_to_json(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, i64>(0)?,
        "list_id": r.get::<_, i64>(1)?,
        "parent_id": r.get::<_, Option<i64>>(2)?,
        "title": r.get::<_, String>(3)?,
        "notes": r.get::<_, String>(4)?,
        "due_date": r.get::<_, String>(5)?,
        "due_time": r.get::<_, String>(6)?,
        "deadline": r.get::<_, String>(7)?,
        "starred": r.get::<_, i64>(8)? != 0,
        "status": r.get::<_, String>(9)?,
        "condition_type": r.get::<_, String>(10)?,
        "condition_text": r.get::<_, String>(11)?,
        "condition_state": r.get::<_, String>(12)?,
        "depends_on_id": r.get::<_, Option<i64>>(13)?,
        "fallback_mode": r.get::<_, String>(14)?,
        "fallback_text": r.get::<_, String>(15)?,
        "position": r.get::<_, i64>(16)?,
        "origin": r.get::<_, String>(17)?,
        "source_ref": r.get::<_, String>(18)?,
        "created_at": r.get::<_, i64>(19)?,
        "updated_at": r.get::<_, i64>(20)?,
        "completed_at": r.get::<_, Option<i64>>(21)?,
    }))
}

const TASK_SELECT_COLS: &str = "id, list_id, parent_id, title, notes, due_date, due_time, deadline, starred, status, condition_type, condition_text, condition_state, depends_on_id, fallback_mode, fallback_text, position, origin, source_ref, created_at, updated_at, completed_at";

pub fn get_tasks_version_sig() -> (i64, i64, i64) {
    let Ok(c) = open_conn() else { return (0, 0, 0) };
    let (tc, tu): (i64, i64) = c
        .query_row(
            "SELECT COUNT(*), COALESCE(MAX(updated_at), 0) FROM tasks",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap_or((0, 0));
    let lc: i64 = c
        .query_row("SELECT COUNT(*) FROM task_lists", [], |r| r.get(0))
        .unwrap_or(0);
    (tc, tu, lc)
}

pub fn get_tasks_state() -> Value {
    let mut lists = Vec::new();
    let mut tasks = Vec::new();
    let Ok(c) = open_conn() else {
        return json!({ "lists": lists, "tasks": tasks });
    };
    if let Ok(mut st) = c.prepare(
        "SELECT id, title, color, icon, kasa, sort_mode, position, visible, created_at
         FROM task_lists ORDER BY position ASC, id ASC",
    ) {
        if let Ok(rows) = st.query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "title": r.get::<_, String>(1)?,
                "color": r.get::<_, String>(2)?,
                "icon": r.get::<_, String>(3)?,
                "kasa": r.get::<_, String>(4)?,
                "sort_mode": r.get::<_, String>(5)?,
                "position": r.get::<_, i64>(6)?,
                "visible": r.get::<_, i64>(7)? != 0,
                "created_at": r.get::<_, i64>(8)?,
            }))
        }) {
            for r in rows.flatten() {
                lists.push(r);
            }
        }
    }
    let q = format!(
        "SELECT {} FROM tasks ORDER BY position ASC, id ASC",
        TASK_SELECT_COLS
    );
    if let Ok(mut st) = c.prepare(&q) {
        if let Ok(rows) = st.query_map([], task_row_to_json) {
            for r in rows.flatten() {
                tasks.push(r);
            }
        }
    }
    json!({ "lists": lists, "tasks": tasks })
}

pub fn add_task_list(title: &str, color: &str, icon: &str, kasa: &str) -> Value {
    let clean = title.trim();
    let ic = if icon.trim().is_empty() { "☐" } else { icon.trim() };
    let now_i = now_ts() as i64;
    if let Ok(c) = open_conn() {
        let next_pos: i64 = c
            .query_row("SELECT COALESCE(MAX(position), -1) + 1 FROM task_lists", [], |r| r.get(0))
            .unwrap_or(0);
        let _ = c.execute(
            "INSERT INTO task_lists(title, color, icon, kasa, sort_mode, position, visible, created_at)
             VALUES(?1, ?2, ?3, ?4, 'manual', ?5, 1, ?6)",
            params![clean, color.trim(), ic, kasa.trim(), next_pos, now_i],
        );
        let id = c.last_insert_rowid();
        return json!({
            "id": id,
            "title": clean,
            "color": color.trim(),
            "icon": ic,
            "kasa": kasa.trim(),
            "sort_mode": "manual",
            "position": next_pos,
            "visible": true,
            "created_at": now_i,
        });
    }
    json!({ "id": 0, "title": clean })
}

pub fn update_task_list(id: i64, patch: &Value) -> Option<Value> {
    let c = open_conn().ok()?;
    if let Some(v) = patch.get("title").and_then(|x| x.as_str()) {
        let t = v.trim();
        if !t.is_empty() {
            let _ = c.execute("UPDATE task_lists SET title=?1 WHERE id=?2", params![t, id]);
        }
    }
    if let Some(v) = patch.get("color").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE task_lists SET color=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("icon").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE task_lists SET icon=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("kasa").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE task_lists SET kasa=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("sort_mode").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE task_lists SET sort_mode=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("visible").and_then(|x| x.as_bool()) {
        let _ = c.execute("UPDATE task_lists SET visible=?1 WHERE id=?2", params![if v { 1 } else { 0 }, id]);
    }
    if let Some(v) = patch.get("position").and_then(|x| x.as_i64()) {
        let _ = c.execute("UPDATE task_lists SET position=?1 WHERE id=?2", params![v, id]);
    }
    c.query_row(
        "SELECT id, title, color, icon, kasa, sort_mode, position, visible, created_at FROM task_lists WHERE id=?1",
        params![id],
        |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "title": r.get::<_, String>(1)?,
                "color": r.get::<_, String>(2)?,
                "icon": r.get::<_, String>(3)?,
                "kasa": r.get::<_, String>(4)?,
                "sort_mode": r.get::<_, String>(5)?,
                "position": r.get::<_, i64>(6)?,
                "visible": r.get::<_, i64>(7)? != 0,
                "created_at": r.get::<_, i64>(8)?,
            }))
        },
    )
    .ok()
}

pub fn del_task_list(id: i64) {
    if let Ok(c) = open_conn() {
        let _ = c.execute("DELETE FROM tasks WHERE list_id=?1", params![id]);
        let _ = c.execute("DELETE FROM task_lists WHERE id=?1", params![id]);
    }
}

pub fn add_task(req: &Value) -> Value {
    let now_i = now_ts() as i64;
    let Ok(c) = open_conn() else { return json!({}) };
    let mut list_id = req.get("list_id").and_then(|x| x.as_i64()).unwrap_or(0);
    if list_id <= 0 {
        list_id = c
            .query_row("SELECT id FROM task_lists ORDER BY position ASC, id ASC LIMIT 1", [], |r| r.get(0))
            .unwrap_or(1);
    }
    let mut parent_id = req.get("parent_id").and_then(|x| x.as_i64());
    // Enforce max 1 level of subtasks (Google Tasks API v1 parity)
    if let Some(pid) = parent_id {
        let grandparent: Option<i64> = c
            .query_row("SELECT parent_id FROM tasks WHERE id=?1", params![pid], |r| r.get(0))
            .ok()
            .flatten();
        if let Some(gp) = grandparent {
            parent_id = Some(gp);
        }
    }
    let title = req.get("title").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let notes = req.get("notes").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let due_date = req.get("due_date").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let due_time = req.get("due_time").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let deadline = req.get("deadline").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let starred = if req.get("starred").and_then(|x| x.as_bool()).unwrap_or(false) { 1 } else { 0 };
    let depends_on_id = req.get("depends_on_id").and_then(|x| x.as_i64());
    let cond_text = req.get("condition_text").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let mut cond_type = req.get("condition_type").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    if cond_type.is_empty() {
        if depends_on_id.is_some() {
            cond_type = "after_task".to_string();
        } else if !cond_text.is_empty() {
            cond_type = "manual".to_string();
        }
    }
    let mut cond_state = req.get("condition_state").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    if cond_state.is_empty() && !cond_type.is_empty() {
        cond_state = "pending".to_string();
    }
    let fallback_mode = req.get("fallback_mode").and_then(|x| x.as_str()).unwrap_or("skip").trim().to_string();
    let fallback_text = req.get("fallback_text").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let origin = req.get("origin").and_then(|x| x.as_str()).unwrap_or("user").trim().to_string();
    let source_ref = req.get("source_ref").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();

    let next_pos: i64 = c
        .query_row(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM tasks WHERE list_id=?1",
            params![list_id],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let _ = c.execute(
        "INSERT INTO tasks(
            list_id, parent_id, title, notes, due_date, due_time, deadline,
            starred, status, condition_type, condition_text, condition_state,
            depends_on_id, fallback_mode, fallback_text, position, origin,
            source_ref, created_at, updated_at, completed_at
         ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,'open',?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?18,NULL)",
        params![
            list_id, parent_id, title, notes, due_date, due_time, deadline,
            starred, cond_type, cond_text, cond_state, depends_on_id,
            fallback_mode, fallback_text, next_pos, origin, source_ref, now_i
        ],
    );
    let id = c.last_insert_rowid();
    let q = format!("SELECT {} FROM tasks WHERE id=?1", TASK_SELECT_COLS);
    c.query_row(&q, params![id], task_row_to_json)
        .unwrap_or_else(|_| json!({ "id": id, "title": title }))
}

pub fn update_task(id: i64, patch: &Value) -> Option<Value> {
    let c = open_conn().ok()?;
    let now_i = now_ts() as i64;
    if let Some(v) = patch.get("list_id").and_then(|x| x.as_i64()) {
        let _ = c.execute("UPDATE tasks SET list_id=?1 WHERE id=?2", params![v, id]);
    }
    if let Some(v) = patch.get("parent_id") {
        let pid = v.as_i64();
        let _ = c.execute("UPDATE tasks SET parent_id=?1 WHERE id=?2", params![pid, id]);
    }
    if let Some(v) = patch.get("title").and_then(|x| x.as_str()) {
        let t = v.trim();
        if !t.is_empty() {
            let _ = c.execute("UPDATE tasks SET title=?1 WHERE id=?2", params![t, id]);
        }
    }
    if let Some(v) = patch.get("notes").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE tasks SET notes=?1 WHERE id=?2", params![v, id]);
    }
    if let Some(v) = patch.get("due_date").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE tasks SET due_date=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("due_time").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE tasks SET due_time=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("deadline").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE tasks SET deadline=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("starred").and_then(|x| x.as_bool()) {
        let _ = c.execute("UPDATE tasks SET starred=?1 WHERE id=?2", params![if v { 1 } else { 0 }, id]);
    }
    if let Some(v) = patch.get("condition_type").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE tasks SET condition_type=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("condition_text").and_then(|x| x.as_str()) {
        let ct = v.trim();
        let _ = c.execute("UPDATE tasks SET condition_text=?1 WHERE id=?2", params![ct, id]);
        if ct.is_empty() && patch.get("condition_type").is_none() {
            let _ = c.execute("UPDATE tasks SET condition_type='', condition_state='' WHERE id=?1 AND depends_on_id IS NULL", params![id]);
        } else if !ct.is_empty() {
            let _ = c.execute("UPDATE tasks SET condition_type=CASE WHEN condition_type='' THEN 'manual' ELSE condition_type END, condition_state=CASE WHEN condition_state='' THEN 'pending' ELSE condition_state END WHERE id=?1", params![id]);
        }
    }
    if let Some(v) = patch.get("condition_state").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE tasks SET condition_state=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("depends_on_id") {
        let dep = v.as_i64();
        let _ = c.execute("UPDATE tasks SET depends_on_id=?1 WHERE id=?2", params![dep, id]);
    }
    if let Some(v) = patch.get("fallback_mode").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE tasks SET fallback_mode=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("fallback_text").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE tasks SET fallback_text=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("source_ref").and_then(|x| x.as_str()) {
        let _ = c.execute("UPDATE tasks SET source_ref=?1 WHERE id=?2", params![v.trim(), id]);
    }
    if let Some(v) = patch.get("position").and_then(|x| x.as_i64()) {
        let _ = c.execute("UPDATE tasks SET position=?1 WHERE id=?2", params![v, id]);
    }
    if let Some(v) = patch.get("status").and_then(|x| x.as_str()) {
        let st = match v.trim() {
            "done" | "completed" => "done",
            "skipped" => "skipped",
            _ => "open",
        };
        let comp: Option<i64> = if st == "open" { None } else { Some(now_i) };
        let _ = c.execute(
            "UPDATE tasks SET status=?1, completed_at=?2 WHERE id=?3",
            params![st, comp, id],
        );
        // Unlock tasks that depend on this task when marked done
        if st == "done" {
            let _ = c.execute(
                "UPDATE tasks SET condition_state='met', updated_at=?1
                 WHERE depends_on_id=?2 AND condition_state='pending'",
                params![now_i, id],
            );
        }
    }
    let _ = c.execute("UPDATE tasks SET updated_at=?1 WHERE id=?2", params![now_i, id]);
    let q = format!("SELECT {} FROM tasks WHERE id=?1", TASK_SELECT_COLS);
    c.query_row(&q, params![id], task_row_to_json).ok()
}

pub fn eval_task_condition(id: i64, result: &str) -> Option<Value> {
    let c = open_conn().ok()?;
    let now_i = now_ts() as i64;
    let q = format!("SELECT {} FROM tasks WHERE id=?1", TASK_SELECT_COLS);
    let cur = c.query_row(&q, params![id], task_row_to_json).ok()?;
    let mut spawned: Option<Value> = None;

    match result.trim() {
        "met" => {
            let _ = c.execute(
                "UPDATE tasks SET condition_state='met', status='open', completed_at=NULL, updated_at=?1 WHERE id=?2",
                params![now_i, id],
            );
        }
        "failed" | "skip" => {
            let _ = c.execute(
                "UPDATE tasks SET condition_state='failed', status='skipped', completed_at=?1, updated_at=?1 WHERE id=?2",
                params![now_i, id],
            );
            let fb_mode = cur.get("fallback_mode").and_then(|x| x.as_str()).unwrap_or("skip");
            let fb_text = cur.get("fallback_text").and_then(|x| x.as_str()).unwrap_or("").trim();
            if fb_mode == "spawn_task" && !fb_text.is_empty() {
                let list_id = cur.get("list_id").and_then(|x| x.as_i64()).unwrap_or(1);
                let orig_title = cur.get("title").and_then(|x| x.as_str()).unwrap_or("");
                let note = format!("B Planı (Es geçilen görev: {})", orig_title);
                let new_task = add_task(&json!({
                    "list_id": list_id,
                    "title": fb_text,
                    "notes": note,
                    "origin": "fallback",
                    "source_ref": format!("fallback:{}", id),
                }));
                spawned = Some(new_task);
            }
        }
        _ => {
            let _ = c.execute(
                "UPDATE tasks SET condition_state='pending', status='open', completed_at=NULL, updated_at=?1 WHERE id=?2",
                params![now_i, id],
            );
        }
    }
    let updated = c.query_row(&q, params![id], task_row_to_json).ok()?;
    Some(json!({ "task": updated, "spawned_task": spawned }))
}

pub fn del_task(id: i64) {
    if let Ok(c) = open_conn() {
        let _ = c.execute("DELETE FROM tasks WHERE parent_id=?1", params![id]);
        let _ = c.execute("DELETE FROM tasks WHERE id=?1", params![id]);
    }
}

pub fn reorder_tasks(items: &[(i64, i64, i64)]) {
    let Ok(c) = open_conn() else { return };
    let now_i = now_ts() as i64;
    for (tid, list_id, pos) in items {
        let _ = c.execute(
            "UPDATE tasks SET list_id=?1, position=?2, updated_at=?3 WHERE id=?4",
            params![list_id, pos, now_i, tid],
        );
    }
}

pub fn clear_completed_tasks(list_id: Option<i64>) -> i64 {
    let Ok(c) = open_conn() else { return 0 };
    if let Some(lid) = list_id {
        c.execute(
            "DELETE FROM tasks WHERE list_id=?1 AND status IN ('done','skipped')",
            params![lid],
        )
        .unwrap_or(0) as i64
    } else {
        c.execute("DELETE FROM tasks WHERE status IN ('done','skipped')", [])
            .unwrap_or(0) as i64
    }
}

pub fn get_ui_state() -> serde_json::Map<String, Value> {
    let mut out = serde_json::Map::new();
    let Ok(c) = open_conn() else { return out };
    let Ok(mut st) = c.prepare("SELECT key, val FROM ui_state") else {
        return out;
    };
    if let Ok(rows) = st.query_map([], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    }) {
        for r in rows.flatten() {
            out.insert(r.0, Value::String(r.1));
        }
    }
    out
}

pub fn set_ui_state(items: &serde_json::Map<String, Value>) {
    let Ok(mut c) = open_conn() else { return };
    let Ok(tx) = c.transaction() else { return };
    let ts = now_ts();
    for (k, v) in items {
        if k.is_empty() {
            continue;
        }
        if v.is_null() {
            let _ = tx.execute("DELETE FROM ui_state WHERE key=?1", params![k]);
        } else {
            let s = match v {
                Value::String(st) => st.clone(),
                other => other.to_string(),
            };
            let _ = tx.execute(
                "INSERT INTO ui_state(key,val,updated_ts) VALUES(?1,?2,?3)
                 ON CONFLICT(key) DO UPDATE SET val=excluded.val, updated_ts=excluded.updated_ts",
                params![k, s, ts],
            );
        }
    }
    let _ = tx.commit();
}

fn normalize_trusted_html_key(path: &std::path::Path) -> String {
    let canon = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut s = canon.to_string_lossy().to_string();
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        s = rest.to_string();
    }
    if cfg!(windows) {
        s = s.replace('/', "\\").to_ascii_lowercase();
    }
    s
}

pub fn is_trusted_html(path: &std::path::Path) -> bool {
    let key = normalize_trusted_html_key(path);
    if key.is_empty() {
        return false;
    }
    let Ok(c) = open_conn() else { return false };
    c.query_row(
        "SELECT 1 FROM trusted_html WHERE path=?1 LIMIT 1",
        params![key],
        |_| Ok(true),
    )
    .unwrap_or(false)
}

pub fn set_trusted_html(path: &std::path::Path, allow: bool) -> bool {
    let key = normalize_trusted_html_key(path);
    if key.is_empty() {
        return false;
    }
    let Ok(c) = open_conn() else { return false };
    if allow {
        let _ = c.execute(
            "INSERT INTO trusted_html(path, granted_ts) VALUES(?1, ?2)
             ON CONFLICT(path) DO UPDATE SET granted_ts=excluded.granted_ts",
            params![key, now_ts()],
        );
        true
    } else {
        let _ = c.execute("DELETE FROM trusted_html WHERE path=?1", params![key]);
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_agy_usage_json_groups() {
        let raw = r#"{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","description":"Gemini 4 Hydrogen","buckets":[{"id":"gemini-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.66,"reset_time":"2026-11-20T22:51:49Z"},{"id":"gemini-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.65,"reset_time":"2026-11-15T13:20:49Z"}]},{"name":"Claude and GPT models","description":"Claude Opus 5.5, Claude Sonnet 5.5","buckets":[{"id":"3p-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.0,"reset_time":"2026-11-17T07:42:49Z"},{"id":"3p-5h","name":"Five Hour Limit Remaining","window":"5h","disabled":true,"remaining_fraction":1.0}]},{"name":"Gemini 4 Argon","description":"Argon","buckets":[{"id":"gemini-argon-wtu-weekly","name":"Gemini 4 Argon Weekly Limit","window":"weekly","remaining_fraction":0.74,"reset_time":"2026-11-20T23:13:24Z"}]}]}}}"#;
        let parsed = parse_agy_usage_json(raw, 1794745200.0).expect("should parse");
        assert_eq!(parsed.groups.len(), 3);
        assert_eq!(parsed.by_provider["gemini-hydrogen"].remaining_pct, 65);
        assert_eq!(parsed.by_provider["gemini-hydrogen"].used_pct, 35);
        assert!(parsed.by_provider["gemini-hydrogen"].detail.contains("Haftalık: %66"));
        assert!(parsed.by_provider["gemini-hydrogen"].detail.contains("5 sa: %65"));
        assert_eq!(parsed.by_provider["gemini-argon"].remaining_pct, 74);
        assert_eq!(parsed.by_provider["gemini-argon"].used_pct, 26);
        assert_eq!(parsed.by_provider["claude-opus"].used_pct, 100);
        assert_eq!(parsed.by_provider["claude-sonnet"].used_pct, 100);
    }

    #[test]
    fn parses_unified_gemini_and_future_dynamic_groups() {
        let raw = r#"{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","description":"Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Argon, Gemini 4 Hydrogen","buckets":[{"id":"gemini-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.8031,"reset_time":"2026-11-30T20:07:18Z"},{"id":"gemini-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.6928,"reset_time":"2026-11-25T18:25:49Z"}]},{"name":"Claude and GPT models","description":"Models within this group: Claude Opus 5.5, Claude Sonnet 5.5, GPT-OSS 120B","buckets":[{"id":"3p-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":1.0,"reset_time":"1970-01-01T00:00:00Z"},{"id":"3p-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":1.0,"reset_time":"1970-01-01T00:00:00Z"}]},{"name":"Experimental Models","description":"Models within this group: Future Model X","buckets":[{"id":"exp-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.5,"reset_time":"2026-11-25T18:25:49Z"}]}]}}}"#;
        let parsed = parse_agy_usage_json(raw, 1795620000.0).expect("should parse");
        assert_eq!(parsed.groups.len(), 3);
        assert_eq!(parsed.groups[0].label, "Gemini Modelleri");
        assert_eq!(
            parsed.groups[0].models,
            "Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Argon, Gemini 4 Hydrogen"
        );
        assert_eq!(parsed.groups[2].label, "Experimental Models");
        assert_eq!(parsed.groups[2].models, "Future Model X");
        for prov in ["gemini-argon", "gemini-neon", "gemini-hydrogen"] {
            assert_eq!(parsed.by_provider[prov].remaining_pct, 69, "prov={prov}");
            assert_eq!(parsed.by_provider[prov].used_pct, 31, "prov={prov}");
        }
        for prov in ["claude-opus", "claude-sonnet"] {
            assert_eq!(parsed.by_provider[prov].remaining_pct, 100, "prov={prov}");
        }
    }
}
