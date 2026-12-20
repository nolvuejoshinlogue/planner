import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseSchedule } from "../src/parse-schedule.mjs";
import * as L from "../src/logic.mjs";
import { toHtml } from "../tools/fake-page.mjs";

const data = JSON.parse(readFileSync(new URL("../data/courses-202702.json", import.meta.url), "utf8"));
const course = (code) => data.courses.find((c) => c.code === code);
const section = (code, name) => course(code).sections.find((s) => s.section === name);
const term = L.termRange(data);
let n = 0;
const newId = () => `id${n++}`;

describe("排版", () => {
  test("整份資料任何一科，同日時間重疊的格都不會佔同一 lane", () => {
    for (const c of data.courses) for (let day = 1; day <= 7; day++) {
      const blocks = c.sections.flatMap((s) => L.sectionBlocks(s, term).filter((b) => b.day === day).map((b) => ({ ...b, key: s.section })));
      const placed = L.layoutDay(blocks);
      assert.equal(placed.length, blocks.length);
      placed.forEach((a, i) => {
        assert.ok(a.lane < a.lanes);
        placed.slice(i + 1).forEach((b) => {
          if (a.start < b.end && b.start < a.end) {
            assert.notEqual(a.lane, b.lane, `${c.code} ${a.key} ${b.key}`);
            assert.equal(a.lanes, b.lanes);
          }
        });
      });
    }
  });
  test("SS1012 三個同時間 section 各佔三分之一", () => {
    const placed = L.layoutDay(course("SS1012").sections.flatMap((s) => L.sectionBlocks(s, term).map((b) => ({ ...b, key: s.section }))));
    assert.deepEqual(placed.map((p) => [p.key, p.lane, p.lanes]), [["C01", 0, 3], ["CA1", 1, 3], ["CM1", 2, 3]]);
  });
  test("前後相接的格不用並排", () => {
    assert.deepEqual(L.layoutDay([{ key: "a", start: 540, end: 590 }, { key: "b", start: 590, end: 650 }]).map((p) => p.lanes), [1, 1]);
  });
});

describe("只上部分星期", () => {
  test("學期範圍", () => assert.deepEqual(term, { from: "2027-01-11", to: "2027-04-17" }));
  test("BMS2901 L01 六行日期合併成一格並標示日期", () => {
    const blocks = L.sectionBlocks(section("BMS2901", "L01"), term);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].partial, true);
    assert.equal(L.formatRanges(blocks[0].ranges).split("、").length, 6);
  });
  test("SS1012 C01 全學期上課，不標示", () => assert.equal(L.sectionBlocks(section("SS1012", "C01"), term)[0].partial, false));
  test("GE1308 C01 有額外課室，但整體仍是全學期", () => {
    const [b, ...rest] = L.sectionBlocks(section("GE1308", "C01"), term);
    assert.equal(rest.length, 0);
    assert.equal(b.partial, false);
    assert.equal(b.rooms.length, 3);
  });
  test("日期格式", () => {
    assert.equal(L.formatRange({ from: "2027-01-24", to: "2027-01-30" }), "1月24–30日");
    assert.equal(L.formatRange({ from: "2027-01-31", to: "2027-02-13" }), "1月31日–2月13日");
  });
});

describe("選課", () => {
  test("同一 type 換走舊的，不同 type 一起保留", () => {
    let r = L.pickSection([], "BMS2002", section("BMS2002", "C01"));
    r = L.pickSection(r.selected, "BMS2002", section("BMS2002", "T01"));
    assert.deepEqual([r.selected.length, r.replaced], [2, null]);
    r = L.pickSection(r.selected, "BMS2002", section("BMS2002", "CA1"));
    assert.equal(r.replaced.snap.section, "C01");
    assert.deepEqual(r.selected.map((s) => s.snap.section), ["T01", "CA1"]);
  });
  const warn = (code, ...names) => L.courseWarnings(course(code), names.map((x) => section(code, x)));
  test("配對齊全沒有警告", () => assert.deepEqual(warn("BMS2002", "C01", "T01"), []));
  test("漏選 Tutorial", () => assert.deepEqual(warn("BMS2002", "C01"), ["未選 Tutorial"]));
  test("組別不同", () => assert.deepEqual(warn("BMS2002", "C01", "TA1"), ["組別不同：C01 屬主組，TA1 屬組別 A"]));
  test("所屬組別沒有該 type 時說明哪些組別有", () =>
    assert.match(warn("LW2602B", "TA1")[0], /^未選 Lecture（組別 A 沒有，只有組別 B、組別 C 提供）$/));
  test("未選任何 section 沒有警告", () => assert.deepEqual(warn("BMS2002"), []));
});

