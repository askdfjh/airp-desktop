import sqlite3, json
conn = sqlite3.connect(r'C:\Users\OOTD\AppData\Roaming\com.airp.app\airp.db')
cur = conn.cursor()
cur.execute("SELECT name FROM sqlite_master WHERE type='table'")
tables = [r[0] for r in cur.fetchall()]
print("tables:", tables)
for t in tables:
    cur.execute(f"SELECT COUNT(*) FROM '{t}'")
    n = cur.fetchone()[0]
    print(f"\n=== {t} ({n} rows) ===")
    cur.execute(f"PRAGMA table_info('{t}')")
    cols = [r[1] for r in cur.fetchall()]
    print("cols:", cols)
    if n and n <= 30:
        cur.execute(f"SELECT * FROM '{t}' LIMIT 30")
        for row in cur.fetchall():
            print(row)
conn.close()
