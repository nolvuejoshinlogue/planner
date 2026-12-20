import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as U from "../src/universities.mjs";
import * as L from "../src/logic.mjs";

const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));

describe("中大", () => {
  const weekly = (...d) => d;
  const slot = (day, start, end, dates, room = "Room 1", who = "Dr. A") => ({ startTimes: [start], endTimes: [end], days: [day], locations: [room], instructors: [who], meetingDates: dates });
  const THU = weekly("14/1", "21/1", "28/1", "4/2", "18/2", "25/2", "4/3", "18/3", "25/3", "1/4", "8/4", "15/4", "22/4");
  const MON = weekly("11/1", "18/1", "25/1", "1/2", "15/2", "22/2", "1/3", "15/3", "22/3", "12/4", "19/4");
  const files = {
    CSCI: [
      { code: "1020", title: "C++", career: "Undergraduate", units: "1.00", terms: { "T": {}, "2026-27 Term 2": { "--LEC (5658)": slot(4, "13:30", "14:15", THU), "-L01-LAB (8737)": slot(4, "15:30", "17:15", ["14/1"]) } } },
      { code: "2100", title: "DS", career: "Undergraduate", units: "3.00", terms: { "2026-27 Term 2": { "A-LEC (1001)": slot(1, "9:30", "10:15", MON), "B-LEC (1002)": slot(4, "9:30", "10:15", THU), "AT01-TUT (1003)": slot(4, "11:30", "12:15", THU), "-T02-TUT (1004)": slot("TBA", "TBA", "TBA", []) } } },
      { code: "9999", title: "Other term", career: "Undergraduate", units: "3.00", terms: { "2026-27 Term 1": {} } },
    ],
    UGEB: [{ code: "1000", title: "Sunday", career: "Undergraduate", units: "2.00", terms: { "2026-27 Term 2": { "--LEC (7)": { startTimes: ["9:00", "9:00"], endTimes: ["10:00", "10:00"], days: [6, 0], locations: ["X", "TBA"], instructors: ["P", "P"], meetingDates: ["12/12", "20/12"] } } } }],
  };
  const d = U.convertCuhk(files, "2026-27 Term 2", "2026-12-03");
  const get = (code, name) => d.courses.find((c) => c.code === code).sections.find((s) => s.section === name);

  test("只取該學期的科目，編號用 Class Nbr", () => {
    assert.deepEqual(d.courses.map((c) => c.code), ["CSCI1020", "CSCI2100", "UGEB1000"]);
    assert.equal(get("CSCI1020", "LEC").crn, "5658");
    assert.deepEqual(d.warnings, []);
  });
  test("星期一堂遇上農曆年和復活節假期，仍算整個學期", () => {
    assert.deepEqual(d.range, { from: "2027-01-11", to: "2027-04-25" });
    for (const s of [get("CSCI2100", "A-LEC"), get("CSCI2100", "B-LEC")]) assert.equal(L.sectionBlocks(s, d.range)[0].partial, false);
  });
  test("只上一次的 lab 標示為部分星期", () => {
    const [b] = L.sectionBlocks(get("CSCI1020", "L01-LAB"), d.range);
    assert.deepEqual([b.partial, b.ranges], [true, [{ from: "2027-01-11", to: "2027-01-17" }]]);
  });
  test("年份按學年推算，0 是星期日，日期按星期分配", () => {
    const m = get("UGEB1000", "LEC").meetings;
    assert.deepEqual(m.map((x) => [x.day, x.from, x.to, x.rooms]), [[6, "2026-12-07", "2026-12-13", ["X"]], [7, "2026-12-14", "2026-12-20", []]]);
  });
  test("cohort 變成組別；沒有 cohort 的導修可以配任何組", () => {
    const c = d.courses.find((x) => x.code === "CSCI2100");
    const warn = (...names) => L.courseWarnings(c, names.map((n) => get("CSCI2100", n)));
    assert.deepEqual(warn("A-LEC", "AT01-TUT"), []);
    assert.deepEqual(warn("B-LEC", "T02-TUT"), []);
    assert.match(warn("B-LEC", "AT01-TUT")[0], /^組別不同/);
    assert.equal(get("CSCI2100", "T02-TUT").scheduled, false);
  });
  test("學分只計一次", () => assert.deepEqual(["LEC", "L01-LAB"].map((n) => get("CSCI1020", n).credits), [1, 0]));
});

