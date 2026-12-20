/**
 * 各大學的課程資料轉換。不接觸 DOM。
 * 每個轉換程式的輸出和 parse-schedule.mjs 相同：{ term, termLabel, pageDate, stats, warnings, courses }。
 * 額外欄位：range（學期範圍）、section.noCrn（來源沒有編號，不可複製）。
 */

export const UNIVERSITIES = {
  hku: { from: ["HKU Portal 的 Class Timetable，取自 hku-auto-planner 公開的副本", "https://github.com/ShingZhanho/hku-auto-planner"], gap: "來源沒有學分。", name: "香港大學", short: "港大", idName: "Class Nbr", level: "Undergraduate" },
  cuhk: { from: ["CUtopia 公開課程資料庫，並非中大官方", "https://github.com/cutopia-labs/cuhk-course-data"], name: "香港中文大學", short: "中大", idName: "Class Nbr", level: "Undergraduate" },
  hkust: { from: ["UST Archive，並非科大官方", "https://huggingface.co/datasets/ust-archive/schedule"], gap: "科大尚未公布 Spring 課表，現時內建的是 Fall。", notice: "Spring 課表尚未公布", name: "香港科技大學", short: "科大", idName: "Class Nbr", level: "Undergraduate" },
  cityu: { from: ["城大 Class Schedule Listing"], name: "香港城市大學", short: "城大", idName: "CRN", level: "Bachelor's Degree" },
  polyu: { from: ["理大 Subject Search", "https://estudent.polyu.edu.hk/e-public/subject-search/"], gap: "同一科請選同一個 Subject Group。", name: "香港理工大學", short: "理大", idName: "編號", level: "Level 1 至 4" },
  hkbu: { from: ["HKBU_timetable，並非浸大官方", "https://github.com/Horse630/HKBU_timetable"], gap: "只有本科生科目，沒有課室。", name: "香港浸會大學", short: "浸大", idName: "編號", level: "Undergraduate" },
  eduhk: { gap: "教大沒有公開整份課表，要登入 Portal 查看。", name: "香港教育大學", short: "教大", idName: "編號", level: null },
  lu: { from: ["嶺大教務處的開課表", "https://www.ln.edu.hk/reg/undergraduate-programmes/course-registration"], gap: "來源沒有學分。", name: "香港嶺南大學", short: "嶺大", idName: "CRN", level: null },
  // 以下在選單合為「其他私立大學/大專院校」
  hkmu: { from: ["都大 Class Schedule for All Courses"], gap: "來源沒有科目名稱、學分和課堂編號。", name: "香港都會大學", short: "都大", idName: "Class Nbr", level: null, private: true },
  other: { name: "其他院校", short: "其他", idName: "編號", level: null, private: true },
};

export const emptyData = () => ({ term: null, termLabel: null, pageDate: null, stats: { headings: 0, sections: 0, courses: 0 }, warnings: [], courses: [] });

const pad = (n) => String(n).padStart(2, "0");
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay() || 7;
const toMin = (s) => { const m = /^(\d{1,2}):(\d\d)/.exec(s ?? ""); return m ? +m[1] * 60 + +m[2] : null; };
const ofRooms = (s) => (!s || /^(TBA|No Room Required|待定)$/i.test(s.trim()) ? [] : [s.trim()]);

function finish(courses, rest) {
  const sections = courses.reduce((n, c) => n + c.sections.length, 0);
  return { ...emptyData(), ...rest, stats: { headings: sections, sections, courses: courses.length }, courses };
}

/** 把逐次上課的日期合併成範圍。相隔不超過 gap 日算作連續。 */
function groupDates(dates, gap) {
  const out = [];
  for (const d of [...new Set(dates)].sort()) {
    const last = out.at(-1);
    if (last && d <= addDays(last.to, gap)) last.to = d;
    else out.push({ from: d, to: d });
  }
  return out;
}

// ---------- 中大：CUtopia 公開資料 ----------

export const CUHK_SOURCE = "https://raw.githubusercontent.com/cutopia-labs/cuhk-course-data/master";

const CUHK_TYPES = {
  LEC: "Lecture", TUT: "Tutorial", LAB: "Laboratory", SEM: "Seminar", PRJ: "Project", TMC: "Thesis Monitoring Course", IND: "Independent Study",
  PRA: "Practicum", FLD: "Field Studies", CLW: "Classwork", STD: "Studio", WKS: "Workshop", DIS: "Discussion", ASB: "Assembly", EXR: "Exercise", WBL: "Web-enhanced Teaching", OTH: "Others",
};
const CUHK_GE = {
  UGEA: "Area A: Chinese Cultural Heritage", UGEB: "Area B: Nature, Science and Technology", UGEC: "Area C: Society and Culture", UGED: "Area D: Self and Humanities",
  UGFH: "GE Foundation", UGFN: "GE Foundation",
};

