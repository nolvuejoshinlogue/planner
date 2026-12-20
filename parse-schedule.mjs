/**
 * 解析城大 Dynamic Schedule「Class Schedule Listing」頁面的 HTML。
 * 無外部依賴，瀏覽器和 Node.js 均可使用。
 *
 *   瀏覽器：import { parseSchedule } from "./parse-schedule.mjs"
 *           const data = parseSchedule(await file.text())
 *   Node：  node parse-schedule.mjs 輸入.html 輸出.json
 *
 * 時間以午夜起計的分鐘表示（9:00 am = 540），day 為 1（星期一）至 7（星期日）。
 */
const DAYS = { M: 1, T: 2, W: 3, R: 4, F: 5, S: 6, U: 7 };
const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const TYPES = { A: "Web Admin", C: "Lecture", D: "Dissertation/Project/Thesis", F: "Fieldwork", L: "Laboratory", S: "Seminar", T: "Tutorial", W: "Online delivery" };
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const decode = (s) =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
    return String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1));
  });
const text = (html) => decode(html.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();

const toMinutes = (h, m, ap) => (+h % 12) * 60 + +m + (ap.toLowerCase() === "pm" ? 720 : 0);
function parseTime(s) {
  const m = s.match(/^(\d{1,2}):(\d\d)\s*(am|pm)\s*-\s*(\d{1,2}):(\d\d)\s*(am|pm)$/i);
  return m && { start: toMinutes(m[1], m[2], m[3]), end: toMinutes(m[4], m[5], m[6]) };
}
function parseDates(s) {
  const m = s.match(/^(\w{3}) (\d\d), (\d{4}) (?:-|to) (\w{3}) (\d\d), (\d{4})$/);
  if (!m || !MONTHS[m[1]] || !MONTHS[m[4]]) return null;
  const iso = (mo, d, y) => `${y}-${String(MONTHS[mo]).padStart(2, "0")}-${d}`;
  return { from: iso(m[1], m[2], m[3]), to: iso(m[4], m[5], m[6]) };
}

export function parseSchedule(html) {
  const warnings = [];
  const courses = new Map();
  const seen = new Set();
  // 每個 section 由一個 ddtitle 標題開始，直至下一個標題為止
  const parts = html.split(/<th\s+class="ddtitle"[^>]*>/i).slice(1);
  if (!parts.length) throw new Error("找不到任何 section，請確認這是 Class Schedule Listing 頁面");
  const term = html.match(/term_in=(\d{6})/)?.[1] ?? null;

  for (const part of parts) {
    const heading = text(part.slice(0, part.search(/<\/th>/i)));
    // 課程名稱本身可能含有「 - 」，所以由右邊開始配對
    const h = heading.match(/^(.*) - (\d{5}) - (\S+) (\S+) - (\S+)$/);
    if (!h) { warnings.push({ where: heading, message: "無法解析標題" }); continue; }
    const [, title, crn, subject, number, section] = h;
    if (seen.has(crn)) { warnings.push({ where: crn, message: "CRN 重複，已略過" }); continue; }
    seen.add(crn);

    const tableAt = part.search(/<table[^>]*scheduled meeting times/i);
    const infoHtml = tableAt < 0 ? part.slice(part.search(/<\/th>/i)) : part.slice(part.search(/<\/th>/i), tableAt);
    const lines = infoHtml.split(/<br\s*\/?>/i).map(text).filter(Boolean);
    const field = (name) => lines.find((l) => l.startsWith(name))?.slice(name.length).trim() ?? null;
    const ending = (suffix) => {
      const l = lines.find((x) => x.endsWith(suffix));
      return l ? l.slice(0, -suffix.length).trim() : null;
    };
    const credit = lines.map((l) => l.match(/^([\d.]+)(?:\s+(?:TO|OR)\s+([\d.]+))?\s+Credits?$/i)).find(Boolean);

    const meetings = [];
    if (tableAt >= 0) {
      const table = part.slice(tableAt, tableAt + part.slice(tableAt).search(/<\/table>/i));
      for (const row of table.split(/<tr[^>]*>/i).slice(1)) {
        const c = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => text(m[1]));
        if (!c.length) continue;
        if (c.length !== 7) { warnings.push({ where: crn, message: `上課時段有 ${c.length} 欄，預期 7 欄` }); continue; }
        const [, time, days, where, range, , instructors] = c;
        const t = parseTime(time);
        const dates = parseDates(range);
        if (!t && time !== "TBA") warnings.push({ where: crn, message: `無法解析時間：${time}` });
        if (!dates) warnings.push({ where: crn, message: `無法解析日期：${range}` });
        const dayList = days ? [...days] : [];
        if (dayList.some((d) => !DAYS[d])) warnings.push({ where: crn, message: `未知星期代號：${days}` });
        const base = {
          start: t?.start ?? null, end: t?.end ?? null,
          rooms: where === "TBA" ? [] : [where],
          from: dates?.from ?? null, to: dates?.to ?? null,
          instructors: instructors === "TBA" ? [] : instructors.split(/\s*,\s*/).map((n) => n.replace(/\s*\(P\)$/, "")).filter(Boolean),
        };
        const known = dayList.filter((d) => DAYS[d]);
        for (const day of known.length ? known.map((d) => DAYS[d]) : [null]) {
          // 同一時段使用多個課室時，頁面會分成多行，這裏合併為一個時段
          const same = meetings.find((m) => ["day", "start", "end", "from", "to"].every((k) => m[k] === { day, ...base }[k]));
          if (!same) { meetings.push({ day, ...base, rooms: [...base.rooms], instructors: [...base.instructors] }); continue; }
          same.rooms = [...new Set([...same.rooms, ...base.rooms])];
          same.instructors = [...new Set([...same.instructors, ...base.instructors])];
        }
      }
    }

    // 頁面偶有異常類型（例如 "First room"），此時改用 section 首字母判斷
    const rawType = ending("Schedule Type");
    const type = Object.values(TYPES).includes(rawType) ? rawType : TYPES[section[0]] ?? rawType;

    const code = subject + number;
    if (!courses.has(code)) courses.set(code, { code, subject, number, title, sections: [] });
    courses.get(code).sections.push({
      crn, section, title,
      type,
      // 配對組別：C01/T01/L01 為 "main"；CA1/TA1 為 "A"，如此類推
      group: /\d/.test(section[1]) ? "main" : section[1],
      credits: credit ? +credit[1] : null,
      ge: field("Attributes:")?.match(/^GE\s*-\s*(.*)$/)?.[1] ?? null,
      levels: field("Levels:")?.split(/\s*,\s*/) ?? [],
      campus: ending("Campus"),
      registration: parseDates(field("Registration Dates:") ?? "") ?? null,
      meetings,
      // 有固定星期和時間才可以放上時間表
      scheduled: meetings.some((m) => m.day !== null && m.start !== null),
    });
  }
  const list = [...courses.values()];
  return {
    term,
    termLabel: text(html.match(/class="staticheaders">([\s\S]*?)<br/i)?.[1] ?? "") || null,
    pageDate: text(html.match(/class="staticheaders">[\s\S]*?<br[^>]*>([\s\S]*?)<br/i)?.[1] ?? "") || null,
    stats: { headings: parts.length, sections: seen.size, courses: list.length },
    warnings,
    courses: list,
  };
}

// 直接以 Node 執行時，把 HTML 轉成 JSON
if (typeof process !== "undefined" && process.argv?.[1]?.endsWith("parse-schedule.mjs")) {
  const { readFileSync, writeFileSync } = await import("node:fs");
  const [, , input, output = "courses.json"] = process.argv;
  if (!input) { console.error("用法：node parse-schedule.mjs 輸入.html [輸出.json]"); process.exit(1); }
  const data = parseSchedule(readFileSync(input, "utf8"));
  writeFileSync(output, JSON.stringify(data));
  console.log(`${data.termLabel}：${data.stats.courses} 科，${data.stats.sections}/${data.stats.headings} 個 section，${data.warnings.length} 個警告 → ${output}`);
  for (const w of data.warnings) console.warn(`  ${w.where}: ${w.message}`);
}
