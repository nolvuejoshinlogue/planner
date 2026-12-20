"""由 UST Archive 的 Hugging Face 資料集整理出科大一個學期的課表，給 tools/convert.mjs 使用。

    pip install duckdb
    python tools/hkust.py classes.parquet courses.parquet 2610 "2026-27 Fall" ust.json

兩個 parquet 檔來自 https://huggingface.co/datasets/ust-archive/schedule 。
2610 是學期代號：10 Fall、20 Winter、30 Spring、40 Summer。
"""
import collections, json, sys
import duckdb

classes_file, courses_file, term, term_name, out_file = sys.argv[1:]


def latest(path, key):
    # 資料集是多次快照，每個 class 只取最新一次，並略去已取消的
    rows = duckdb.execute(
        f"select * from (select *, row_number() over (partition by {key} order by timestamp desc) rn from read_parquet(?) where term_code = ?) where rn = 1 and status = 'ACTIVE'",
        [path, term],
    )
    names = [d[0] for d in rows.description]
    return [dict(zip(names, r)) for r in rows.fetchall()]


text = lambda v: None if v is None else str(v)
by_course = collections.defaultdict(list)
classes = latest(classes_file, "course_id, number")
for c in classes:
    by_course[c["course_id"]].append({
        "section": c["section"], "number": c["number"], "role": c["role"], "type": c["type"], "assoc": c["association"],
        "schedules": [{
            "day": s["weekday"], "from": text(s["date_from"]), "to": text(s["date_to"]),
            "start": s["time_from"] and str(s["time_from"])[:5], "end": s["time_to"] and str(s["time_to"])[:5],
            "venue": s["venue_name"] or s["venue"], "instructors": s["instructors"],
        } for s in c["schedules"] or []],
    })
courses = [{
    "subject": c["prefix"], "number": c["number"], "title": c["title"], "credits": c["credits"], "career": c["career"],
    "attrs": [[a["label"], a["description"]] for a in c["attributes"] or []], "classes": by_course[c["id"]],
} for c in latest(courses_file, "id") if c["id"] in by_course]
with open(out_file, "w") as f:
    json.dump({"date": str(max(c["timestamp"] for c in classes))[:10], "termName": term_name, "courses": courses}, f)
print(len(courses), "courses")
