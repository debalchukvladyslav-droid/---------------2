"""One read-only snapshot for pg_dump and incremental text COPY sidecars."""
import hashlib
import json
import os
import pathlib
import subprocess
import sys

# Each value is a fixed, unique ordering. Never use identifiers from a manifest.
TABLES = {
    "data_recovery.data_conflicts": "id",
    "data_recovery.restore_points": "id",
    "data_recovery.change_history": "id",
    "data_recovery.operation_receipts": "user_id,operation_id",
    "public.shs_desk_archives": "trade_date,slot",
    "public.ai_learning_examples": "id",
    "public.ai_learning_runs": "id",
    "public.trade_embeddings": "id",
    "public.user_settings": "user_id,key",
    "public.journal_backups": "id",
}
# Reconstructible provider cache only. Journal, Auth and Storage are preserved.
SKIP = ["polygon_bars", "polygon_range_fetches", "market_time_price_cache",
        "market_best_exit_cache", "market_intraday_cache_status"]
ROOT = pathlib.Path(".recovery")
PREV = pathlib.Path(".previous/.recovery")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def rows_from(root, table, info):
    result = {}
    with (root / (table + ".copy")).open("rb") as f:
        for digest, checksum in info["rows"]:
            row = f.readline()
            if not row.endswith(b"\n") or checksum != sha(row):
                raise ValueError("Damaged row in " + table)
            result[digest] = row
        if f.read(1) or len(result) != len(info["rows"]):
            raise ValueError("Unexpected row count in " + table)
    return result


def verify(root):
    manifest = json.loads((root / "tables.json").read_text())
    if manifest["version"] != 1 or set(manifest["tables"]) != set(TABLES):
        raise ValueError("Incomplete backup")
    for table, info in manifest["tables"].items():
        rows_from(root, table, info)
    print("Verified", sum(len(t["rows"]) for t in manifest["tables"].values()), "incremental rows")


def emit_copy(root):
    # Intended for psql between the dump's data and post-data sections.
    verify_manifest = json.loads((root / "tables.json").read_text())
    import re
    for table in TABLES:
        info = verify_manifest["tables"][table]
        columns = info["columns"]
        if not re.fullmatch(r'"[a-zA-Z0-9_]+"(?:,"[a-zA-Z0-9_]+")*', columns):
            raise ValueError("Invalid column list")
        rows_from(root, table, info)
        out = sys.stdout.buffer
        out.write(f"COPY {table} ({columns}) FROM stdin;\n".encode())
        with (root / (table + ".copy")).open("rb") as f:
            for line in f:
                out.write(line)
        out.write(b"\\.\n")


def capture(cur, table, key, previous, remaining):
    import io
    # PostgreSQL text COPY escapes embedded newlines. One line is always one row.
    # A CTID is used only inside this snapshot, never as persistent identity.
    cur.execute("select attname from pg_attribute where attrelid=%s::regclass and attnum>0 "
                "and not attisdropped and attgenerated='' order by attnum", (table,))
    cols = [r[0] for r in cur.fetchall()]
    if not cols or not all(c.replace("_", "").isalnum() for c in cols):
        raise ValueError("Unsupported columns on " + table)
    columns = ",".join('"' + c + '"' for c in cols)
    old = previous.get(table)
    saved = rows_from(PREV, table, old) if old and old["columns"] == columns else {}
    cur.execute(f"select ctid::text,encode(sha256(convert_to(t::text,'UTF8')),'hex'),"
                f"octet_length(t::text) from {table} t order by {key}")
    state = cur.fetchall()
    changed = [(tid, digest, size) for tid, digest, size in state if digest not in saved]
    logical = sum(s for _, _, s in changed)
    if logical > remaining:
        raise ValueError("Database transfer budget exceeded on " + table)
    for i in range(0, len(changed), 4000):
        batch = changed[i:i+4000]
        condition = cur.mogrify("ctid=any(%s::tid[])", ([t[0] for t in batch],)).decode()
        out = io.BytesIO()
        cur.copy_expert(f"COPY (select {columns} from {table} where {condition} order by {key}) TO STDOUT", out)
        out.seek(0)
        for _, digest, _ in batch:
            line = out.readline()
            if not line.endswith(b"\n"):
                raise ValueError("Short COPY on " + table)
            saved[digest] = line
        if out.read(1):
            raise ValueError("Long COPY on " + table)
    rows = []
    with (ROOT / (table + ".copy")).open("wb") as f:
        for _, digest, _ in state:
            line = saved[digest]
            f.write(line)
            rows.append([digest, sha(line)])
    print(table, len(rows), "rows,", len(changed), "downloaded", flush=True)
    return {"columns": columns, "rows": rows}, logical


