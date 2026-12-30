"""AgyTasks CLI — Direct SQLite WAL interface for AI agents & terminal users.

AgyDesk watches tasks/task_lists updated_at every 2s and emits SSE `tasks_changed`,
so writes from this CLI appear live in AgyDesk without restarting or bypassing auth.
"""

import argparse
import json
import os
import re
import sqlite3
import sys
import time

DB_PATH = os.environ.get("AGYDESK_DB_PATH") or os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "agydesk.db"
)


def connect():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    ensure_schema(conn)
    return conn


def ensure_schema(conn):
    conn.executescript(
        """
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
        """
    )
    if conn.execute("SELECT COUNT(*) FROM task_lists").fetchone()[0] == 0:
        conn.execute(
            "INSERT INTO task_lists(title,color,icon,kasa,sort_mode,position,visible,created_at) VALUES('Görevlerim','','☐','','manual',0,1,?)",
            (int(time.time()),),
        )
        conn.commit()


def get_or_create_list(conn, name: str, icon: str = "☐") -> int:
    clean = (name or "Görevlerim").strip()
    row = conn.execute(
        "SELECT id FROM task_lists WHERE LOWER(title)=LOWER(?) LIMIT 1", (clean,)
    ).fetchone()
    if row:
        return int(row["id"])
    pos = conn.execute("SELECT COALESCE(MAX(position), -1) + 1 FROM task_lists").fetchone()[0]
    now_i = int(time.time())
    cur = conn.execute(
        "INSERT INTO task_lists(title,color,icon,kasa,sort_mode,position,visible,created_at) VALUES(?,'',?,'','manual',?,1,?)",
        (clean, icon, pos, now_i),
    )
    conn.commit()
    return int(cur.lastrowid)


def cmd_add(args):
    conn = connect()
    list_id = get_or_create_list(conn, args.list, args.icon or "☐")
    now_i = int(time.time())
    pos = conn.execute(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM tasks WHERE list_id=?", (list_id,)
    ).fetchone()[0]

    cond_text = (args.cond or "").strip()
    cond_type = "after_task" if args.depends else ("manual" if cond_text else "")
    cond_state = "pending" if cond_type else ""
    fb_raw = (args.fallback or "").strip()
    if not fb_raw or fb_raw.lower() in ("skip", "es geç", "es gec", "atla"):
        fb_mode, fb_text = "skip", ""
    else:
        fb_mode, fb_text = "spawn_task", fb_raw

    cur = conn.execute(
        """
        INSERT INTO tasks(
          list_id, parent_id, title, notes, due_date, due_time, deadline,
          starred, status, condition_type, condition_text, condition_state,
          depends_on_id, fallback_mode, fallback_text, position, origin,
          source_ref, created_at, updated_at, completed_at
        ) VALUES(?,?,?,?,?,?,?,?, 'open', ?,?,?,?,?,?,?,?,?, ?,?, NULL)
        """,
        (
            list_id,
            args.parent,
            args.title.strip(),
            args.notes or "",
            args.due or "",
            args.time or "",
            args.deadline or "",
            1 if args.star else 0,
            cond_type,
            cond_text,
            cond_state,
            args.depends,
            fb_mode,
            fb_text,
            pos,
            args.origin or "ai",
            args.source or "",
            now_i,
            now_i,
        ),
    )
    conn.commit()
    tid = cur.lastrowid
    out = {
        "id": tid,
        "list": args.list,
        "list_id": list_id,
        "title": args.title.strip(),
        "condition": cond_text,
        "fallback_mode": fb_mode,
        "fallback_text": fb_text,
    }
    print(json.dumps(out, ensure_ascii=False))


def cmd_list(args):
    conn = connect()
    q = """
        SELECT t.*, l.title AS list_title
        FROM tasks t JOIN task_lists l ON l.id = t.list_id
        WHERE 1=1
    """
    params = []
    if args.project:
        q += " AND LOWER(l.title)=LOWER(?)"
        params.append(args.project.strip())
    if not args.all:
        q += " AND t.status='open'"
    if args.conditional:
        q += " AND (t.condition_text != '' OR t.depends_on_id IS NOT NULL)"
    if args.starred:
        q += " AND t.starred=1"
    q += " ORDER BY l.position ASC, t.position ASC, t.id ASC"
    rows = [dict(r) for r in conn.execute(q, params).fetchall()]
    if args.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
        return
    if not rows:
        print("(Görev yok)")
        return
    for r in rows:
        sym = "✓" if r["status"] == "done" else ("⊘" if r["status"] == "skipped" else "○")
        star = " ★" if r["starred"] else ""
        due = f" [{r['due_date']}{' ' + r['due_time'] if r['due_time'] else ''}]" if r["due_date"] else ""
        cond = f" | ⚡ EĞER: {r['condition_text']} ({r['condition_state']})" if r["condition_text"] else ""
        fb = f" | ↳ YOKSA: {r['fallback_text']}" if r["fallback_text"] else ""
        print(f"#{r['id']} {sym} [{r['list_title']}] {r['title']}{star}{due}{cond}{fb}")