describe("都大", () => {
  const cell = (...l) => `<td align="left" class="X"><span class="PSEDITBOX_DISPONLY">${l.join("<br>")}<br></span></td>`;
  const page = (code, term = "2026 Autumn Term") => `<html><body><div>Class Schedule</div><table border="0"><tbody><tr><td>
<span class="PABOLDBLUETEXT">${code} 競爭優勢策略 &nbsp;&nbsp;(${term})</span><br><span class="PABOLDBLUETEXT">Length in Terms: 1 Term</span>
<table><tbody><tr><td><table><tbody><tr valign="center"><th>&nbsp;</th><th>Class Section</th></tr>
<!-- class_section: T01 --><!-- class_nbr: 1299 --><!-- auto_enroll_sect_1: L01 -->
<tr valign="center"><td>1</td><td><span>T01</span></td><td>FT Tutorial</td>${cell("Thur 15:00 - 16:50", "Thur 15:00 - 16:50")}${cell("MUT / A1004", "MUT / A1004")}${cell("10/SEP/2026 - 24/SEP/2026", "22/OCT/2026")}${cell("&nbsp;")}</tr>
<tr valign="center"><td>&nbsp;</td><td><span>&nbsp;</span></td><td>FT Lecture</td>${cell("Sun 13:00 - 15:50")}${cell("IOH / F0201")}${cell("13/SEP/2026 - 04/OCT/2026")}${cell("&nbsp;")}</tr>
<!-- class_section: T02 --><!-- class_nbr: 1300 -->
<tr valign="center"><td>2</td><td><span>T02</span></td><td>FT Tutorial</td>${cell("TBA")}${cell("TBA")}${cell("&nbsp;")}${cell("&nbsp;")}</tr>
</tbody></table></td></tr></tbody></table></td></tr></tbody></table></body></html>`;
  const d = U.parseHkmu(page("MGT 8020BCF"), "2026-12-20");
  test("科目、編號、自動配對的 Lecture 屬同一 section", () => {
    assert.equal(d.courses[0].code, "MGT8020BCF");
    assert.equal(d.term, "2026 Autumn Term");
    const [t1, t2] = d.courses[0].sections;
    assert.deepEqual([t1.crn, t1.section, t2.crn, t2.scheduled], ["1299", "T01", "1300", false]);
    assert.deepEqual(t1.meetings.map((m) => [m.day, m.start, m.end, m.from, m.to, m.rooms[0]]), [
      [4, 900, 1010, "2026-09-10", "2026-09-24", "MUT / A1004"], [4, 900, 1010, "2026-10-22", "2026-10-22", "MUT / A1004"], [7, 780, 950, "2026-09-13", "2026-10-04", "IOH / F0201"]]);
    assert.deepEqual(d.warnings, []);
  });
  test("逐科加入同一學期；另一學期則取代", () => {
    const two = U.mergeCourses(d, U.parseHkmu(page("COMP 1080SEF"), "2026-12-21"));
    assert.deepEqual([two.courses.map((c) => c.code), two.stats.sections], [["COMP1080SEF", "MGT8020BCF"], 4]);
    assert.equal(U.mergeCourses(two, U.parseHkmu(page("COMP 1080SEF"), "x")).courses.length, 2);
    assert.equal(U.mergeCourses(two, U.parseHkmu(page("COMP 1080SEF", "2027 Spring Term"), "x")).courses.length, 1);
  });
  test("不是都大頁面時有清楚的錯誤", () => assert.throws(() => U.parseHkmu("<html></html>", "x"), /找不到科目標題/));
});

describe("CSV", () => {
  test("範本可以讀取", () => {
    const d = U.parseCsv(U.CSV_TEMPLATE, "Sem 2", "2026-12-20");
    assert.deepEqual([d.warnings, d.stats.sections, d.courses[0].sections[1].crn], [[], 2, "1235"]);
    assert.deepEqual(d.courses[0].sections[0].meetings[0], { day: 1, start: 540, end: 650, rooms: ["Room 101"], from: "2027-01-11", to: "2027-04-17", instructors: ["CHAN Tai Man"] });
  });
  test("英文欄名、引號、十二小時制、多行同一 section、沒有編號", () => {
    const d = U.parseCsv('Code,Section,Title,Day,Start,End,Room\nabc 1,A,"Hello, ""World""",Tue,1:30 pm,3:20 PM,"R1, Block A"\nABC1,A,,4,09:00,10:00,\nABC1,B,,,,,\n', "T", "x");
    const [a, b] = d.courses[0].sections;
    assert.equal(d.courses[0].title, 'Hello, "World"');
    assert.deepEqual(a.meetings.map((m) => [m.day, m.start, m.end, m.rooms]), [[2, 810, 920, ["R1, Block A"]], [4, 540, 600, []]]);
    assert.deepEqual([a.noCrn, b.scheduled, d.warnings], [true, false, []]);
  });
  test("無效內容會警告，缺欄位會拒絕", () => {
    assert.equal(U.parseCsv("code,section,day,start,end\nA1,X,Mon,25:00,26:00\n,,Mon,,\n", "T", "x").warnings.length, 2);
    assert.throws(() => U.parseCsv("foo,bar\n1,2", "T", "x"), /缺少欄位/);
  });
});

describe("論文科目", () => {
  const data = json("../data/courses-202702.json"), extras = json("../data/extra-cityu.json");
  const merged = U.withExtras(data, extras, { level: L.BACHELOR, note: "n" });
  test("SS4595 可以搜尋，原有資料不變", () => {
    assert.equal(L.searchCourses(merged.courses, "SS4595", { level: L.BACHELOR })[0].course.title, "Independent Study in Applied Sociology");
    assert.equal(merged.courses.length, data.courses.length + extras.length);
    assert.equal(new Set(merged.courses.map((c) => c.code)).size, merged.courses.length);
  });
  test("篩選論文時，Class Schedule 內的論文科目也包括在內", () => {
    const codes = L.searchCourses(merged.courses, "", { level: L.BACHELOR, only: U.isThesis }).map((r) => r.course.code);
    for (const c of ["SS4595", "CB4001", "SEE4999"]) assert.ok(codes.includes(c), c);
    assert.ok(!codes.includes("SS1012"));
  });
  test("正式資料有該科時以正式資料為準，並提示已選的人", () => {
    const real = { ...data, courses: [...data.courses, { code: "SS4595", title: "x", sections: [{ ...data.courses[0].sections[0], crn: "99999" }] }] };
    const next = U.withExtras(real, extras);
    assert.equal(next.courses.filter((c) => c.code === "SS4595").length, 1);
    const snap = merged.courses.find((c) => c.code === "SS4595").sections[0];
    const plan = { selected: [{ code: "SS4595", crn: snap.crn, snap }] };
    assert.deepEqual(L.diffPlan(plan, L.indexByCrn(merged)), []);
    assert.deepEqual(L.diffPlan(plan, L.indexByCrn(data)), []);
    assert.equal(L.diffPlan(plan, L.indexByCrn(next))[0].removed, true);
  });
});
