
import sqlite3
import os

db_path = os.path.expandvars(r"%APPDATA%\com.mobilespareparts.pos\pos.db")
if not os.path.exists(db_path):
    print("Database not found at", db_path)
else:
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute("SELECT MAX(version) FROM _sqlx_migrations")
    print("Version:", cur.fetchone()[0])
    cur.execute("PRAGMA foreign_keys")
    print("Foreign Keys:", cur.fetchone()[0])
    cur.execute("PRAGMA quick_check")
    print("Integrity:", cur.fetchone()[0])