/** files 是 { 學科代號: 該學科的課程陣列 }，termName 例如「2026-27 Term 2」。 */
export function convertCuhk(files, termName, pageDate) {
  const year = +/^\d{4}/.exec(termName)[0];
  const warnings = [], courses = [], spans = new Map();
  // 來源的日期只有日和月；8 月起屬學年的第一年
  const iso = (s) => { const [d, m] = s.split("/").map(Number); return `${m >= 8 ? year : year + 1}-${pad(m)}-${pad(d)}`; };

  for (const [subject, list] of Object.entries(files)) for (const c of list) {
    const offered = c.terms?.[termName];
    if (!offered) continue;
    const code = subject + c.code;
    const parsed = Object.entries(offered).map(([key, s]) => ({ key, s, m: /^(.*)-([A-Z0-9]+) \((\d+)\)$/.exec(key) }));
    const cohortOf = (head) => head.replace(/[A-Z]\d+[A-Z]?$/, "").replace(/-/g, "");
    const hasCohorts = parsed.some((p) => p.m && cohortOf(p.m[1]));
    const types = parsed.filter((p) => p.m).map((p) => p.m[2]);
    const main = ["LEC", "SEM", "PRJ", "TMC"].find((t) => types.includes(t)) ?? types[0];
    const sections = [];
    for (const { key, s, m } of parsed) {
      if (!m) { warnings.push({ where: code, message: `無法解析 section：${key}` }); continue; }
      const [, head, kind, crn] = m;
      const dates = (s.meetingDates ?? []).filter((d) => /^\d+\/\d+$/.test(d)).map(iso);
      const meetings = [];
      s.days.forEach((day, i) => {
        const start = toMin(s.startTimes[i]), end = toMin(s.endTimes[i]);
        const ok = Number.isInteger(day) && start != null && end != null && start < end;
        const base = { day: ok ? day || 7 : null, start: ok ? start : null, end: ok ? end : null, rooms: ofRooms(s.locations[i]), instructors: s.instructors?.[i] && s.instructors[i] !== "TBA" ? [s.instructors[i]] : [] };
        // 來源按整個 section 列出日期，這裏按星期分配；用整個星期表示，並容許相隔三星期（復活節假期），假期不會令範圍縮短或斷開
        const ranges = ok ? groupDates(dates.filter((d) => weekday(d) === base.day), 21).map((r) => ({ from: addDays(r.from, 1 - base.day), to: addDays(r.to, 7 - base.day) })) : [];
        for (const r of ranges.length ? ranges : [{ from: null, to: null }]) {
          if (r.from) spans.set(`${r.from}|${r.to}`, (spans.get(`${r.from}|${r.to}`) ?? 0) + 1);
          const same = meetings.find((x) => ["day", "start", "end"].every((k) => x[k] === base[k]) && x.from === r.from && x.to === r.to);
          if (same) { same.rooms = [...new Set([...same.rooms, ...base.rooms])]; same.instructors = [...new Set([...same.instructors, ...base.instructors])]; }
          else meetings.push({ ...base, ...r });
        }
      });
      const label = head.replace(/^-+/, "");
      sections.push({
        crn, section: label ? `${label}-${kind}` : kind, title: c.title, type: CUHK_TYPES[kind] ?? kind,
        // 沒有 cohort 字母的導修可以配任何一組 Lecture，group 為 null 表示不檢查
        group: cohortOf(head) || (hasCohorts ? null : "main"),
        credits: kind === main ? parseFloat(c.units) || 0 : 0,
        ge: CUHK_GE[subject] ?? null, levels: c.career ? [c.career] : [], campus: c.campus ?? null, registration: null,
        meetings, scheduled: meetings.some((x) => x.day !== null),
      });
    }
    if (sections.length) courses.push({ code, subject, number: c.code, title: c.title, sections });
  }

  const top = [...spans].sort((a, b) => b[1] - a[1])[0]?.[0].split("|");
  const range = top ? { from: top[0], to: top[1] } : null;
  // 首尾兩星期內的差異多數來自假期，當作整個學期
  if (range) for (const c of courses) for (const s of c.sections) for (const m of s.meetings) {
    if (!m.from || m.to < range.from || m.from > range.to) continue;
    if (m.from > range.from && m.from <= addDays(range.from, 14) && m.to > addDays(range.from, 28)) m.from = range.from;
    if (m.to < range.to && m.to >= addDays(range.to, -14) && m.from < addDays(range.to, -28)) m.to = range.to;
  }
  return finish(courses, { term: termName, termLabel: termName, pageDate, warnings, ...(range && { range }) });
}

// ---------- 都大：公開的 Class Schedule 頁面 ----------

