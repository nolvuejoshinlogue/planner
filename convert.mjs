/**
 * 把各大學的原始資料轉成 data/universities/<代號>.json，供 build.mjs 打包。
 *   node tools/convert.mjs hku   class_timetable.xlsx  2026-12-20 "2026-27 Sem 2"
 *   node tools/convert.mjs cuhk  cuhk-course-data-master  2026-12-03 "2026-27 Term 2"
 *   node tools/convert.mjs hkust ust.json              由 tools/hkust.py 產生
 *   node tools/convert.mjs polyu polyu.json            由 tools/fetch-polyu.mjs 產生
 *   node tools/convert.mjs hkbu  courses.json
 *   node tools/convert.mjs lu    courselist.pdf        2026-08-28
 *   node tools/convert.mjs hkmu  Course_Timetable.pdf  2026-12-18
 * 日期是資料的日期。讀取 PDF 要先執行 npm install --no-save pdfjs-dist@4.10.38。
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import * as U from "../src/universities.mjs";
import { readXlsx } from "../src/xlsx.mjs";

const [key, file, date, term] = process.argv.slice(2);
const json = (path) => JSON.parse(readFileSync(path, "utf8"));

async function pdfPages() {
  const { getDocument } = await import(process.env.PDFJS ?? "pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({ data: new Uint8Array(readFileSync(file)), verbosity: 0 }).promise, pages = [];
  for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({ x: t.transform[4], y: t.transform[5], str: t.str })));
  return pages;
}
const converters = {
  hku: async () => U.convertHku(await readXlsx(readFileSync(file)), term, date),
  cuhk: () => U.convertCuhk(Object.fromEntries(readdirSync(join(file, "courses")).filter((f) => f.endsWith(".json")).map((f) => [f.slice(0, -5), json(join(file, "courses", f))])), term, date),
  hkust: () => U.convertHkust(json(file)),
  polyu: () => U.convertPolyu(json(file)),
  hkbu: () => U.convertHkbu(json(file)),
  lu: async () => U.convertLuPdf(await pdfPages(), date),
  hkmu: async () => U.convertHkmuPdf(await pdfPages(), date),
};
if (!converters[key] || !file) { console.error("用法見本檔開頭。"); process.exit(1); }
const data = await converters[key]();
if (!data.courses.length) throw new Error("沒有轉換到任何科目，請檢查學期名稱。");
mkdirSync(new URL("../data/universities/", import.meta.url), { recursive: true });
writeFileSync(new URL(`../data/universities/${key}.json`, import.meta.url), JSON.stringify(data));
console.log(`${key}：${data.termLabel}，${data.stats.courses} 科，${data.stats.sections} 個 section，${data.warnings.length} 個警告`);
for (const w of data.warnings.slice(0, 10)) console.log(`  ${w.where}：${w.message}`);
