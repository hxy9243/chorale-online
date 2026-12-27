"""Index a local, authorized CSV without reading or retaining score files."""
import argparse
import csv
import hashlib
import os
import sqlite3
import tempfile
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("csv", type=Path)
parser.add_argument("--source", required=True, choices=["openmusic", "pdmx"])
parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[2] / ".state/archive.sqlite")
args = parser.parse_args()

def field(row, *names):
    for name in names:
        value = (row.get(name) or "").strip()
        if value and value.lower() not in {"nan", "none", "null", "n/a", "na"}:
            return value[:350]
    return ""

skipped_conflicts = 0

def records(reader):
    global skipped_conflicts
    for number, row in enumerate(reader):
        flag = field(row, "license_conflict").lower()
        if flag == "true":
            skipped_conflicts += 1
            continue
        title = field(row, "title", "movement_title", "song_name", "name")
        composer = field(row, "composer", "composer_name", "artist", "artist_name")
        key = field(row, "keys", "key")
        instruments = field(row, "instruments", "instrumentation", "instrument")
        year = field(row, "year")
        conflict = "false" if flag == "false" else "unknown"
        tag = hashlib.sha256(f"{args.source}/{number}".encode()).hexdigest()[:16]
        yield (tag, title or "Untitled score", composer, instruments, year, key, conflict, field(row, "era"))

args.output.parent.mkdir(parents=True, exist_ok=True)
with tempfile.NamedTemporaryFile(dir=args.output.parent, delete=False) as scratch:
    temp = Path(scratch.name)
try:
    with args.csv.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        if not set(reader.fieldnames or ()) & {"title", "movement_title", "song_name", "name"}:
            parser.error("CSV does not contain a title column")
        with sqlite3.connect(temp) as db:
            db.executescript("""
                CREATE TABLE score (
                    id TEXT UNIQUE, title TEXT, composer TEXT, instruments TEXT,
                    year TEXT, musical_key TEXT, license_conflict TEXT, era TEXT
                );
                CREATE VIRTUAL TABLE search USING fts5(
                    title, composer, instruments, year, content='score', content_rowid='rowid',
                    tokenize='unicode61 remove_diacritics 2', prefix='2 3'
                );
                CREATE TABLE details (source TEXT, count INTEGER);
            """)
            db.executemany("INSERT INTO score VALUES (?,?,?,?,?,?,?,?)", records(reader))
            db.execute("INSERT INTO search(search) VALUES ('rebuild')")
            count = db.execute("SELECT count(*) FROM score").fetchone()[0]
            if count == 0:
                parser.error("CSV has no records")
            db.execute("INSERT INTO details VALUES (?,?)", (args.source, count))
    os.replace(temp, args.output)
    print(f"Indexed {count:,} metadata records from {args.source} (skipped {skipped_conflicts:,} license conflicts).")
finally:
    temp.unlink(missing_ok=True)
