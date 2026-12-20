import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { UNIVERSITIES, pdfRows, convertHkmuPdf, convertLuPdf, hkuTerms, convertHku, parseHkust, convertHkust, convertHkbu, convertPolyu, mergeCourses } from "../src/universities.mjs";
import { cleanPlan, clashesBetween } from "../src/logic.mjs";
import { recognise } from "../src/scan.mjs";

const load = (key) => JSON.parse(readFileSync(new URL(`../data/universities/${key}.json`, import.meta.url)));
const find = (d, code, name) => d.courses.find((c) => c.code === code)?.sections.find((s) => s.section === name);
const line = (y, cells) => cells.map(([x, str]) => ({ x, y, str }));

test("選單有九個選項：八大和其他院校", () => {
  assert.deepEqual(Object.values(UNIVERSITIES).filter((u) => !u.private).map((u) => u.name),
    ["香港大學", "香港中文大學", "香港科技大學", "香港城市大學", "香港理工大學", "香港浸會大學", "香港教育大學", "香港嶺南大學"]);
  assert.deepEqual(Object.keys(UNIVERSITIES).filter((k) => UNIVERSITIES[k].private), ["hkmu", "other"]);
});

for (const [key, courses, sections] of [["hku", 3000, 4000], ["cuhk", 3000, 8000], ["hkust", 1500, 3000], ["polyu", 2500, 5500], ["hkbu", 850, 1600], ["lu", 380, 1050], ["hkmu", 740, 2800]]) {
  test(`${key} 內建資料：編號不重複，時段有效，統計正確`, () => {
    const d = load(key), all = d.courses.flatMap((c) => c.sections);
    assert.ok(d.term && d.termLabel && /^\d{4}-\d\d-\d\d$/.test(d.pageDate));
    assert.ok(d.courses.length >= courses && all.length >= sections);
    assert.equal(d.stats.courses, d.courses.length);
    assert.equal(new Set(all.map((s) => s.crn)).size, all.length);
    assert.equal(new Set(d.courses.map((c) => c.code)).size, d.courses.length);
    for (const c of d.courses) {
      assert.match(c.code, /^[A-Z]{2,7}\d[A-Z0-9]{2,6}$/);
      for (const s of c.sections) {
        assert.equal(s.scheduled, s.meetings.some((m) => m.day !== null), `${c.code} ${s.section}`);
        for (const m of s.meetings) {
          if (m.day !== null) assert.ok(m.day >= 1 && m.day <= 7 && m.start < m.end && m.start >= 360 && m.end <= 1440, `${c.code} ${s.section}`);
          if (m.from) assert.ok(m.from <= m.to, `${c.code} ${s.section}`);
        }
      }
    }
    assert.doesNotMatch(JSON.stringify(d), /[\w.]+@[\w.]*\.hk/, "不應包含電郵");
  });
}

const HK = [[44, "Term"], [99, "Course Code"], [156, "Class Section"], [202, "Class Type"], [265, "Day"], [312, "Start Time"], [359, "End Time"], [403, "Venue"], [464, "Last updated on"]];
test("都大 PDF：同一 section 的多個時段合併，較早學期的班另外標明", () => {
  const d = convertHkmuPdf([[{ x: 44, y: 780, str: "2027 Spring Term" }, ...line(700, HK),
    ...line(690, [[44, "2027 Spring"], [99, "ACT 3011BEF"], [156, "L01"], [202, "FT Lecture"], [265, "Wed"], [312, "9:00"], [359, "10:50"], [403, "IOH"]]),
    ...line(680, [[44, "2027 Spring"], [99, "ACT 3011BEF"], [156, "L01"], [202, "FT Lecture"], [265, "Fri"], [312, "9:00"], [359, "9:50"], [403, "TBA"]]),
    ...line(670, [[44, "2026 Autumn"], [99, "ACT 3011BEF"], [156, "L01"], [202, "FT Lecture"], [265, "Mon"], [312, "14:00"], [359, "15:50"]]),
    ...line(660, [[44, "2027 Spring"], [99, "LAW A004BW"], [156, "T01"], [202, "PT Tutorial"], [403, "Online"]])]], "2026-12-18");
  assert.equal(d.termLabel, "2027 Spring Term");
  const l01 = find(d, "ACT3011BEF", "L01");
  assert.equal(l01.type, "Lecture");
  assert.deepEqual(l01.meetings.map((m) => [m.day, m.start, m.end, m.rooms]), [[3, 540, 650, ["IOH"]], [5, 540, 590, []]]);
  assert.equal(find(d, "ACT3011BEF", "L01 (2026 Autumn)").meetings[0].day, 1);
  assert.equal(find(d, "LAWA004BW", "T01").scheduled, false);
  assert.throws(() => convertHkmuPdf([[{ x: 1, y: 1, str: "別的檔案" }]]), /都大/);
});