def cmd_done(args):
    conn = connect()
    now_i = int(time.time())
    conn.execute(
        "UPDATE tasks SET status='done', completed_at=?, updated_at=? WHERE id=?",
        (now_i, now_i, args.id),
    )
    conn.execute(
        "UPDATE tasks SET condition_state='met', updated_at=? WHERE depends_on_id=? AND condition_state='pending'",
        (now_i, args.id),
    )
    conn.commit()
    print(json.dumps({"id": args.id, "status": "done"}))


def cmd_eval(args):
    conn = connect()
    now_i = int(time.time())
    row = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
    if not row:
        print(json.dumps({"error": "not_found", "id": args.id}), file=sys.stderr)
        sys.exit(1)
    spawned_id = None
    if args.met:
        conn.execute(
            "UPDATE tasks SET condition_state='met', status='open', completed_at=NULL, updated_at=? WHERE id=?",
            (now_i, args.id),
        )
        res = "met"
    elif args.fail:
        conn.execute(
            "UPDATE tasks SET condition_state='failed', status='skipped', completed_at=?, updated_at=? WHERE id=?",
            (now_i, now_i, args.id),
        )
        conn.execute(
            "UPDATE tasks SET condition_state='met', updated_at=? WHERE depends_on_id=? AND condition_state='pending'",
            (now_i, args.id),
        )
        res = "failed"
        if row["fallback_mode"] == "spawn_task" and (row["fallback_text"] or "").strip():
            pos = conn.execute(
                "SELECT COALESCE(MAX(position), -1) + 1 FROM tasks WHERE list_id=?",
                (row["list_id"],),
            ).fetchone()[0]
            cur = conn.execute(
                """
                INSERT INTO tasks(
                  list_id, title, notes, status, position, origin, source_ref, created_at, updated_at
                ) VALUES(?,?,?, 'open', ?, 'fallback', ?, ?, ?)
                """,
                (
                    row["list_id"],
                    row["fallback_text"].strip(),
                    f"B Planı (Es geçilen görev: {row['title']})",
                    pos,
                    f"fallback:{args.id}",
                    now_i,
                    now_i,
                ),
            )
            spawned_id = cur.lastrowid
    else:
        conn.execute(
            "UPDATE tasks SET condition_state='pending', status='open', completed_at=NULL, updated_at=? WHERE id=?",
            (now_i, args.id),
        )
        res = "reset"
    conn.commit()
    print(json.dumps({"id": args.id, "result": res, "spawned_task_id": spawned_id}))


def cmd_delete(args):
    conn = connect()
    conn.execute("DELETE FROM tasks WHERE parent_id=?", (args.id,))
    conn.execute("DELETE FROM tasks WHERE id=?", (args.id,))
    conn.commit()
    print(json.dumps({"deleted": args.id}))


def cmd_chain(args):
    conn = connect()
    list_id = get_or_create_list(conn, args.list, args.icon or "☐")
    now_i = int(time.time())
    prev_id = args.after
    created = []
    for raw in args.steps:
        txt = raw.strip()
        cond = ""
        fb_mode, fb_text = "skip", ""
        cm = re.search(r"\?\[([^\]]+)\]", txt)
        if cm:
            cond = cm.group(1).strip()
            txt = txt.replace(cm.group(0), "")
        fm = re.search(r"yoksa\[([^\]]+)\]", txt, re.I)
        if fm:
            fraw = fm.group(1).strip()
            txt = txt.replace(fm.group(0), "")
            if fraw and fraw.lower() not in ("skip", "es geç", "es gec", "atla"):
                fb_mode, fb_text = "spawn_task", fraw
        title = re.sub(r"\s+", " ", txt).strip()
        if not title:
            continue
        pos = conn.execute(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM tasks WHERE list_id=?", (list_id,)
        ).fetchone()[0]
        cond_type = "manual" if cond else ("after_task" if prev_id else "")
        cond_state = "pending" if cond_type else ""
        cur = conn.execute(
            """
            INSERT INTO tasks(
              list_id, title, status, condition_type, condition_text, condition_state,
              depends_on_id, fallback_mode, fallback_text, position, origin, created_at, updated_at
            ) VALUES(?,?, 'open', ?,?,?,?,?,?,?, ?, ?, ?)
            """,
            (
                list_id,
                title,
                cond_type,
                cond,
                cond_state,
                prev_id,
                fb_mode,
                fb_text,
                pos,
                args.origin or "ai",
                now_i,
                now_i,
            ),
        )
        prev_id = cur.lastrowid
        created.append({"id": prev_id, "title": title, "condition": cond})
    conn.commit()
    print(json.dumps({"list": args.list, "chain": created}, ensure_ascii=False))