const plain = (html) => html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const DAY3 = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };
const MON3 = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** 一個頁面是一科的所有 section。每個 section 已包括自動配對的 Lecture。 */
export function parseHkmu(html, today) {
  const at = [...html.matchAll(/<span[^>]*PABOLDBLUETEXT[^>]*>([\s\S]*?)<\/span>/gi)]
    .map((m) => ({ index: m.index, m: /^([A-Z]{2,6}) ([A-Z]?\d{3,4}[A-Z0-9]*) (.*?) ?\((\d{4} \w+ Term)\)$/.exec(plain(m[1])) })).find((x) => x.m);
  if (!at) throw new Error("找不到科目標題，請確認這是都大的 Class Schedule 頁面，而且網址包括 W_CLASS_SECTION。");
  const [, subject, number, title, termLabel] = at.m;
  const code = subject + number, warnings = [], sections = [];
  let crn = null;
  for (const m of html.slice(at.index).matchAll(/<!-{2}\s*class_nbr:\s*(\d+)\s*-->|<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    if (m[1]) { crn = m[1]; continue; }
    const raw = [...m[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]);
    if (raw.length !== 7) continue;
    const lines = (i) => raw[i].split(/<br\s*\/?>/i).map(plain).filter(Boolean);
    const name = plain(raw[1]);
    if (name) {
      sections.push({ crn: crn ?? `${code}-${name}`, ...(crn ? {} : { noCrn: true }), section: name, title, type: "Class Section", group: "main", credits: null, ge: null, levels: [], campus: null, registration: null, meetings: [] });
      crn = null;
    }
    const target = sections.at(-1);
    if (!target) continue;
    const times = lines(3), rooms = lines(4), dates = lines(5);
    times.forEach((line, i) => {
      const t = /^([A-Za-z]{3})[a-z]*\s+(\d\d?:\d\d)\s*-\s*(\d\d?:\d\d)/.exec(line);
      const d = [...(dates[i] ?? "").matchAll(/(\d\d?)\/([A-Z]{3})\/(\d{4})/gi)].map((x) => `${x[3]}-${pad(MON3[x[2].toLowerCase()])}-${pad(x[1])}`);
      const day = t && DAY3[t[1].toLowerCase()];
      if (!day || !d.length) { if (!/TBA/i.test(line)) warnings.push({ where: `${code} ${target.section}`, message: `無法解析時段：${line} ${dates[i] ?? ""}` }); return; }
      target.meetings.push({ day, start: toMin(t[2]), end: toMin(t[3]), rooms: ofRooms(rooms[i]), from: d[0], to: d.at(-1), instructors: [] });
    });
  }
  if (!sections.length) throw new Error(`${code} 的頁面內沒有任何 section。`);
  for (const s of sections) s.scheduled = s.meetings.length > 0;
  return withRange(finish([{ code, subject, number, title, sections }], { term: termLabel, termLabel, pageDate: today, warnings }));
}

function withRange(data) {
  const all = data.courses.flatMap((c) => c.sections.flatMap((s) => s.meetings)).filter((m) => m.from && m.to);
  if (!all.length) return data;
  return { ...data, range: { from: all.map((m) => m.from).sort()[0], to: all.map((m) => m.to).sort().at(-1) } };
}

/** 逐科匯入時，把新的科目加到同一學期的現有資料。 */
export function mergeCourses(base, next) {
  if (!base.courses.length || base.term !== next.term) return next;
  const codes = new Set(next.courses.map((c) => c.code));
  const kept = base.courses.filter((c) => !codes.has(c.code)), taken = new Set(kept.flatMap((c) => c.sections.map((s) => s.crn)));
  // 自行填寫的編號可能和其他科目相同
  const added = next.courses.map((c) => ({ ...c, sections: c.sections.map((s) => (taken.has(s.crn) ? { ...s, crn: `${c.code}-${s.section}`, noCrn: true } : s)) }));
  const courses = [...kept, ...added].sort((a, b) => a.code.localeCompare(b.code));
  // 日期以較舊的一份為準，免得整份舊資料看似剛更新
  const pageDate = [base.pageDate, next.pageDate].filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
  const merged = finish(courses, { term: base.term, termLabel: base.termLabel, pageDate, warnings: next.warnings });
  // 整份課表的學期範圍不受後加的幾科影響；逐科累積的就按所有科目計算
  return base.courses.length > 200 ? { ...merged, ...(base.range && { range: base.range }) } : withRange(merged);
}

// ---------- 共用 ----------

const plainSection = (fields) => ({ group: null, credits: null, ge: null, levels: [], campus: null, registration: null, meetings: [], ...fields });
/** 把 section 按科目歸類，並補上 scheduled。 */
function collect() {
  const courses = new Map();
  return {
    course(subject, number, title) {
      const code = subject + number;
      if (!courses.has(code)) courses.set(code, { code, subject, number, title, sections: [] });
      return courses.get(code);
    },
    list() {
      const list = [...courses.values()].filter((c) => c.sections.length).sort((a, b) => a.code.localeCompare(b.code));
      const rank = (s) => (s.credits > 0 ? 0 : 2) + (s.type === "Lecture" ? 0 : 1);
      for (const c of list) {
        for (const s of c.sections) s.scheduled = s.meetings.some((m) => m.day !== null);
        // 計學分的講課排先，其餘按類型和編號
        c.sections.sort((a, b) => rank(a) - rank(b) || a.type.localeCompare(b.type) || a.section.localeCompare(b.section, "en", { numeric: true }));
      }
      return list;
    },
  };
}
const TYPES = { LEC: "Lecture", TUT: "Tutorial", LAB: "Laboratory", LTL: "Lecture/Tutorial/Lab", OLE: "Online Learning", SEM: "Seminar", WKS: "Workshop", GST: "Guided Study", POJ: "Project", PRJ: "Project", STU: "Studio", TRN: "Training", DIS: "Discussion", FST: "Field Study", VIS: "Visit", IND: "Independent Study" };
const monday = (iso) => addDays(iso, 1 - weekday(iso));
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;

/** 最多 section 使用的首尾星期，當作學期範圍。 */
function commonRange(sections) {
  const top = (list) => { const n = new Map(); for (const x of list) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };
  const spans = sections.map((s) => s.meetings.filter((m) => m.from && m.to)).filter((m) => m.length).map((m) => [m.map((x) => x.from).sort()[0], m.map((x) => x.to).sort().at(-1)]);
  if (!spans.length) return null;
  return { from: top(spans.map((x) => monday(x[0]))), to: addDays(top(spans.map((x) => monday(x[1]))), 6) };
}
/** 全校大部分課堂都停課的日子，例如新年假期、閱讀週和公眾假期。按星期幾分開計，格式是「星期幾|該週星期一」。 */
function breakWeeks(sections, range) {
  const count = new Map(), weeks = range ? weeksOf(range.from, range.to) : [], out = new Set();
  for (const s of sections) for (const k of new Set(s.meetings.filter((m) => m.day && m.from).flatMap((m) => weeksOf(m.from, m.to).map((w) => `${m.day}|${w}`)))) count.set(k, (count.get(k) ?? 0) + 1);
  for (let day = 1; day <= 7; day++) {
    const of = (w) => count.get(`${day}|${w}`) ?? 0, usual = weeks.map(of).sort((x, y) => x - y)[Math.floor(weeks.length / 2)];
    for (const w of weeks) if (of(w) < usual * 0.5) out.add(`${day}|${w}`);
  }
  return out;
}
function weeksOf(from, to) { const out = []; for (let w = monday(from); w <= to; w = addDays(w, 7)) out.push(w); return out; }
/**
 * 來源會在假期前後斷開日期。同一時段只因全校假期中斷時接上；整段連續達六星期，首尾和學期相差不超過兩星期，就當作整個學期。
 * 隔週或期中停課的安排保持原樣。
 */
function tidyDates(meetings, range, breaks = new Set()) {
  const slots = new Map();
  for (const m of meetings) if (m.day && m.from && m.to) { const k = `${m.day}|${m.start}|${m.end}`; slots.set(k, [...(slots.get(k) ?? []), m]); }
  for (const list of slots.values()) {
    list.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
    let reach = list[0], whole = true;
    for (const m of list.slice(1)) {
      if (m.from > addDays(reach.to, 1)) {
        const gap = weeksOf(addDays(reach.to, 1), addDays(m.from, -1)).filter((w) => w > reach.to && addDays(w, 6) < m.from);
        if (gap.length && gap.every((w) => breaks.has(`${m.day}|${w}`))) reach.to = addDays(m.from, -1);
        else if (gap.length) whole = false;
      }
      if (m.to > reach.to) reach = m;
    }
    const first = list[0], last = reach;
    if (!range || !whole || daysBetween(first.from, last.to) < 41) continue;
    if (first.from > range.from && daysBetween(range.from, first.from) <= 14) first.from = range.from;
    if (last.to < range.to && daysBetween(last.to, range.to) <= 14) last.to = range.to;
  }
}

/** PDF 表格：pages 是每頁的文字 [{ x, y, str }]，按標題行的位置分欄，回傳 [{ 欄名: 文字 }]。 */
export function pdfRows(pages, heads) {
  const out = [];
  for (const items of pages) {
    const marks = heads.map((h) => ({ h, at: items.find((t) => t.str.trim() === h) }));
    if (marks.some((m) => !m.at)) continue;
    const headY = Math.min(...marks.map((m) => m.at.y)), columns = marks.map((m) => ({ h: m.h, x: m.at.x })).sort((a, b) => a.x - b.x);
    const lines = [];
    for (const t of items.filter((i) => i.y < headY - 2).sort((a, b) => b.y - a.y || a.x - b.x)) {
      const line = lines.at(-1);
      if (line && Math.abs(line.y - t.y) <= 2) line.items.push(t); else lines.push({ y: t.y, items: [t] });
    }
    for (const line of lines) {
      const row = {};
      for (const t of line.items.sort((a, b) => a.x - b.x)) {
        const column = columns.filter((c) => c.x <= t.x + 1).at(-1);
        if (column) row[column.h] = `${row[column.h] ?? ""} ${t.str}`.trim();
      }
      out.push(row);
    }
  }
  return out;
}

// ---------- 都大：全校課表 PDF ----------

export function convertHkmuPdf(pages, pageDate) {
  const term = /(\d{4} \w+) Term/.exec((pages[0] ?? []).map((t) => t.str).join(" "))?.[1];
  const rows = pdfRows(pages, ["Term", "Course Code", "Class Section", "Class Type", "Day", "Start Time", "End Time", "Venue"]);
  if (!term || !rows.length) throw new Error("這不是都大的 Class Schedule for All Courses。");
  const bag = collect(), warnings = [];
  for (const r of rows) {
    const code = /^([A-Z]{2,6}) ([A-Z]?\d[A-Z0-9]*)$/.exec(r["Course Code"] ?? "");
    if (!code || !r["Class Section"]) { if (r["Course Code"]) warnings.push({ where: r["Course Code"], message: "無法解析這一行" }); continue; }
    // PDF 也列出在較早學期開始、跨學期的班，加上學期以免和本學期的混淆
    const name = r["Class Section"] + (r.Term === term ? "" : ` (${r.Term})`);
    const course = bag.course(code[1], code[2], "");
    let section = course.sections.find((s) => s.section === name);
    if (!section) course.sections.push(section = plainSection({ crn: `${course.code}-${name}`, noCrn: true, section: name, title: "", type: (r["Class Type"] ?? "Class").replace(/^[FP]T /, "") }));
    const day = DAY3[(r.Day ?? "").toLowerCase()] ?? null, start = toMin(r["Start Time"]), end = toMin(r["End Time"]);
    if (day && start != null && end > start) section.meetings.push({ day, start, end, rooms: ofRooms(r.Venue), from: null, to: null, instructors: [] });
    else if (r.Day) warnings.push({ where: `${course.code} ${name}`, message: "無法解析時間" });
  }
  return finish(bag.list(), { term: `${term} Term`, termLabel: `${term} Term`, pageDate, warnings });
}

// ---------- 嶺大：開課表 PDF ----------

export function convertLuPdf(pages, pageDate) {
  const head = /(1st|2nd|Summer) Term, (\d{4})-(?:20)?(\d\d)/.exec((pages[0] ?? []).map((t) => t.str).join(" "));
  const rows = pdfRows(pages, ["CRN", "Course Code", "Course Title", "Sect", "Lang", "Type", "Day", "Time", "Venue", "Instructor Name", "Instructor Email"]);
  if (!head || !rows.length) throw new Error("這不是嶺大的開課表。");
  const bag = collect(), warnings = [], seen = new Map();
  for (const r of rows) {
    const code = /^([A-Z]{2,5})(\d{3,4}[A-Z]?)\*?$/.exec(r["Course Code"] ?? ""), crn = /^\d+/.exec(r.CRN ?? "")?.[0];
    if (!code || !crn) { if (code || crn) warnings.push({ where: r["Course Code"] ?? crn, message: "無法解析這一行" }); continue; }
    const course = bag.course(code[1], code[2], r["Course Title"] ?? "");
    let section = seen.get(crn);
    // Type 欄前面可能有 STC、SVL 的代號
    const type = /([A-Z]{3})$/.exec(r.Type ?? "")?.[1];
    if (!section) { seen.set(crn, section = plainSection({ crn, section: (r.Sect ?? "").split(" ")[0] || crn, title: r["Course Title"] ?? "", type: TYPES[type] ?? type ?? "Class" })); course.sections.push(section); }
    const time = /(\d\d:\d\d) ?- ?(\d\d:\d\d)/.exec(`${r.Day ?? ""} ${r.Time ?? ""}`), day = DAY3[(r.Day ?? "").slice(0, 3).toLowerCase()];
    const people = r["Instructor Name"] && !/^TBA$/i.test(r["Instructor Name"]) ? [r["Instructor Name"]] : [];
    if (!day || !time) { section.meetings.push({ day: null, start: null, end: null, rooms: ofRooms(r.Venue), from: null, to: null, instructors: people }); continue; }
    const base = { day, start: toMin(time[1]), end: toMin(time[2]) + 1 }; // 13:30 - 16:29 即到 16:30
    const same = section.meetings.find((m) => m.day === base.day && m.start === base.start && m.end === base.end);
    if (same) { same.rooms = [...new Set([...same.rooms, ...ofRooms(r.Venue)])]; same.instructors = [...new Set([...same.instructors, ...people])]; }
    else section.meetings.push({ ...base, rooms: ofRooms(r.Venue), from: null, to: null, instructors: people });
  }
  const label = `${head[1]} Term, ${head[2]}-${head[3]}`;
  return finish(bag.list(), { term: label, termLabel: label, pageDate, warnings });
}

// ---------- 港大：HKU Portal 的 Class Timetable（.xlsx） ----------

const HKU_CAREER = { UG: "Undergraduate", TPG: "Taught Postgraduate", RPG: "Research Postgraduate", UGME: "Medicine", UGDE: "Dentistry" };
const excelDate = (v) => (/^\d+(\.\d+)?$/.test(v ?? "") ? new Date(Math.round((Math.floor(+v) - 25569) * 864e5)).toISOString().slice(0, 10) : csvDate((v ?? "").trim()));
const excelTime = (v) => (/^0?\.\d+$|^0$/.test(v ?? "") ? Math.round(+v * 1440) : csvTime((v ?? "").trim()));
function hkuTable(rows) {
  const columns = Object.fromEntries(Object.entries(rows[0] ?? {}).map(([k, v]) => [v.trim(), k]));
  for (const need of ["TERM", "COURSE CODE", "CLASS SECTION", "START TIME"]) if (!columns[need]) throw new Error("這不是 HKU Portal 的 Class Timetable，第一行缺少欄位。");
  return { body: rows.slice(1), get: (r, name) => (r[columns[name]] ?? "").trim() };
}
export function hkuTerms(rows) { const { body, get } = hkuTable(rows); return [...new Set(body.map((r) => get(r, "TERM")).filter(Boolean))].sort(); }

export function convertHku(rows, termName, pageDate) {
  const { body, get } = hkuTable(rows), bag = collect(), warnings = [];
  const days = [["MON", 1], ["TUE", 2], ["WED", 3], ["THU", 4], ["FRI", 5], ["SAT", 6], ["SUN", 7]], used = new Map();
  for (const r of body) {
    if (get(r, "TERM") !== termName) continue;
    const code = /^([A-Z]{2,6})(\d\w*)$/.exec(get(r, "COURSE CODE")), name = get(r, "CLASS SECTION"), crn = get(r, "CLASS NUMBER");
    if (!code || !name) { warnings.push({ where: get(r, "COURSE CODE") || "空白科目", message: "無法解析這一行" }); continue; }
    const course = bag.course(code[1], code[2], get(r, "COURSE TITLE"));
    const key = `${course.code}|${name}`;
    let section = used.get(key);
    if (!section) {
      used.set(key, section = plainSection({ crn: crn || key, ...(crn ? {} : { noCrn: true }), section: name, title: get(r, "COURSE TITLE"), type: "Subclass", levels: [HKU_CAREER[get(r, "ACAD_CAREER")] ?? get(r, "ACAD_CAREER")].filter(Boolean) }));
      course.sections.push(section);
    }
    const people = get(r, "INSTRUCTOR").split(";").map((x) => x.trim().replace(/,(?=\S)/, ", ")).filter(Boolean);
    const from = excelDate(get(r, "START DATE")), to = excelDate(get(r, "END DATE")), start = excelTime(get(r, "START TIME")), end = excelTime(get(r, "END TIME"));
    for (const [column, day] of days) {
      if (!get(r, column) || start == null || !(end > start)) continue;
      const span = from && to ? { from: monday(from), to: addDays(monday(to), 6) } : { from: null, to: null };
      const same = section.meetings.find((m) => m.day === day && m.start === start && m.end === end && m.from === span.from && m.to === span.to);
      if (same) same.rooms = [...new Set([...same.rooms, ...ofRooms(get(r, "VENUE"))])];
      else section.meetings.push({ day, start, end, rooms: ofRooms(get(r, "VENUE")), ...span, instructors: people });
    }
  }
  const courses = bag.list(), sections = courses.flatMap((c) => c.sections), range = commonRange(sections), breaks = breakWeeks(sections, range);
  for (const s of sections) tidyDates(s.meetings, range, breaks);
  return finish(courses, { term: termName, termLabel: termName, pageDate, warnings, ...(range && { range }) });
}

// ---------- 科大：Class Schedule & Quota 頁面 ----------

const UST_TERMS = { 10: "Fall", 20: "Winter", 30: "Spring", 40: "Summer" };
export const ustTerm = (code) => `20${code.slice(0, 2)}-${pad(+code.slice(0, 2) + 1)} ${UST_TERMS[code.slice(2)] ?? code.slice(2)}`;
const ustType = (name) => (/^LA/.test(name) ? "Laboratory" : /^L/.test(name) ? "Lecture" : /^T/.test(name) ? "Tutorial" : /^R/.test(name) ? "Research" : "Class");

/** 一個另存的頁面是一個學科的所有科目。 */
export function parseHkust(html, today) {
  const term = /\/wcq\/cgi-bin\/(\d{4})\/subject\//.exec(html)?.[1];
  const parts = html.split(/<div class="course">/).slice(1);
  if (!term || !parts.length) throw new Error("找不到科目，請確認這是科大的 Class Schedule & Quota 頁面。");
  const bag = collect(), warnings = [];
  for (const part of parts) {
    const head = /^([A-Z]{4}) (\d{4}[A-Z]?) - (.*?) \((\d+(?:\.\d+)?) units?\)/.exec(plain(/class=['"]subject['"][^>]*>([\s\S]*?)<\/div>/.exec(part)?.[1] ?? ""));
    if (!head) { warnings.push({ where: "科大頁面", message: "有一科的標題無法解析" }); continue; }
    const course = bag.course(head[1], head[2], head[3]);
    const level = +head[2][0] >= 5 ? "Postgraduate" : "Undergraduate";
    // 手機版的重複內容在其他 class 的行，略去
    for (const row of part.split('<tr class="').slice(1).filter((x) => /^(newsect )?sect/.test(x))) {
      const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]);
      const id = /^([A-Z]+\d+[A-Z]?) \((\d+)\)$/.exec(plain(cells[0] ?? ""));
      if (id) { course.sections.push(plainSection({ crn: id[2], section: id[1], title: head[3], type: ustType(id[1]), credits: /^(T|LA)\d/.test(id[1]) && course.sections.some((s) => s.credits) ? 0 : +head[4], levels: [level] })); cells.shift(); }
      const section = course.sections.at(-1);
      if (!section || cells.length < 3) continue;
      const text = plain(cells[0].replace(/<br\s*\/?>/gi, " ")), time = /((?:Mo|Tu|We|Th|Fr|Sa|Su)+) (\d\d?:\d\d ?[AP]M) - (\d\d?:\d\d ?[AP]M)/.exec(text);
      const dates = [...text.matchAll(/(\d\d?)-([A-Z]{3})-(\d{4})/gi)].map((d) => `${d[3]}-${pad(MON3[d[2].toLowerCase()])}-${pad(d[1])}`);
      const people = cells[2].split(/<br\s*\/?>|<\/a>/i).map(plain).filter((x) => x && !/^TBA$/i.test(x));
      if (!time) { if (!/TBA/i.test(text)) warnings.push({ where: `${course.code} ${section.section}`, message: `無法解析時段：${text}` }); section.meetings.push({ day: null, start: null, end: null, rooms: ofRooms(plain(cells[1])), from: null, to: null, instructors: people }); continue; }
      for (const d of time[1].match(/../g)) section.meetings.push({ day: ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].indexOf(d) + 1, start: csvTime(time[2]), end: csvTime(time[3]), rooms: ofRooms(plain(cells[1])), from: dates[0] ?? null, to: dates.at(-1) ?? null, instructors: people });
    }
  }
  return finish(bag.list(), { term: ustTerm(term), termLabel: ustTerm(term), pageDate: today, warnings });
}

/** UST Archive 的資料（由 tools 預先整理成 JSON）。 */
export function convertHkust(source) {
  const bag = collect(), LEVELS = { UGRD: "Undergraduate", TPG: "Taught Postgraduate", RPG: "Research Postgraduate", EXEC: "Executive" };
  for (const c of source.courses) {
    const course = bag.course(c.subject, c.number, c.title), core = c.attrs.find((a) => a[0] === "CC26")?.[1];
    // association 相同的講課和導修要一起選；只有一個講課時不用分組
    const matched = new Set(c.classes.filter((k) => k.role === "E").map((k) => k.assoc)).size > 1 && c.classes.some((k) => k.role !== "E" && k.assoc != null);
    for (const k of c.classes) course.sections.push(plainSection({
      crn: String(k.number), section: k.section, title: c.title, type: TYPES[k.type] ?? k.type, group: matched && k.assoc != null ? String(k.assoc) : null, credits: k.role === "E" ? c.credits : 0, levels: [LEVELS[c.career] ?? c.career], ge: core ? `Common Core ${/\(.*?\)/.exec(core)?.[0] ?? ""}`.trim() : null,
      meetings: k.schedules.map((m) => { const day = DAY3[(m.day ?? "").toLowerCase()], start = toMin(m.start), end = toMin(m.end), ok = day && end > start; return { day: ok ? day : null, start: ok ? start : null, end: ok ? end : null, rooms: ofRooms(m.venue), from: m.from, to: m.to, instructors: (m.instructors ?? []).filter((x) => x !== "TBA") }; }),
    }));
  }
  return finish(bag.list(), { term: source.termName, termLabel: source.termName, pageDate: source.date });
}

// ---------- 浸大：學生整理的公開資料 ----------

export const HKBU_SOURCE = "https://raw.githubusercontent.com/Horse630/HKBU_timetable/HEAD/data/courses.json";

export function convertHkbu(source) {
  const bag = collect(), warnings = [];
  for (const c of source.courses) {
    const code = /^([A-Z]{2,5})(\d{4}[A-Z]?)$/.exec(c.code);
    if (!code || c.code === "XXXX9999") continue;
    const course = bag.course(code[1], code[2], c.title);
    for (const s of c.sections) {
      const meetings = [];
      for (const m of s.meetings) {
        const t = /^([A-Z][a-z]{2}) (\d\d:\d\d)-(\d\d:\d\d)$/.exec(m.dayTime);
        if (!t) { if (m.dayTime) warnings.push({ where: `${c.code} ${s.section}`, message: `無法解析時段：${m.dayTime}` }); continue; }
        meetings.push({ day: DAY3[t[1].toLowerCase()], start: toMin(t[2]), end: toMin(t[3]), rooms: ofRooms(m.venue), from: null, to: null, instructors: s.instructors.map((x) => x.name).filter(Boolean) });
      }
      // 0 字頭是主要 section，其他字頭是配合的導修或實驗
      const kind = s.section[0];
      course.sections.push(plainSection({ crn: `${c.code}-${s.section}`, noCrn: true, section: s.section, title: c.title, type: kind === "0" ? "Main section" : `Sub-section ${kind}xxxx`, credits: kind === "0" ? parseFloat(c.units) || 0 : 0, levels: [source.level], meetings }));
    }
  }
  return finish(bag.list(), { term: source.termLabel, termLabel: source.termLabel, pageDate: source.collectedOn, warnings });
}

// ---------- 理大：ePublic Subject Search ----------

/** weekOne 是第一個教學星期的星期一，breakAfter 是假期前最後一個教學星期。 */
export function convertPolyu({ subjects, components, termLabel, pageDate, weekOne, breakAfter, range }) {
  const bag = collect(), warnings = [];
  const weekStart = (n) => addDays(weekOne, 7 * (n - 1 + (n > breakAfter ? 1 : 0)));
  for (const s of subjects) {
    const split = /^([A-Z]{2,5})(\d\w*)$/.exec(s.subjCode);
    if (!split) { warnings.push({ where: s.subjCode, message: "科目編號格式不明" }); continue; }
    const title = s.subjectTitles["UI_LANGUAGE||EN"] ?? "", course = bag.course(split[1], split[2], title);
    const common = { title, levels: [s.subjLevel >= 5 ? "Level 5 至 6" : "Level 1 至 4"], ge: s.cat.find((x) => /^UG-(?!FE)/.test(x ?? "")) ?? null };
    const rows = components[s.id] ?? [], cohorts = new Map();
    for (const r of rows) cohorts.set(r.componentId, new Set([...(cohorts.get(r.componentId) ?? []), r.quotaGroupCode]));
    const main = ["LEC", "LTL", "SEM"].find((t) => rows.some((r) => r.componentCode.startsWith(t))) ?? rows[0]?.componentCode.slice(0, 3);
    const done = new Set();
    for (const r of rows) {
      if (done.has(r.componentId)) continue;
      done.add(r.componentId);
      const groups = [...cohorts.get(r.componentId)].filter(Boolean).sort((a, b) => a.length - b.length || a.localeCompare(b)), group = groups[0] ?? "main", name = `${group === "main" ? "" : `${group}-`}${r.componentCode}`;
      let section = course.sections.find((x) => x.section === name);
      const kind = r.componentCode.slice(0, 3);
      if (!section) course.sections.push(section = plainSection({ crn: `${course.code}-${name}`, noCrn: true, section: name, type: TYPES[kind] ?? kind, group, credits: kind === main ? s.subjCredit : 0, ...common }));
      const note = [groups.length > 1 && `Subject Group ${groups.join("、")} 共用`, r.sectionRemarks?.replace(/[\w.+-]+@[\w.-]+\w/g, "（電郵見 Subject Search）").trim()].filter(Boolean).join("。");
      if (note) section.note = note;
      const start = toMin(r.deliveryTimeFrom), end = toMin(r.deliveryTimeTo), ok = r.dayOfWeek >= 1 && r.dayOfWeek <= 7 && end > start;
      const base = { day: ok ? r.dayOfWeek : null, start: ok ? start : null, end: ok ? end : null, rooms: r.roomCodeList ?? [], instructors: (r.teachingStaffList ?? []).map((t) => t.staffName).filter((x) => x && x !== "Not Applicable") };
      const step = r.deliveryFrequency || 1, weeks = [];
      for (let w = r.acadWeekFm; w <= r.acadWeekTo; w += step) weeks.push(w);
      const spans = !ok || !weeks.length ? [{ from: null, to: null }] : step === 1 ? [{ from: weekStart(weeks[0]), to: addDays(weekStart(weeks.at(-1)), 6) }] : weeks.map((w) => ({ from: weekStart(w), to: addDays(weekStart(w), 6) }));
      for (const span of spans) section.meetings.push({ ...base, ...span });
    }
    if (!rows.length) course.sections.push({ ...plainSection({ crn: `X-${course.code}`, section: "", type: "沒有列出時間", credits: s.subjCredit, ...common }), extra: true, note: "理大沒有列出這科的組別和時間" });
  }
  const courses = bag.list();
  // 由第二星期才開始的導修和實驗很常見，不當作「只限部分日期」
  for (const c of courses) for (const s of c.sections) tidyDates(s.meetings, range);
  return finish(courses, { term: termLabel, termLabel, pageDate, warnings, range });
}

// ---------- 通用 CSV ----------

const CSV_FIELDS = {
  code: ["code", "course", "科目編號", "編號"], title: ["title", "name", "科目名稱", "名稱"], section: ["section", "組別"], crn: ["crn", "class nbr", "class number", "課堂編號"],
  type: ["type", "component", "類型"], credits: ["credits", "units", "學分"], day: ["day", "星期"], start: ["start", "開始"], end: ["end", "完結", "結束"],
  room: ["room", "venue", "location", "課室", "地點"], from: ["from", "start date", "開始日期"], to: ["to", "end date", "完結日期", "結束日期"], instructor: ["instructor", "teacher", "導師"], level: ["level", "程度"],
};
export const CSV_TEMPLATE = "\ufeff科目編號,科目名稱,組別,類型,學分,星期,開始,完結,課室,導師,開始日期,完結日期,課堂編號\r\n"
  + "ABC1001,Introduction to Something,L01,Lecture,3,星期一,09:00,10:50,Room 101,CHAN Tai Man,2027-01-11,2027-04-17,1234\r\n"
  + "ABC1001,Introduction to Something,T01,Tutorial,0,星期三,14:00,14:50,Room 202,,2027-01-18,2027-04-17,1235\r\n";

function csvRows(text) {
  const rows = [[]];
  let cell = "", quoted = false;
  const t = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (quoted) { if (ch !== '"') cell += ch; else if (t[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === "," || ch === "\n") { rows.at(-1).push(cell.trim()); cell = ""; if (ch === "\n") rows.push([]); }
    else cell += ch;
  }
  rows.at(-1).push(cell.trim());
  return rows;
}
function csvDay(s) {
  if (/^[1-7]$/.test(s)) return +s;
  const zh = "一二三四五六日".indexOf(s.replace(/^(星期|週|周)/, "").replace("天", "日"));
  if (s && zh >= 0) return zh + 1;
  return DAY3[s.slice(0, 3).toLowerCase()] ?? null;
}
function csvTime(s) {
  const m = /^(\d{1,2}):(\d\d)(?::\d\d)?\s*(am|pm)?$/i.exec(s);
  if (!m) return null;
  const hour = m[3] ? (+m[1] % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0) : +m[1];
  return hour < 24 && +m[2] < 60 ? hour * 60 + +m[2] : null;
}
function csvDate(s) {
  const a = /^(\d{4})[-/](\d\d?)[-/](\d\d?)$/.exec(s);
  if (a) return `${a[1]}-${pad(a[2])}-${pad(a[3])}`;
  const b = /^(\d\d?)\/(\d\d?)\/(\d{4})$/.exec(s);
  return b ? `${b[3]}-${pad(b[2])}-${pad(b[1])}` : null;
}

/** 每行一個上課時段；同一 section 可以有多行。 */
export function parseCsv(text, termLabel, today) {
  const [head, ...rows] = csvRows(text);
  const col = Object.fromEntries(Object.entries(CSV_FIELDS).map(([k, names]) => [k, head.findIndex((h) => names.includes(h.toLowerCase()))]));
  const lacking = ["code", "section"].filter((k) => col[k] < 0).map((k) => CSV_FIELDS[k][k === "code" ? 2 : 1]);
  if (lacking.length) throw new Error(`第一行缺少欄位：${lacking.join("、")}。請參考範本。`);
  const warnings = [], courses = new Map();
  rows.forEach((row, i) => {
    if (!row.some(Boolean)) return;
    const get = (k) => (col[k] < 0 ? "" : row[col[k]] ?? "");
    const code = get("code").replace(/\s+/g, "").toUpperCase(), name = get("section"), where = `第 ${i + 2} 行`;
    if (!code || !name) { warnings.push({ where, message: "沒有科目編號或組別，已略過" }); return; }
    if (!courses.has(code)) courses.set(code, { code, subject: code.replace(/\d.*$/, ""), number: code.replace(/^\D+/, ""), title: get("title") || code, sections: [] });
    const course = courses.get(code);
    let section = course.sections.find((s) => s.section === name);
    if (!section) {
      section = {
        crn: get("crn") || `${code}-${name}`, ...(get("crn") ? {} : { noCrn: true }), section: name, title: get("title") || course.title, type: get("type") || "Class Section", group: "main",
        credits: get("credits") === "" || !Number.isFinite(+get("credits")) ? null : +get("credits"), ge: null, levels: get("level") ? [get("level")] : [], campus: null, registration: null, meetings: [],
      };
      course.sections.push(section);
    }
    const day = csvDay(get("day")), start = csvTime(get("start")), end = csvTime(get("end"));
    const ok = day && start != null && end != null && start < end;
    if (!ok && (get("day") || get("start") || get("end"))) warnings.push({ where, message: "星期或時間無法解析，當作沒有固定時間" });
    for (const k of ["from", "to"]) if (get(k) && !csvDate(get(k))) warnings.push({ where, message: `日期無法解析：${get(k)}` });
    section.meetings.push({ day: ok ? day : null, start: ok ? start : null, end: ok ? end : null, rooms: ofRooms(get("room")), from: csvDate(get("from")), to: csvDate(get("to")), instructors: get("instructor") ? get("instructor").split(/\s*[;、]\s*/) : [] });
  });
  const list = [...courses.values()];
  if (!list.length) throw new Error("CSV 內沒有任何課堂。");
  const used = new Set();
  for (const c of list) for (const s of c.sections) {
    if (used.has(s.crn)) { warnings.push({ where: `${c.code} ${s.section}`, message: `編號 ${s.crn} 重複` }); s.crn = `${c.code}-${s.section}`; s.noCrn = true; }
    used.add(s.crn);
    s.scheduled = s.meetings.some((m) => m.day !== null);
  }
  return finish(list, { term: termLabel, termLabel, pageDate: today, warnings });
}

// ---------- 論文和專題 ----------

export const isThesis = (s) => /dissertation|thesis|project|independent study|capstone/i.test(s.type ?? "") || /\b(dissertation|thesis|capstone|(final|honou?rs)[ -]year project|honou?rs project|independent study)\b/i.test(s.title ?? "");

/** 沒有在 Class Schedule 列出的科目：沒有 section、CRN 和時間，只用來記錄和計算學分。 */
export function extraCourse({ code, title, credits }, { type = "Dissertation/Project/Thesis", level = null, note = null } = {}) {
  const section = {
    crn: `X-${code}`, section: "", title, type, group: "main", credits, ge: null, levels: level ? [level] : [], campus: null, registration: null, meetings: [], scheduled: false, extra: true, ...(note && { note }),
  };
  return { code, subject: code.replace(/\d.*$/, ""), number: code.replace(/^\D+/, ""), title, sections: [section] };
}

/** 合併額外科目；正式資料已有的科目以正式資料為準。 */
export function withExtras(data, extras, options) {
  const have = new Set(data.courses.map((c) => c.code));
  const more = extras.filter((e) => !have.has(e.code)).map((e) => extraCourse(e, options));
  return more.length ? { ...data, courses: [...data.courses, ...more] } : data;
}
