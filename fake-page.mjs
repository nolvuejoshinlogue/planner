// 按解析程式預期的結構，由 JSON 反向產生一個 Class Schedule Listing 頁面，供測試匯入流程。
// 直接執行可輸出檔案：node tools/fake-page.mjs 輸入.json 輸出.html
import { readFileSync, writeFileSync } from "node:fs";

const MONTHS = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const date = (iso) => { const [y, m, d] = iso.split("-"); return `${MONTHS[+m]} ${d}, ${y}`; };
const time = (t) => `${Math.floor(t / 60) % 12 || 12}:${String(t % 60).padStart(2, "0")} ${t >= 720 ? "pm" : "am"}`;

export function toHtml(data) {
  const row = (m, room) => `<tr>
<td class="dddefault">Class</td>
<td class="dddefault">${m.start === null ? '<abbr title="To Be Announced">TBA</abbr>' : `${time(m.start)} - ${time(m.end)}`}</td>
<td class="dddefault">${m.day === null ? "&nbsp;" : "MTWRFSU"[m.day - 1]}</td>
<td class="dddefault">${room ? esc(room) : '<abbr title="To Be Announced">TBA</abbr>'}</td>
<td class="dddefault">${date(m.from)} - ${date(m.to)}</td>
<td class="dddefault">Lecture</td>
<td class="dddefault">${m.instructors.length ? m.instructors.map((n, i) => esc(n) + (i ? "" : " (<abbr>P</abbr>)")).join(", ") : "TBA"}</td>
</tr>`;
  const one = (c, s) => `<tr><th class="ddtitle" scope="colgroup"><a href="/x?term_in=${data.term}&amp;crn_in=${s.crn}">${esc(s.title)} - ${s.crn} - ${c.subject} ${c.number} - ${s.section}</a></th></tr>
<tr><td class="dddefault">
<span class="fieldlabeltext">Associated Term: </span>${data.termLabel}<br />
<span class="fieldlabeltext">Registration Dates: </span>${date(s.registration.from)} to ${date(s.registration.to)}<br />
<span class="fieldlabeltext">Levels: </span>${s.levels.join(", ")}<br />
${s.ge ? `<span class="fieldlabeltext">Attributes: </span>GE - ${esc(s.ge)}<br />` : ""}
${s.campus} Campus<br />${s.type} Schedule Type<br />${s.credits.toFixed(3)} Credits<br />
${s.meetings.length ? `<table class="datadisplaytable" summary="This table lists the scheduled meeting times and assigned instructors for this class..">
<tr><th>Type</th><th>Time</th></tr>${s.meetings.flatMap((m) => (m.rooms.length ? m.rooms : [null]).map((r) => row(m, r))).join("")}</table>` : ""}
</td></tr>`;
  return `<html><body><div class="staticheaders">${data.termLabel}<br />${data.pageDate}<br /></div>
<table class="datadisplaytable">${data.courses.flatMap((c) => c.sections.map((s) => one(c, s))).join("\n")}</table></body></html>`;
}

if (process.argv[1]?.endsWith("fake-page.mjs")) {
  const [, , input, output] = process.argv;
  writeFileSync(output, toHtml(JSON.parse(readFileSync(input, "utf8"))));
}