const LN = [[24, "CRN"], [54, "Course Code"], [86, "Course Title"], [150, "Sect"], [165, "Lang"], [204, "Type"], [218, "Day"], [244, "Time"], [266, "Venue"], [287, "Instructor Name"], [415, "Instructor Email"]];
test("嶺大 PDF：同一 CRN 的第二行是另一時段，不保留電郵", () => {
  const row = (y, day, a, b, who) => line(y, [[24, "2"], [54, "ACT2201*"], [86, "Intermediate"], [100, "Accounting II"], [150, "1"], [165, "E"], [204, "LEC"], [218, day], [235, a], [248, "-"], [253, b], [266, "LKK102"], [287, who], [415, "a@ln.edu.hk"]]);
  const d = convertLuPdf([[{ x: 20, y: 780, str: "2nd Term, 2026-27" }, ...line(700, LN), ...row(690, "WED", "09:30", "12:29", "CHAN A"), ...row(680, "FRI", "13:30", "14:29", "CHAN A"), ...row(670, "WED", "09:30", "12:29", "LEE B")]], "2026-08-28");
  const s = find(d, "ACT2201", "1");
  assert.equal(s.title, "Intermediate Accounting II");
  assert.deepEqual(s.meetings.map((m) => [m.day, m.start, m.end, m.instructors]), [[3, 570, 750, ["CHAN A", "LEE B"]], [5, 810, 870, ["CHAN A"]]]);
  assert.doesNotMatch(JSON.stringify(d), /@/);
});

test("pdfRows 略過沒有標題行的頁面", () => assert.deepEqual(pdfRows([[{ x: 1, y: 1, str: "venue legend" }]], ["Term"]), []));

test("港大 xlsx：只取所選學期，假期斷開的日期接上，期中完結的仍算部分日期", () => {
  const head = { A: "TERM", B: "ACAD_CAREER", C: "COURSE CODE", D: "CLASS SECTION", E: "CLASS NUMBER", F: "START DATE", G: "END DATE", H: "MON", I: "TUE", J: "WED", K: "THU", L: "FRI", M: "SAT", N: "SUN", O: "VENUE", P: "START TIME", Q: "END TIME", R: "COURSE TITLE", T: "INSTRUCTOR" };
  const serial = (iso) => String(Date.parse(iso) / 864e5 + 25569);
  const row = (code, cls, from, to, extra = {}) => ({ A: "2026-27 Sem 2", B: "UG", C: code, D: "2A", E: cls, F: serial(from), G: serial(to), I: "TUE", O: "KKLG109", P: "0.5625", Q: "0.6458333333", R: "Something", T: "Chan,Tai Man;Lee,B", ...extra });
  const spring = (code, cls) => [row(code, cls, "2027-01-19", "2027-02-23"), row(code, cls, "2027-03-16", "2027-04-27")];
  const rows = [head, ...spring("ABCD1001", "1"), ...spring("ABCD1006", "6"), ...spring("ABCD1007", "7"), ...[19, 33, 47, 61, 75, 89, 103].map((n) => { const d = new Date(Date.UTC(2027, 0, n)).toISOString().slice(0, 10); return row("ABCD1008", "8", d, d); }), row("ABCD1002", "2", "2027-01-19", "2027-02-23"), row("ABCD1003", "3", "2027-01-19", "2027-04-27"), { ...row("ABCD1004", "4", "2026-09-01", "2026-11-30"), A: "2026-27 Sem 1" }, { ...row("ABCD1005", "5", "2027-01-19", "2027-04-27"), I: "   ", P: "   " }];
  assert.deepEqual(hkuTerms(rows), ["2026-27 Sem 1", "2026-27 Sem 2"]);
  const d = convertHku(rows, "2026-27 Sem 2", "2026-09-03");
  assert.deepEqual(d.courses.map((c) => c.code), ["ABCD1001", "ABCD1002", "ABCD1003", "ABCD1005", "ABCD1006", "ABCD1007", "ABCD1008"]);
  const a = find(d, "ABCD1001", "2A");
  assert.deepEqual([a.meetings[0].day, a.meetings[0].start, a.meetings[0].end], [2, 810, 930]);
  assert.deepEqual(a.meetings[0].instructors, ["Chan, Tai Man", "Lee, B"]);
  assert.ok(a.meetings[0].to >= "2027-03-14" && a.meetings[0].from === d.range.from && a.meetings[1].to === d.range.to);
  const fortnightly = find(d, "ABCD1008", "2A").meetings;
  assert.deepEqual(fortnightly.map((m) => (Date.parse(m.to) - Date.parse(m.from)) / 864e5), [6, 6, 6, 13, 6, 6, 6], "隔週課堂只可跨過全校停課的一週");
  assert.ok(find(d, "ABCD1002", "2A").meetings[0].to < "2027-03-01");
  assert.equal(find(d, "ABCD1005", "2A").scheduled, false);
});