def main():
    p = argparse.ArgumentParser(prog="agydesk-task")
    sub = p.add_subparsers(dest="cmd", required=True)

    pa = sub.add_parser("add", help="Yeni görev (veya koşullu görev) ekle")
    pa.add_argument("list", help="Liste adı (yoksa otomatik oluşturulur, ör. TermalHDR)")
    pa.add_argument("title", help="Görev başlığı")
    pa.add_argument("--notes", default="", help="Detay / not")
    pa.add_argument("--due", default="", help="Tarih YYYY-MM-DD (boş = takvimsiz)")
    pa.add_argument("--time", default="", help="Saat HH:MM")
    pa.add_argument("--deadline", default="", help="Son teslim YYYY-MM-DD")
    pa.add_argument("--star", action="store_true", help="Yıldızla")
    pa.add_argument("--if", dest="cond", default="", help="Koşul metni (EĞER)")
    pa.add_argument("--else", dest="fallback", default="skip", help="Koşul sağlanmazsa: 'skip' veya B Planı görevi")
    pa.add_argument("--parent", type=int, default=None, help="Üst görev ID (alt görev için)")
    pa.add_argument("--depends", type=int, default=None, help="Önkoşul görev ID")
    pa.add_argument("--source", default="", help="Kaynak dosya/sohbet notu")
    pa.add_argument("--origin", default="ai", help="Kaynak etiketi (ai/user)")
    pa.add_argument("--icon", default="☐", help="Yeni liste oluşturulursa ikonu")
    pa.set_defaults(func=cmd_add)

    pl = sub.add_parser("list", help="Görevleri listele")
    pl.add_argument("--project", default="", help="Liste adına göre filtrele")
    pl.add_argument("--all", action="store_true", help="Tamamlanan ve es geçilenleri de göster")
    pl.add_argument("--conditional", action="store_true", help="Sadece koşullu görevler")
    pl.add_argument("--starred", action="store_true", help="Sadece yıldızlılar")
    pl.add_argument("--json", action="store_true", help="JSON çıktı")
    pl.set_defaults(func=cmd_list)

    pd = sub.add_parser("done", help="Görevi tamamlandı işaretle")
    pd.add_argument("id", type=int)
    pd.set_defaults(func=cmd_done)

    pe = sub.add_parser("eval", help="Koşullu görevin koşulunu değerlendir")
    pe.add_argument("id", type=int)
    g = pe.add_mutually_exclusive_group(required=True)
    g.add_argument("--met", action="store_true", help="Koşul sağlandı (aktif et)")
    g.add_argument("--fail", action="store_true", help="Koşul sağlanmadı (es geç / B Planı aç)")
    g.add_argument("--reset", action="store_true", help="Koşulu tekrar beklemeye al")
    pe.set_defaults(func=cmd_eval)

    px = sub.add_parser("delete", help="Görevi sil")
    px.add_argument("id", type=int)
    px.set_defaults(func=cmd_delete)

    pc = sub.add_parser("chain", help="Ardışık görev zinciri oluştur (Adım 1 → Adım 2 → Adım 3)")
    pc.add_argument("list", help="Liste adı")
    pc.add_argument("steps", nargs="+", help="Sıralı adımlar (koşul için ?[...] kullanılabilir)")
    pc.add_argument("--after", type=int, default=None, help="Mevcut bir görevin devamına bağla")
    pc.add_argument("--origin", default="ai")
    pc.add_argument("--icon", default="☐")
    pc.set_defaults(func=cmd_chain)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
