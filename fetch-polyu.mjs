/**
 * 由理大公開的 ePublic Subject Search 下載一個學期的科目和時間，約需數分鐘。
 *   node tools/fetch-polyu.mjs polyu.json
 * 換學期時修改以下設定，日期見理大校曆。
 */
import { writeFileSync } from "node:fs";

const YEAR = "2026", SEMESTER = "2";
const CALENDAR = { termLabel: "2026/27 Semester 2", weekOne: "2027-01-11", breakAfter: 4, range: { from: "2027-01-11", to: "2027-04-17" } };
const API = "https://estudent.polyu.edu.hk/proxy/e-public/srs-api/student-portal/public";

async function post(path, body) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(API + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`${path}：${r.status}`);
      return (await r.json()).value;
    } catch (err) { if (i === 2) throw err; await new Promise((done) => setTimeout(done, 3000)); }
  }
}
/** 最多同時三個請求，避免加重理大伺服器的負擔。 */
async function each(list, run) {
  const queue = [...list.entries()], out = [];
  await Promise.all([1, 2, 3].map(async () => { for (let x = queue.shift(); x; x = queue.shift()) out[x[0]] = await run(x[1]); }));
  return out;
}

const options = await fetch(`${API}/system/dropdown-options/public?yearSem=${YEAR}${SEMESTER}`).then((r) => r.json());
const departments = options.value.subjectOfferingDepartments;
const subjects = new Map();
for (const list of await each(departments, (d) => post("/subjects/search", { acadYearSem: `${YEAR}${SEMESTER}`, orgUnitId: Number(d.value) }))) {
  for (const s of list ?? []) subjects.set(s.id, { id: s.id, subjCode: s.subjCode, subjCredit: s.subjCredit, subjLevel: s.subjLevel, subjectTitles: s.subjectTitles, cat: (s.subjectCategories ?? []).map((c) => c.descriptionShort) });
}
console.log(`${subjects.size} 科`);
const ids = [...subjects.keys()], components = {}, batches = [];
while (ids.length) batches.push(ids.splice(0, 10)); // 介面每次最多接受 10 科
await each(batches, async (batch) => {
  const rows = await post("/subject-component-quota-groups/search/batch", { queries: batch.map((subjectId) => ({ acadYear: YEAR, acadSemester: SEMESTER, subjectId })) });
  batch.forEach((id, i) => { components[id] = rows[i]; });
});
writeFileSync(process.argv[2] ?? "polyu.json", JSON.stringify({ ...CALENDAR, pageDate: new Date().toISOString().slice(0, 10), subjects: [...subjects.values()], components }));
console.log("完成");
