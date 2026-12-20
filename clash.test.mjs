// 撞堂規則：同一星期、時間重疊、日期範圍（from/to）也重疊。
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { datesOverlap, meetingsClash, clashesBetween, findClashes } from "../src/logic.mjs";

const TERM = { from: "2027-01-11", to: "2027-04-17" };
const at = (day, start, end, dates = TERM) => ({ day, start, end, ...dates });
const item = (id, ...meetings) => ({ id, meetings });
const h = (hour, min = 0) => hour * 60 + min;

describe("星期和時間", () => {
  const base = at(5, h(12), h(14, 50));
  test("時間完全相同", () => assert.equal(meetingsClash(base, { ...base }), true));
  test("部分重疊，兩個方向都算", () => {
    const b = at(5, h(14), h(15, 50));
    assert.equal(meetingsClash(base, b), true);
    assert.equal(meetingsClash(b, base), true);
  });
  test("一節完全包含另一節", () => assert.equal(meetingsClash(base, at(5, h(13), h(13, 50))), true));
  test("只重疊一分鐘也算", () => assert.equal(meetingsClash(base, at(5, h(14, 49), h(16))), true));
  test("一節完結時另一節開始，不算撞堂", () => {
    const b = at(5, h(14, 50), h(16));
    assert.equal(meetingsClash(base, b), false);
    assert.equal(meetingsClash(b, base), false);
  });
  test("時間相同但星期不同", () => assert.equal(meetingsClash(base, { ...base, day: 4 }), false));
});

describe("日期範圍", () => {
  const on = (from, to) => at(4, h(15), h(16, 50), { from, to });
  test("同一時間但日期完全分開，不算撞堂", () =>
    assert.equal(meetingsClash(on("2027-01-17", "2027-01-23"), on("2027-01-24", "2027-01-30")), false));
  test("只上部分星期的堂和整個學期的堂", () =>
    assert.equal(meetingsClash(on("2027-01-17", "2027-01-23"), on(TERM.from, TERM.to)), true));
  test("to 當日也計算在內，同一日完結和開始算重疊", () =>
    assert.equal(datesOverlap({ from: "2027-01-11", to: "2027-01-23" }, { from: "2027-01-23", to: "2027-02-01" }), true));
  test("日期重疊但時間不重疊", () =>
    assert.equal(meetingsClash(on(TERM.from, TERM.to), at(4, h(9), h(10, 50))), false));
  test("沒有日期的自定義活動視為整個學期", () => {
    const activity = at(4, h(16), h(18), { from: null, to: null });
    assert.equal(meetingsClash(activity, on("2027-04-11", "2027-04-17")), true);
    assert.equal(meetingsClash(activity, { ...activity }), true);
  });
  test("只有一邊日期", () => {
    assert.equal(datesOverlap({ from: "2027-03-01", to: null }, { from: "2027-01-11", to: "2027-02-27" }), false);
    assert.equal(datesOverlap({ from: null, to: "2027-03-01" }, { from: "2027-01-11", to: "2027-02-27" }), true);
  });
});

describe("未定時間", () => {
  const tba = { day: null, start: null, end: null, ...TERM };
  test("TBA 不會和任何堂相撞", () => {
    assert.equal(meetingsClash(tba, at(1, h(9), h(10))), false);
    assert.equal(meetingsClash(tba, { ...tba }), false);
  });
  test("沒有 meetings 的 section", () => assert.deepEqual(clashesBetween(item("a"), item("b", at(1, h(9), h(10)))), []));
});

describe("一組 section 和活動", () => {
  test("報告重疊的時間和日期", () => {
    const lab = item("lab", at(4, h(15), h(16, 50), { from: "2027-01-17", to: "2027-01-23" }));
    const lecture = item("lecture", at(4, h(16), h(17, 50)));
    assert.deepEqual(findClashes([lab, lecture]), [
      { a: "lab", b: "lecture", day: 4, start: h(16), end: h(16, 50), ranges: [{ from: "2027-01-17", to: "2027-01-23" }] },
    ]);
  });
  test("同一時段分成多行日期，只報一次，相連日期合併", () => {
    const lab = item("lab",
      at(4, h(15), h(16, 50), { from: "2027-01-17", to: "2027-01-23" }),
      at(4, h(15), h(16, 50), { from: "2027-01-24", to: "2027-01-30" }),
      at(4, h(15), h(16, 50), { from: "2027-03-07", to: "2027-03-13" }));
    const found = findClashes([lab, item("lecture", at(4, h(15), h(16, 50)))]);
    assert.equal(found.length, 1);
    assert.deepEqual(found[0].ranges, [{ from: "2027-01-17", to: "2027-01-30" }, { from: "2027-03-07", to: "2027-03-13" }]);
  });
  test("隔週輪流上課的兩個 lab 不相撞", () => {
    const odd = item("odd", at(4, h(15), h(17), { from: "2027-01-17", to: "2027-01-23" }), at(4, h(15), h(17), { from: "2027-01-31", to: "2027-02-06" }));
    const even = item("even", at(4, h(15), h(17), { from: "2027-01-24", to: "2027-01-30" }), at(4, h(15), h(17), { from: "2027-02-07", to: "2027-02-13" }));
    assert.deepEqual(findClashes([odd, even]), []);
  });
  test("每星期上兩日，兩日都撞就報兩項", () => {
    const a = item("a", at(1, h(9), h(10)), at(3, h(9), h(10)));
    const b = item("b", at(1, h(9), h(10)), at(3, h(9), h(10)));
    assert.deepEqual(findClashes([a, b]).map((c) => c.day), [1, 3]);
  });
  test("三個同時間的 item 有三對相撞", () => {
    const same = at(2, h(9), h(11, 50));
    assert.deepEqual(findClashes([item("a", same), item("b", same), item("c", same)]).map((c) => c.a + c.b), ["ab", "ac", "bc"]);
  });
  test("同一 section 自己的時段重疊，不算撞堂", () => {
    const s = item("GE1308", at(5, h(9), h(11, 50)), at(5, h(9), h(11, 50), { from: "2027-01-31", to: "2027-02-06" }));
    assert.deepEqual(findClashes([s]), []);
  });
});

describe("真實資料", () => {
  const { courses } = JSON.parse(readFileSync(new URL("../data/courses-202702.json", import.meta.url), "utf8"));
  const get = (code, section) => {
    const s = courses.find((c) => c.code === code).sections.find((x) => x.section === section);
    return { id: code + section, meetings: s.meetings };
  };
  test("SS1012 的 C01 和 CA1 同時間，相撞", () => assert.equal(findClashes([get("SS1012", "C01"), get("SS1012", "CA1")]).length, 1));
  test("BMS2901 的 L01 分六行日期，和全學期活動只報一項，日期分六段", () => {
    const activity = item("活動", at(4, h(15, 30), h(17), { from: null, to: null }));
    const found = findClashes([get("BMS2901", "L01"), activity]);
    assert.equal(found.length, 1);
    assert.equal(found[0].ranges.length, 6);
  });
});