def backup():
    import psycopg2
    old = PREV / "tables.json"
    previous = json.loads(old.read_text())["tables"] if old.exists() else {}
    remaining = 65000000 if previous else 600000000
    manifest = {"version": 1, "tables": {}}
    ROOT.mkdir(exist_ok=True)
    with psycopg2.connect(sslmode="require", connect_timeout=25) as db:
        db.set_session(isolation_level="REPEATABLE READ", readonly=True)
        with db.cursor() as cur:
            cur.execute("set local role postgres")
            cur.execute("set local timezone='UTC'")
            cur.execute("set local datestyle='ISO, MDY'")
            cur.execute("set local intervalstyle='postgres'")
            cur.execute("set local extra_float_digits=3")
            cur.execute("set local bytea_output='hex'")
            cur.execute("set local statement_timeout='150s'")
            cur.execute("select pg_export_snapshot()")
            snap = cur.fetchone()[0]
            excluded = list(TABLES) + ["public." + t for t in SKIP]
            cur.execute("select schemaname,tablename from pg_tables where schemaname in "
                        "('auth','storage','public','data_recovery') order by 1,2")
            from psycopg2 import sql
            for schema, name in cur.fetchall():
                if schema + "." + name in excluded:
                    continue
                cur.execute(sql.SQL("select coalesce(sum(octet_length(t::text)),0) from {} t")
                            .format(sql.Identifier(schema, name)))
                remaining -= cur.fetchone()[0]
            if remaining < 0:
                raise ValueError("Database base dump over budget")
            # Supabase CLI login credentials are short-lived. Authenticate the
            # second session before streaming large COPY payloads.
            # Keep the exporting transaction alive through the dump.
            subprocess.run(["docker", "run", "--rm", "--user", f"{os.getuid()}:{os.getgid()}",
                            "-e", "PGHOST", "-e", "PGPORT", "-e", "PGUSER", "-e", "PGPASSWORD",
                            "-e", "PGDATABASE", "-e", "PGSSLMODE=require",
                            "-v", str(ROOT.resolve()) + ":/backup", "postgres:17",
                            "pg_dump", "--role=postgres", "--snapshot=" + snap,
                            "--format=custom", "--compress=6", "--file=/backup/database.dump",
                            "--schema=public", "--schema=auth", "--schema=storage", "--schema=data_recovery",
                            *["--exclude-table-data=" + t for t in excluded]], check=True)
            for table, key in TABLES.items():
                entry, logical = capture(cur, table, key, previous, remaining)
                remaining -= logical
                manifest["tables"][table] = entry
    (ROOT / "tables.json").write_text(json.dumps(manifest, separators=(",", ":")))
    verify(ROOT)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--verify":
        verify(pathlib.Path(sys.argv[2]))
    elif len(sys.argv) == 3 and sys.argv[1] == "--emit-copy":
        emit_copy(pathlib.Path(sys.argv[2]))
    elif len(sys.argv) == 2 and sys.argv[1] == "--backup":
        try:
            backup()
        except Exception as exc:
            # Do not print authentication parameters, SQL context or COPY payload.
            print(type(exc).__name__, getattr(exc, "pgcode", None),
                  str(exc) if isinstance(exc, ValueError) else "Snapshot failed", file=sys.stderr)
            sys.exit(1)
    else:
        sys.exit("Expected --backup or --verify DIRECTORY")