test("科大頁面：多日、多時段和手機版重複內容", () => {
  const cell = (...c) => c.map((x) => `<td>${x}</td>`).join("");
  const html = `<a href="/wcq/cgi-bin/2630/subject/COMP"></a><div class="course"><div class="subject">COMP 2011 - Programming with C++ (4 units)</div><table class="sections"><tr><th>Section</th></tr>
    <tr class="newsect secteven mainRow">${cell("L1 (2265)", "TuTh 01:30PM - 02:50PM", "LTL", '<div><a href="x">LI, Xin</a></div>', "")}</tr><tr class="mobileInstructorRow">${cell("", "x", "y")}</tr>
    <tr class="secteven">${cell("01-FEB-2027 - 20-MAR-2027<br>Fr 09:00AM - 10:20AM", "Rm 2407", "TBA", "")}</tr>
    <tr class="newsect sectodd mainRow">${cell("LA1 (2270)", "TBA", "TBA", "TBA", "")}</tr></table></div>`;
  const d = parseHkust(html, "2026-12-20");
  assert.equal(d.termLabel, "2026-27 Spring");
  assert.deepEqual(find(d, "COMP2011", "L1").meetings.map((m) => [m.day, m.start, m.end, m.from]), [[2, 810, 890, null], [4, 810, 890, null], [5, 540, 620, "2027-02-01"]]);
  assert.deepEqual([find(d, "COMP2011", "L1").credits, find(d, "COMP2011", "LA1").credits, find(d, "COMP2011", "LA1").scheduled], [4, 0, false]);
  assert.throws(() => parseHkust("<html></html>", "x"), /科大/);
});

test("科大資料集：association 相同的講課和導修屬同一組", () => {
  const k = (section, number, role, type, assoc) => ({ section, number, role, type, assoc, schedules: [{ day: "Tue", from: "2026-09-01", to: "2026-11-30", start: "13:30", end: "14:50", venue: "LTL", instructors: ["TBA"] }] });
  const make = (classes) => convertHkust({ date: "2026-12-18", termName: "2026-27 Fall", courses: [{ subject: "MATH", number: "1013", title: "Calculus", credits: 3, career: "UGRD", attrs: [], classes }] });
  assert.deepEqual(make([k("L1", 1, "E", "LEC", 1), k("L2", 2, "E", "LEC", 2), k("T2A", 3, "N", "TUT", 2)]).courses[0].sections.map((s) => s.group), ["1", "2", "2"]);
  assert.deepEqual(make([k("L1", 1, "E", "LEC", 1), k("T1A", 3, "N", "TUT", 1)]).courses[0].sections.map((s) => s.group), [null, null]);
});

test("浸大：略去示範科目，主要和配合的 section 分開", () => {
  const s = (section, dayTime) => ({ section, meetings: [{ dayTime, venue: "" }], instructors: [{ name: "Dr. A" }] });
  const d = convertHkbu({ termLabel: "Semester 2 2026-27", level: "Undergraduate", collectedOn: "2026-11-13", courses: [{ code: "XXXX9999", title: "x", units: "0", sections: [s("00001", "Mon 09:30-10:20")] }, { code: "COMP2015", title: "Data", units: "3", sections: [s("00001", "Fri 15:30-18:20"), s("10001", "Mon 14:30-16:20")] }] });
  assert.deepEqual(d.courses.map((c) => c.code), ["COMP2015"]);
  assert.deepEqual(d.courses[0].sections.map((x) => [x.type, x.credits]), [["Main section", 3], ["Sub-section 1xxxx", 0]]);
});

