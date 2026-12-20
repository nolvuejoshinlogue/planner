import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { deflateSync, inflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { recognise } from "../src/scan.mjs";
import { buildPdf } from "../src/pdf.mjs";
import { indexByCrn } from "../src/logic.mjs";

const data = JSON.parse(readFileSync(new URL("../data/courses-202702.json", import.meta.url), "utf8"));
const byCode = new Map(data.courses.map((c) => [c.code, c])), byCrn = indexByCrn(data);
const read = (t) => { const r = recognise(t, byCode, byCrn); return [r.sections.map((s) => `${s.course.code} ${s.section.section}`), r.unresolved.map((c) => c.code)]; };

describe("掃描識別", () => {
  test("學校時間表的寫法", () => assert.deepEqual(read("SS 1012-C01\n10523 Class\n12:00 pm-2:50 pm\nMMW 3420  BMS 2901-L01"), [["BMS2901 L01", "SS1012 C01"], []]));
  test("只有 CRN", () => assert.deepEqual(read("Registered: 10523, 11579"), [["BMS2002 C01", "SS1012 C01"], []]));
  test("OCR 把 0 認成 O、1 認成 I", () => assert.deepEqual(read("SS1O12 CO1 / BMS29O1 - LOI"), [["BMS2901 L01", "SS1012 C01"], []]));
  test("認到科目但認不到 section", () => assert.deepEqual(read("SS1012 Youth in a Changing Society"), [[], ["SS1012"]]));
  test("編號有英文字尾", () => assert.deepEqual(read("LW2602B TA1"), [["LW2602B TA1"], []]));
  test("課室、年份、電話、不存在的科目都不會誤認", () => assert.deepEqual(read("ROOM 3420 SEM 2026 tel 34421052 XX9999 C01 12:00 1230"), [[], []]));
  test("四位數的 Class Nbr 要同時認到該科", () => {
    const c = { code: "CSCI1020", number: "1020", sections: [{ crn: "5658", section: "LEC" }, { crn: "8737", section: "L01-LAB" }, { crn: "1020", section: "L02-LAB" }] };
    const codes = new Map([[c.code, c]]), crns = new Map(c.sections.map((section) => [section.crn, { course: c, section }]));
    const go = (t) => recognise(t, codes, crns).sections.map((s) => s.section.section);
    assert.deepEqual(go("year 5658"), []);
    assert.deepEqual(go("CSCI 1020 (5658)"), ["LEC"]);
    assert.deepEqual(go("CSCI1020 - L01"), ["L01-LAB"]);
  });
});

describe("PDF", () => {
  const rgb = new Uint8Array(4 * 3 * 3).fill(200);
  const page = (text) => ({ width: 4, height: 3, data: new Uint8Array(deflateSync(rgb)), texts: [{ x: 10, y: 20, size: 8, text }] });
  const pdf = buildPdf([page("SS1012 C01 (10523)"), page("two")], "時間表 1");
  const raw = Buffer.from(pdf).toString("latin1");
  test("每個時間表一頁", () => { assert.match(raw, /\/Count 2 /); assert.equal(raw.match(/\/Type \/Page /g).length, 2); });
  test("xref 指向正確的位置", () => {
    const start = +/startxref\n(\d+)/.exec(raw)[1];
    assert.equal(raw.slice(start, start + 4), "xref");
    [...raw.slice(start).matchAll(/(\d{10}) 00000 n/g)].forEach((m, i) => assert.ok(raw.slice(+m[1]).startsWith(`${i + 1} 0 obj`)));
  });
  test("圖片可以還原，括號有轉義", () => {
    const m = /\/FlateDecode \/Length (\d+) >>\nstream\n/.exec(raw);
    assert.deepEqual(new Uint8Array(inflateSync(pdf.slice(m.index + m[0].length, m.index + m[0].length + +m[1]))), rgb);
    assert.ok(raw.includes("(SS1012 C01 \\(10523\\)) Tj"));
  });
});