describe("搜尋", () => {
  const bachelor = { level: L.BACHELOR };
  const codes = (q, f = bachelor) => L.searchCourses(data.courses, q, f).map((r) => r.course.code);
  test("編號不分大小寫和空格", () => {
    assert.equal(codes("SS1012")[0], "SS1012");
    assert.equal(codes(" ss 1012 ")[0], "SS1012");
  });
  test("名稱", () => assert.ok(codes("changing society").includes("SS1012")));
  test("導師，並回傳匹配的名字", () => {
    const hit = L.searchCourses(data.courses, "zheng jiang", bachelor).find((r) => r.course.code === "SS1012");
    assert.equal(hit.instructor, "Zheng JIANG");
  });
  test("程度篩選", () => {
    assert.equal(codes("").length, 683);
    assert.equal(codes("", {}).length, 1229);
  });
  test("GE 範疇", () => {
    const r = L.searchCourses(data.courses, "", { ...bachelor, ge: "Chinese Civilization" });
    assert.ok(r.length > 0 && r.every((x) => x.course.sections.some((s) => s.ge === "Chinese Civilization")));
  });
});

describe("更新資料", () => {
  const planOf = (...picks) => ({ selected: picks.map(([code, name]) => ({ code, crn: section(code, name).crn, snap: section(code, name) })) });
  test("模擬頁面經解析後和原有 JSON 完全相同", () => assert.deepEqual(parseSchedule(toHtml(data)), data));
  test("資料沒有改變，就沒有變動", () => assert.deepEqual(L.diffPlan(planOf(["SS1012", "C01"]), L.indexByCrn(data)), []));
  test("列出改時間、改課室、取消", () => {
    const next = structuredClone(data);
    const ss = next.courses.find((c) => c.code === "SS1012");
    const c01 = ss.sections.find((s) => s.section === "C01");
    c01.meetings[0].day = 4;
    c01.meetings[0].rooms = ["LI 1100"];
    ss.sections = ss.sections.filter((s) => s.section !== "CA1");
    const diff = L.diffPlan(planOf(["SS1012", "C01"], ["SS1012", "CA1"]), L.indexByCrn(next));
    assert.deepEqual(diff[0].fields.map((f) => f.label), ["時間", "課室"]);
    assert.match(diff[0].fields[0].before, /^星期五 12:00–14:50/);
    assert.match(diff[0].fields[0].after, /^星期四 12:00–14:50/);
    assert.equal(diff[1].removed, true);
  });
  test("CRN 改派給另一科，當作原有 section 已取消", () => {
    const next = structuredClone(data);
    const crn = section("SS1012", "C01").crn;
    next.courses.find((c) => c.code === "SS1012").sections.shift();
    next.courses.find((c) => c.code === "CS1302").sections[0].crn = crn;
    assert.equal(L.diffPlan(planOf(["SS1012", "C01"]), L.indexByCrn(next))[0].removed, true);
  });
});

describe("備份還原", () => {
  const plan = {
    id: "x", name: "A", uni: "cityu", term: "202702", termLabel: "Semester B 2026/27", colors: { SS1012: 1 },
    selected: [{ code: "SS1012", crn: "10523", snap: section("SS1012", "C01") }],
    activities: [{ id: "y", name: "兼職", day: 6, start: 600, end: 900, hue: 2 }],
  };
  const file = (plans) => JSON.stringify({ kind: L.EXPORT_KIND, version: 1, plans });
  test("備份再還原，內容不變，id 重新產生", () => {
    const [p] = L.readExport(file([plan]), newId);
    assert.notEqual(p.id, "x");
    assert.deepEqual({ ...p, id: "x", activities: [{ ...p.activities[0], id: "y" }] }, plan);
  });
  test("略去無效項目", () => {
    const [p] = L.readExport(file([{ ...plan, activities: [{ day: 9, start: 1, end: 2 }, { day: 1, start: 600, end: 500 }], selected: [{ code: "A" }] }]), newId);
    assert.deepEqual([p.selected, p.activities], [[], []]);
  });
  test("檔案不對時有清楚的錯誤", () => {
    assert.throws(() => L.readExport("<html>", newId), /不是有效的 JSON/);
    assert.throws(() => L.readExport("{}", newId), /不是由本網站產生/);
  });
});

test("舊版本的預設名稱「方案 1」改為「時間表 1」，自訂名稱不變", () => {
  const name = (n) => L.cleanPlan({ name: n, selected: [], activities: [] }, () => "x").name;
  assert.equal(name("方案 1"), "時間表 1");
  assert.equal(name("方案 2 副本"), "時間表 2 副本");
  assert.equal(name("方案 A"), "方案 A");
});