test("理大：教學星期跳過新年假期，隔週課堂不會和另一週的相撞，共用的 component 只列一次", () => {
  const part = (id, code, group, day, from, to, step = 1) => ({ componentId: id, componentCode: code, quotaGroupCode: group, dayOfWeek: day, deliveryTimeFrom: "08:30", deliveryTimeTo: "10:20", acadWeekFm: from, acadWeekTo: to, deliveryFrequency: step, roomCodeList: ["P304"], teachingStaffList: [{ staffName: "Not Applicable" }] });
  const d = convertPolyu({ termLabel: "S2", pageDate: "2026-12-20", weekOne: "2027-01-11", breakAfter: 4, range: { from: "2027-01-11", to: "2027-04-17" },
    subjects: [{ id: 1, subjCode: "AF210", subjCredit: 3, subjLevel: 2, subjectTitles: { "UI_LANGUAGE||EN": "T" }, cat: [] }, { id: 2, subjCode: "CSE30312", subjCredit: 3, subjLevel: 3, subjectTitles: {}, cat: [] }],
    components: { 1: [part(1, "LEC001", "201", 1, 5, 6), part(1, "LEC001", "2011", 1, 5, 6), part(2, "TUT001", "201", 2, 1, 3, 2), part(3, "TUT002", "201", 2, 2, 4, 2)] } });
  const lec = find(d, "AF210", "201-LEC001"), [a, b] = [find(d, "AF210", "201-TUT001"), find(d, "AF210", "201-TUT002")];
  assert.equal(d.courses[0].sections.length, 3);
  assert.deepEqual([lec.meetings[0].from, lec.meetings[0].to, lec.group, lec.credits, a.credits], ["2027-02-15", "2027-02-28", "201", 3, 0]);
  assert.match(lec.note, /201、2011 共用/);
  assert.equal(clashesBetween({ id: "a", meetings: a.meetings }, { id: "b", meetings: b.meetings }).length, 0);
  assert.equal(d.courses[1].sections[0].extra, true);
});

test("自選時段跟隨科目，科目不在時間表時變回普通活動", () => {
  let n = 0;
  const snap = { crn: "X-SS4595", section: "", title: "Individual Study", type: "Thesis", extra: true, meetings: [] };
  const slot = (crn) => ({ name: "SS4595", day: 3, start: 840, end: 960, hue: 0, code: "SS4595", crn });
  const p = cleanPlan({ name: "x", selected: [{ code: "SS4595", crn: "X-SS4595", snap }], activities: [slot("X-SS4595"), slot("gone")] }, () => `id${++n}`);
  assert.equal(p.activities[0].crn, "X-SS4595");
  assert.equal("crn" in p.activities[1], false);
});

test("掃描認得其他大學的編號格式", () => {
  const sec = (section, crn, type = "LEC") => ({ section, crn, type, meetings: [] });
  const courses = [
    { code: "AF210", subject: "AF", number: "210", sections: [sec("201-LEC001", "a"), sec("202-LEC001", "b"), sec("201-TUT009", "c")] },
    { code: "LAWA004BW", subject: "LAW", number: "A004BW", sections: [sec("T01", "d")] },
    { code: "CSE30312", subject: "CSE", number: "30312", sections: [sec("201-LEC001", "e")] },
  ];
  const run = (t) => { const r = recognise(t, new Map(courses.map((c) => [c.code, c])), new Map()); return [r.sections.map((x) => x.section.crn), r.unresolved.map((c) => c.code)]; };
  assert.deepEqual(run("LAW A004BW T01"), [["d"], []]);
  assert.deepEqual(run("CSE30312 LEC001"), [["e"], []]);
  assert.deepEqual(run("AF210 LEC001"), [[], ["AF210"]]);
  assert.deepEqual(run("AF210 202-LEC001"), [["b"], []]);
});

test("逐科匯入的資料加到同一學期的整份資料", () => {
  const base = load("hkmu");
  const one = { ...base, courses: [{ ...base.courses[0], title: "新名稱" }] };
  const merged = mergeCourses(base, one);
  assert.equal(merged.courses.length, base.courses.length);
  assert.equal(merged.courses.find((c) => c.code === base.courses[0].code).title, "新名稱");
});

test("在整份資料加入個別科目，不改變學期範圍和資料日期", () => {
  const base = load("hku");
  const own = { ...base.courses[0], code: "ZZZZ9999", sections: [{ ...base.courses[0].sections[0], crn: "z", meetings: [{ day: 1, start: 540, end: 600, rooms: [], from: "2026-12-01", to: "2027-06-30", instructors: [] }] }] };
  const merged = mergeCourses(base, { ...base, range: undefined, pageDate: "2026-12-20", courses: [own] });
  assert.equal(merged.courses.length, base.courses.length + 1);
  assert.deepEqual(merged.range, base.range);
  assert.equal(merged.pageDate, base.pageDate);
  const clash = mergeCourses(base, { ...base, courses: [{ ...own, sections: [{ ...own.sections[0], crn: base.courses[5].sections[0].crn }] }] });
  const ids = clash.courses.flatMap((c) => c.sections.map((s) => s.crn));
  assert.equal(new Set(ids).size, ids.length);
});
