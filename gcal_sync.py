"""Two-way sync between AgyCal/AgyTasks (agydesk.db) and Google Calendar + Google Tasks."""

import argparse
import hashlib
import json
import os
import re
import sqlite3
import time
from datetime import datetime, timedelta, timezone

from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build

SCOPES = [
    "https://www.googleapis.com/auth/calendar",
    "https://www.googleapis.com/auth/tasks",
]
BASE_DIR = os.environ.get("AGYDESK_DIR") or os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "agydesk.db")
CREDS_PATH = os.path.join(BASE_DIR, "gcal_credentials.json")
TOKEN_PATH = os.path.join(BASE_DIR, "gcal_token.json")
TZ = "Europe/Istanbul"


def get_creds():
    creds = None
    if os.path.exists(TOKEN_PATH):
        try:
            with open(TOKEN_PATH, "r", encoding="utf-8") as f:
                tok_data = json.load(f)
            stored_scopes = set(tok_data.get("scopes") or [])
            if set(SCOPES).issubset(stored_scopes):
                creds = Credentials.from_authorized_user_file(TOKEN_PATH, SCOPES)
        except Exception:
            creds = None
    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            try:
                creds.refresh(Request())
            except Exception:
                creds = None
        if not creds or not creds.valid:
            flow = InstalledAppFlow.from_client_secrets_file(CREDS_PATH, SCOPES)
            creds = flow.run_local_server(port=0)
        with open(TOKEN_PATH, "w", encoding="utf-8") as f:
            f.write(creds.to_json())
    return creds


def get_service(creds=None):
    return build("calendar", "v3", credentials=creds or get_creds())


def get_tasks_service(creds=None):
    return build("tasks", "v1", credentials=creds or get_creds())


