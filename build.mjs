/**
 * 把 src/ 和課程資料打包成單一 index.html，可以直接雙擊開啟，也可以放上 GitHub Pages。
 *   node build.mjs [城大課程資料.json]      預設使用 data/ 內最新的 courses-*.json
 * 其他大學的資料在 data/universities/，檔名是大學代號。
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";

const root = new URL("./", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const latest = readdirSync(new URL("data/", root)).filter((f) => /^courses-.*\.json$/.test(f)).sort().at(-1);
const dataText = process.argv[2] ? readFileSync(process.argv[2], "utf8") : read(`data/${latest}`);
const data = JSON.parse(dataText);
// 壓縮後內嵌，切換到該大學時才解開
const pack = (value) => gzipSync(JSON.stringify(value), { level: 9 }).toString("base64");
const packed = { cityu: pack(data) };
for (const file of readdirSync(new URL("data/universities/", root)).filter((f) => f.endsWith(".json")).sort()) packed[file.slice(0, -5)] = pack(JSON.parse(read(`data/universities/${file}`)));

/** 把一個沒有相對 import 的 module 包成獨立範圍，避免變數名稱相撞。原始檔不會改動。 */
function wrap(path) {
  const source = read(path);
  if (/^export const \w+ = [^;{[(]*, \w+ =/m.test(source)) throw new Error(`${path}：每句 export const 只可宣告一個名稱`);
  const names = [...source.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]);
  return `const { ${names.join(", ")} } = await (async () => {\n${source.replace(/^export /gm, "")}\nreturn { ${names.join(", ")} };\n})();`;
}

const app = read("src/app.mjs").replace(/^import [\s\S]*? from "\.\/[\w-]+\.mjs";\n/gm, "");
const script = [...["parse-schedule", "logic", "universities", "xlsx", "scan", "pdf"].map((m) => wrap(`src/${m}.mjs`)), app].join("\n\n");
if (/<\/script|<!--/i.test(script)) throw new Error("程式碼含有會中斷 <script> 的字串");

const inline = (value) => JSON.stringify(value).replace(/</g, "\\u003c");
const html = read("src/template.html")
  .replace("/*STYLE*/", () => read("src/style.css"))
  .replace("/*DATA*/", () => inline(packed))
  .replace("/*EXTRA*/", () => inline(JSON.parse(read("data/extra-cityu.json"))))
  .replace("/*SCRIPT*/", () => script);
writeFileSync(new URL("index.html", root), html);
console.log(`index.html：${Object.keys(packed).join("、")}，${(html.length / 1e6).toFixed(1)} MB`);