def ensure_map_table(conn):
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS gcal_sync_map (
            cal_event_id INTEGER PRIMARY KEY,
            gcal_event_id TEXT UNIQUE NOT NULL,
            last_hash TEXT NOT NULL
        )
        """
    )
    conn.commit()


def local_to_gcal_body(title, kind, kasa_json):
    meta = json.loads(kasa_json) if kasa_json else {}
    date_str = meta.get("date", "")
    all_day = bool(meta.get("allDay", False))
    start_t = meta.get("start", "") or "09:00"
    end_t = meta.get("end", "")

    if all_day or not meta.get("start"):
        end_date = (datetime.strptime(date_str, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%d")
        start_obj = {"date": date_str}
        end_obj = {"date": end_date}
    else:
        if not end_t:
            dt_s = datetime.strptime(f"{date_str} {start_t}", "%Y-%m-%d %H:%M")
            end_t = (dt_s + timedelta(hours=1)).strftime("%H:%M")
        start_obj = {"dateTime": f"{date_str}T{start_t}:00+03:00", "timeZone": TZ}
        end_obj = {"dateTime": f"{date_str}T{end_t}:00+03:00", "timeZone": TZ}

    body = {
        "summary": title,
        "location": meta.get("loc", ""),
        "description": meta.get("desc", ""),
        "start": start_obj,
        "end": end_obj,
        "extendedProperties": {"private": {"agyKind": kind or "event"}},
    }
    return body


def gcal_to_local_fields(ev):
    title = ev.get("summary") or "(Başlıksız)"
    start = ev.get("start", {})
    end = ev.get("end", {})
    if "date" in start:
        date_str = start["date"]
        start_t, end_t, all_day = "", "", True
    else:
        dt_s = start.get("dateTime", "")
        dt_e = end.get("dateTime", "")
        date_str = dt_s[:10]
        start_t = dt_s[11:16] if len(dt_s) >= 16 else ""
        end_t = dt_e[11:16] if len(dt_e) >= 16 else ""
        all_day = False

    kind = ev.get("extendedProperties", {}).get("private", {}).get("agyKind", "event")
    day = int(date_str.split("-")[2]) if date_str else 1
    meta = {
        "kasa": "",
        "date": date_str,
        "start": start_t,
        "end": end_t,
        "allDay": all_day,
        "loc": ev.get("location", ""),
        "desc": ev.get("description", ""),
        "guests": "",
        "meet": ev.get("hangoutLink", ""),
        "repeat": "Yinelenmez",
        "notify": "Bir gün önce şu saatte: 5pm bildir",
        "done": False,
        "kind": kind,
    }
    return day, title, kind, json.dumps(meta, ensure_ascii=False)


def event_hash(title, loc, desc, date_str, start_t, end_t, all_day):
    raw = json.dumps([title, loc, desc, date_str, start_t, end_t, bool(all_day)], ensure_ascii=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def sync(dry_run=False):
    service = get_service()
    conn = sqlite3.connect(DB_PATH, timeout=10)
    ensure_map_table(conn)

    local_rows = conn.execute("SELECT id, day, title, kind, kasa FROM cal_events").fetchall()
    local_by_id = {r[0]: r for r in local_rows}
    map_rows = conn.execute("SELECT cal_event_id, gcal_event_id, last_hash FROM gcal_sync_map").fetchall()
    map_by_local = {r[0]: (r[1], r[2]) for r in map_rows}
    map_by_gcal = {r[1]: (r[0], r[2]) for r in map_rows}

    # Fetch Google Calendar events (past 30 days to +400 days)
    now_utc = datetime.now(timezone.utc).replace(tzinfo=None)
    time_min = (now_utc - timedelta(days=30)).isoformat() + "Z"
    time_max = (now_utc + timedelta(days=400)).isoformat() + "Z"
    gcal_events = []
    page_token = None
    while True:
        res = (
            service.events()
            .list(
                calendarId="primary",
                timeMin=time_min,
                timeMax=time_max,
                singleEvents=True,
                maxResults=250,
                pageToken=page_token,
            )
            .execute()
        )
        gcal_events.extend(res.get("items", []))
        page_token = res.get("nextPageToken")
        if not page_token:
            break

    gcal_by_id = {ev["id"]: ev for ev in gcal_events if ev.get("status") != "cancelled"}

    pushed, pulled, updated = 0, 0, 0

    # 1. Local -> Google
    for cid, (_id, day, title, kind, kasa_json) in local_by_id.items():
        meta = json.loads(kasa_json) if kasa_json else {}
        if not meta.get("date"):
            continue
        l_hash = event_hash(
            title,
            meta.get("loc", ""),
            meta.get("desc", ""),
            meta.get("date", ""),
            meta.get("start", ""),
            meta.get("end", ""),
            meta.get("allDay", False),
        )
        if cid not in map_by_local:
            body = local_to_gcal_body(title, kind, kasa_json)
            if not dry_run:
                created = service.events().insert(calendarId="primary", body=body).execute()
                conn.execute(
                    "INSERT INTO gcal_sync_map (cal_event_id, gcal_event_id, last_hash) VALUES (?, ?, ?)",
                    (cid, created["id"], l_hash),
                )
            pushed += 1
        else:
            gid, last_h = map_by_local[cid]
            if l_hash != last_h and gid in gcal_by_id:
                body = local_to_gcal_body(title, kind, kasa_json)
                if not dry_run:
                    service.events().update(calendarId="primary", eventId=gid, body=body).execute()
                    conn.execute("UPDATE gcal_sync_map SET last_hash=? WHERE cal_event_id=?", (l_hash, cid))
                updated += 1

    # 2. Google -> Local
    for gid, ev in gcal_by_id.items():
        day, title, kind, kasa_json = gcal_to_local_fields(ev)
        meta = json.loads(kasa_json)
        if not meta.get("date"):
            continue
        g_hash = event_hash(
            title,
            meta.get("loc", ""),
            meta.get("desc", ""),
            meta.get("date", ""),
            meta.get("start", ""),
            meta.get("end", ""),
            meta.get("allDay", False),
        )
        if gid not in map_by_gcal:
            if not dry_run:
                cur = conn.execute(
                    "INSERT INTO cal_events (day, title, kind, kasa) VALUES (?, ?, ?, ?)",
                    (day, title, kind, kasa_json),
                )
                conn.execute(
                    "INSERT INTO gcal_sync_map (cal_event_id, gcal_event_id, last_hash) VALUES (?, ?, ?)",
                    (cur.lastrowid, gid, g_hash),
                )
            pulled += 1
        else:
            cid, last_h = map_by_gcal[gid]
            if g_hash != last_h:
                if not dry_run:
                    conn.execute(
                        "UPDATE cal_events SET day=?, title=?, kind=?, kasa=? WHERE id=?",
                        (day, title, kind, kasa_json, cid),
                    )
                    conn.execute("UPDATE gcal_sync_map SET last_hash=? WHERE cal_event_id=?", (g_hash, cid))
                updated += 1

    if not dry_run:
        conn.commit()
    print(f"SYNC_DONE dry_run={dry_run} pushed={pushed} pulled={pulled} updated={updated}")


_COND_RE = re.compile(r"\n?\[IF:\s*(.+?)(?:\s*\|\s*ELSE:\s*(.+?))?\]\s*$")


def pack_task_notes(notes: str, cond_text: str, fb_mode: str, fb_text: str, status: str) -> str:
    base = _COND_RE.sub("", notes or "").strip()
    if cond_text:
        else_str = fb_text if (fb_mode == "spawn_task" and fb_text) else "Es geç"
        tag = f"[IF: {cond_text} | ELSE: {else_str}]"
        return f"{base}\n{tag}".strip() if base else tag
    return base


def unpack_task_notes(notes: str):
    m = _COND_RE.search(notes or "")
    if not m:
        return (notes or "").strip(), "", "skip", ""
    base = _COND_RE.sub("", notes or "").strip()
    cond = (m.group(1) or "").strip()
    else_raw = (m.group(2) or "").strip()
    if not else_raw or else_raw.lower() in ("es geç", "es gec", "skip"):
        return base, cond, "skip", ""
    return base, cond, "spawn_task", else_raw


def task_hash(title, notes, due_date, status, cond_text, fb_text):
    raw = json.dumps([title, notes, due_date, status, cond_text, fb_text], ensure_ascii=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def sync_tasks(dry_run=False, creds=None):
    svc = get_tasks_service(creds)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS gtasks_sync_map (
            entity_type TEXT NOT NULL,
            local_id INTEGER NOT NULL,
            google_id TEXT NOT NULL,
            google_list TEXT DEFAULT '',
            last_hash TEXT NOT NULL,
            PRIMARY KEY (entity_type, local_id)
        )
        """
    )
    conn.commit()

    # 1. Sync TaskLists
    local_lists = {r["id"]: dict(r) for r in conn.execute("SELECT * FROM task_lists").fetchall()}
    g_lists_resp = svc.tasklists().list(maxResults=100).execute()
    g_lists = {gl["id"]: gl for gl in g_lists_resp.get("items", [])}
    lmap_rows = conn.execute("SELECT local_id, google_id FROM gtasks_sync_map WHERE entity_type='list'").fetchall()
    lmap_l2g = {r["local_id"]: r["google_id"] for r in lmap_rows}
    lmap_g2l = {r["google_id"]: r["local_id"] for r in lmap_rows}

    pushed_l = pulled_l = pushed_t = pulled_t = updated_t = 0
    now_i = int(time.time())

    # Match unmapped local lists by title first, else create in Google
    for lid, ll in local_lists.items():
        if lid in lmap_l2g and lmap_l2g[lid] in g_lists:
            continue
        match_gid = next((gid for gid, gl in g_lists.items() if gl.get("title", "").lower() == ll["title"].lower() and gid not in lmap_g2l), None)
        if match_gid:
            if not dry_run:
                conn.execute(
                    "INSERT OR REPLACE INTO gtasks_sync_map(entity_type,local_id,google_id,google_list,last_hash) VALUES('list',?,?,?,'')",
                    (lid, match_gid, match_gid),
                )
            lmap_l2g[lid] = match_gid
            lmap_g2l[match_gid] = lid
        else:
            if not dry_run:
                created = svc.tasklists().insert(body={"title": ll["title"]}).execute()
                gid = created["id"]
                g_lists[gid] = created
                conn.execute(
                    "INSERT OR REPLACE INTO gtasks_sync_map(entity_type,local_id,google_id,google_list,last_hash) VALUES('list',?,?,?,'')",
                    (lid, gid, gid),
                )
                lmap_l2g[lid] = gid
                lmap_g2l[gid] = lid
            pushed_l += 1

    # Pull unmapped Google lists
    for gid, gl in g_lists.items():
        if gid in lmap_g2l:
            continue
        if not dry_run:
            pos = conn.execute("SELECT COALESCE(MAX(position),-1)+1 FROM task_lists").fetchone()[0]
            cur = conn.execute(
                "INSERT INTO task_lists(title,color,icon,kasa,sort_mode,position,visible,created_at) VALUES(?,'','☐','','manual',?,1,?)",
                (gl.get("title") or "Google Listesi", pos, now_i),
            )
            lid = cur.lastrowid
            conn.execute(
                "INSERT OR REPLACE INTO gtasks_sync_map(entity_type,local_id,google_id,google_list,last_hash) VALUES('list',?,?,?,'')",
                (lid, gid, gid),
            )
            lmap_l2g[lid] = gid
            lmap_g2l[gid] = lid
        pulled_l += 1

    # 2. Sync Tasks per mapped list
    tmap_rows = conn.execute("SELECT local_id, google_id, google_list, last_hash FROM gtasks_sync_map WHERE entity_type='task'").fetchall()
    tmap_l2g = {r["local_id"]: (r["google_id"], r["google_list"], r["last_hash"]) for r in tmap_rows}
    tmap_g2l = {r["google_id"]: (r["local_id"], r["google_list"], r["last_hash"]) for r in tmap_rows}

    for lid, gid in list(lmap_l2g.items()):
        g_items = svc.tasks().list(tasklist=gid, showCompleted=True, showHidden=True, maxResults=100).execute().get("items", [])
        g_by_id = {gt["id"]: gt for gt in g_items if not gt.get("deleted")}
        l_tasks = [dict(r) for r in conn.execute("SELECT * FROM tasks WHERE list_id=?", (lid,)).fetchall()]

        # Local -> Google
        for lt in l_tasks:
            g_notes = pack_task_notes(lt["notes"], lt["condition_text"], lt["fallback_mode"], lt["fallback_text"], lt["status"])
            g_status = "completed" if lt["status"] in ("done", "skipped") else "needsAction"
            lh = task_hash(lt["title"], g_notes, lt["due_date"], g_status, lt["condition_text"], lt["fallback_text"])
            body = {"title": lt["title"], "notes": g_notes, "status": g_status}
            if lt["due_date"]:
                body["due"] = f"{lt['due_date']}T00:00:00.000Z"
            if lt["id"] not in tmap_l2g:
                if not dry_run:
                    created = svc.tasks().insert(tasklist=gid, body=body).execute()
                    conn.execute(
                        "INSERT OR REPLACE INTO gtasks_sync_map(entity_type,local_id,google_id,google_list,last_hash) VALUES('task',?,?,?,?)",
                        (lt["id"], created["id"], gid, lh),
                    )
                pushed_t += 1
            else:
                gtid, _gl, last_h = tmap_l2g[lt["id"]]
                if lh != last_h and gtid in g_by_id:
                    if not dry_run:
                        svc.tasks().patch(tasklist=gid, task=gtid, body=body).execute()
                        conn.execute(
                            "UPDATE gtasks_sync_map SET last_hash=? WHERE entity_type='task' AND local_id=?",
                            (lh, lt["id"]),
                        )
                    updated_t += 1

        # Google -> Local
        for gtid, gt in g_by_id.items():
            title = (gt.get("title") or "").strip()
            if not title:
                continue
            raw_notes = gt.get("notes") or ""
            notes, cond_text, fb_mode, fb_text = unpack_task_notes(raw_notes)
            due_date = (gt.get("due") or "")[:10]
            g_status = gt.get("status") or "needsAction"
            l_status = "done" if g_status == "completed" else "open"
            gh = task_hash(title, raw_notes, due_date, g_status, cond_text, fb_text)
            if gtid not in tmap_g2l:
                if not dry_run:
                    pos = conn.execute("SELECT COALESCE(MAX(position),-1)+1 FROM tasks WHERE list_id=?", (lid,)).fetchone()[0]
                    cur = conn.execute(
                        """
                        INSERT INTO tasks(
                          list_id, title, notes, due_date, status, condition_type, condition_text,
                          condition_state, fallback_mode, fallback_text, position, origin, created_at, updated_at
                        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                        """,
                        (
                            lid, title, notes, due_date, l_status,
                            "manual" if cond_text else "", cond_text,
                            "pending" if cond_text else "", fb_mode, fb_text,
                            pos, "google", now_i, now_i,
                        ),
                    )
                    conn.execute(
                        "INSERT OR REPLACE INTO gtasks_sync_map(entity_type,local_id,google_id,google_list,last_hash) VALUES('task',?,?,?,?)",
                        (cur.lastrowid, gtid, gid, gh),
                    )
                pulled_t += 1
            else:
                local_id, _gl, last_h = tmap_g2l[gtid]
                if gh != last_h:
                    if not dry_run:
                        conn.execute(
                            """
                            UPDATE tasks SET title=?, notes=?, due_date=?, status=CASE WHEN status='skipped' AND ?='done' THEN 'skipped' ELSE ? END,
                            condition_text=?, fallback_mode=?, fallback_text=?, updated_at=? WHERE id=?
                            """,
                            (title, notes, due_date, l_status, l_status, cond_text, fb_mode, fb_text, now_i, local_id),
                        )
                        conn.execute(
                            "UPDATE gtasks_sync_map SET last_hash=? WHERE entity_type='task' AND local_id=?",
                            (gh, local_id),
                        )
                    updated_t += 1

    if not dry_run:
        conn.commit()
    print(f"TASKS_SYNC_DONE dry_run={dry_run} lists_pushed={pushed_l} lists_pulled={pulled_l} tasks_pushed={pushed_t} tasks_pulled={pulled_t} updated={updated_t}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--only-cal", action="store_true")
    parser.add_argument("--only-tasks", action="store_true")
    args = parser.parse_args()
    creds = get_creds()
    if not args.only_tasks:
        sync(dry_run=args.dry_run)
    if not args.only_cal:
        sync_tasks(dry_run=args.dry_run, creds=creds)
