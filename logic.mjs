/**
 * 時間表的核心邏輯。不接觸 DOM，瀏覽器和測試共用。
 *
 * 「item」是任何可以放上時間表的東西：{ id, meetings: [{ day, start, end, from, to }] }
 * section 和自定義活動都會先轉成 item，再做撞堂檢查。
 */

export const DAY_NAMES = ["", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];
export const BACHELOR = "Bachelor's Degree";

// ---------- 撞堂 ----------

/** 日期是 ISO 字串，可以直接比較。from/to 兩日都計算在內；null 表示沒有限制。 */
export function datesOverlap(a, b) {
  return (a.from == null || b.to == null || a.from <= b.to) && (b.from == null || a.to == null || b.from <= a.to);
}

/** 同一星期、時間重疊、日期範圍也重疊，才算撞堂。一個完結時另一個開始不算。 */
export function meetingsClash(a, b) {
  if (a.day == null || b.day == null || a.start == null || b.start == null) return false;
  return a.day === b.day && a.start < b.end && b.start < a.end && datesOverlap(a, b);
}

const later = (x, y) => (x == null ? y : y == null ? x : x > y ? x : y);
const earlier = (x, y) => (x == null ? y : y == null ? x : x < y ? x : y);

/** 兩個 item 之間的撞堂。同一時段因日期拆成多行時，合併為一項並列出所有日期。 */
export function clashesBetween(a, b) {
  const out = new Map();
  for (const x of a.meetings) for (const y of b.meetings) {
    if (!meetingsClash(x, y)) continue;
    const day = x.day, start = Math.max(x.start, y.start), end = Math.min(x.end, y.end);
    const key = `${day}-${start}-${end}`;
    if (!out.has(key)) out.set(key, { a: a.id, b: b.id, day, start, end, ranges: [] });
    out.get(key).ranges.push({ from: later(x.from, y.from), to: earlier(x.to, y.to) });
  }
  return [...out.values()].map((c) => ({ ...c, ranges: mergeRanges(c.ranges) }));
}

/** 一組 item 兩兩比較。同一 item 自己的時段不互相比較。 */
export function findClashes(items) {
  const out = [];
  items.forEach((a, i) => items.slice(i + 1).forEach((b) => out.push(...clashesBetween(a, b))));
  return out;
}

// ---------- 日期 ----------

const nextDay = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/** 合併重疊或首尾相連的日期範圍。 */
export function mergeRanges(ranges) {
  const sorted = [...ranges].sort((x, y) => (x.from ?? "").localeCompare(y.from ?? ""));
  const out = [];
  for (const r of sorted) {
    const last = out.at(-1);
    if (last && (last.to == null || r.from == null || r.from <= nextDay(last.to))) {
      last.to = last.to == null || r.to == null ? null : last.to > r.to ? last.to : r.to;
    } else out.push({ from: r.from ?? null, to: r.to ?? null });
  }
  return out;
}

/** 整個學期的日期範圍：資料有列明就用它，否則取最常見的 from/to。 */
export function termRange(data) {
  if (data.range) return data.range;
  const count = new Map();
  for (const c of data.courses) for (const s of c.sections) for (const m of s.meetings) {
    if (m.from && m.to) count.set(`${m.from}|${m.to}`, (count.get(`${m.from}|${m.to}`) ?? 0) + 1);
  }
  const top = [...count].sort((x, y) => y[1] - x[1])[0];
  if (!top) return null;
  const [from, to] = top[0].split("|");
  return { from, to };
}

/** 合併後的日期範圍是否未能覆蓋整個學期。 */
export function isPartial(ranges, term) {
  if (!term) return false;
  return !ranges.some((r) => (r.from == null || r.from <= term.from) && (r.to == null || r.to >= term.to));
}

export function formatRange({ from, to }) {
  const md = (iso) => iso.split("-").slice(1).map(Number);
  if (!from && !to) return "整個學期";
  if (!from) return `至${md(to)[0]}月${md(to)[1]}日`;
  if (!to) return `${md(from)[0]}月${md(from)[1]}日起`;
  const [m1, d1] = md(from), [m2, d2] = md(to);
  if (from === to) return `${m1}月${d1}日`;
  return m1 === m2 ? `${m1}月${d1}–${d2}日` : `${m1}月${d1}日–${m2}月${d2}日`;
}
export const formatRanges = (ranges) => ranges.map(formatRange).join("、");

export const formatTime = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const formatSpan = (m) => `${formatTime(m.start)}–${formatTime(m.end)}`;

// ---------- 排版 ----------

/**
 * 把一個 section 的時段變成時間表上的格。
 * 同一星期同一時間只佔一格，日期和課室的差異記在 parts，免得同一 section 佔去多欄。
 */
export function sectionBlocks(section, term) {
  const blocks = new Map();
  for (const m of section.meetings) {
    if (m.day == null || m.start == null) continue;
    const key = `${m.day}-${m.start}-${m.end}`;
    if (!blocks.has(key)) blocks.set(key, { day: m.day, start: m.start, end: m.end, parts: [] });
    blocks.get(key).parts.push(m);
  }
  return [...blocks.values()].map((b) => {
    const ranges = mergeRanges(b.parts);
    return { ...b, ranges, partial: isPartial(ranges, term), rooms: [...new Set(b.parts.flatMap((p) => p.rooms))] };
  });
}

/**
 * 為同一日的格分配並排位置。時間有重疊的格會放在不同 lane，所以不會互相遮蓋。
 * 這裏不理會日期：日期不重疊的格不算撞堂，但在畫面上仍然佔同一位置。
 */
export function layoutDay(blocks) {
  const sorted = [...blocks].sort((a, b) => a.start - b.start || b.end - a.end || String(a.key).localeCompare(String(b.key)));
  const out = [];
  let cluster = [], laneEnds = [], clusterEnd = -1;
  const flush = () => { for (const p of cluster) out.push({ ...p, lanes: laneEnds.length }); cluster = []; laneEnds = []; };
  for (const b of sorted) {
    if (b.start >= clusterEnd) { flush(); clusterEnd = -1; }
    let lane = laneEnds.findIndex((end) => end <= b.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = b.end;
    clusterEnd = Math.max(clusterEnd, b.end);
    cluster.push({ ...b, lane });
  }
  flush();
  return out;
}

// ---------- 選課 ----------

/** 選定一個 section。同一科同一 type 只保留一個，舊的會被換走。 */
export function pickSection(selected, code, section) {
  const replaced = selected.find((s) => s.code === code && s.snap.type === section.type && s.crn !== section.crn) ?? null;
  const rest = selected.filter((s) => s !== replaced && s.crn !== section.crn);
  return { selected: [...rest, { code, crn: section.crn, snap: section }], replaced };
}

const groupName = (g) => (g === "main" ? "主組" : `組別 ${g}`);

/** 組別不同或漏選 type 的提示。只供提醒，不阻止選課。 */
export function courseWarnings(course, chosen) {
  if (!course || !chosen.length) return [];
  const out = [];
  // group 為 null 的 section 可以配任何組別
  const grouped = chosen.filter((s) => s.group != null);
  const groups = [...new Set(grouped.map((s) => s.group))];
  if (groups.length > 1) out.push(`組別不同：${grouped.map((s) => `${s.section} 屬${groupName(s.group)}`).join("，")}`);
  const have = new Set(chosen.map((s) => s.type));
  for (const type of new Set(course.sections.map((s) => s.type))) {
    if (have.has(type)) continue;
    const offering = [...new Set(course.sections.filter((s) => s.type === type).map((s) => s.group))];
    const inGroup = !groups.length || offering.some((g) => g == null || groups.includes(g));
    out.push(`未選 ${type}${inGroup ? "" : `（${groups.map(groupName).join("、")} 沒有，只有${offering.map(groupName).join("、")} 提供）`}`);
  }
  return out;
}

// ---------- 搜尋 ----------

/** 次序：編號完全相同、編號開頭、編號包含、名稱、導師、混合。空白的 query 只套用篩選。 */
export function searchCourses(courses, query, { level = null, ge = null, only = null } = {}) {
  const q = query.trim().toLowerCase();
  const compact = q.replace(/\s+/g, "");
  const tokens = q.split(/\s+/).filter(Boolean);
  const all = (text) => tokens.every((t) => text.includes(t));
  const out = [];
  for (const course of courses) {
    const sections = course.sections.filter((s) => (!level || s.levels.includes(level)) && (!ge || s.ge === ge) && (!only || only(s)));
    if (!sections.length) continue;
    if (!q) { out.push({ course, rank: 0, instructor: null }); continue; }
    const code = course.code.toLowerCase();
    const titles = [course.title, ...sections.map((s) => s.title)].join(" ").toLowerCase();
    const people = [...new Set(sections.flatMap((s) => s.meetings.flatMap((m) => m.instructors)))];
    const instructor = people.find((n) => all(n.toLowerCase())) ?? null;
    let rank;
    if (code === compact || sections.some((s) => s.crn === compact)) rank = 0;
    else if (code.startsWith(compact)) rank = 1;
    else if (code.includes(compact)) rank = 2;
    else if (all(titles)) rank = 3;
    else if (instructor) rank = 4;
    else if (all(`${code} ${titles} ${people.join(" ").toLowerCase()}`)) rank = 5;
    else continue;
    out.push({ course, rank, instructor: rank >= 4 ? instructor : null });
  }
  return out.sort((a, b) => a.rank - b.rank || a.course.code.localeCompare(b.course.code));
}

// ---------- 資料更新 ----------

const meetingLines = (s) => {
  const lines = s.meetings.filter((m) => m.day != null && m.start != null).map((m) => `${DAY_NAMES[m.day]} ${formatSpan(m)}（${formatRange(m)}）`);
  return lines.length ? [...new Set(lines)].sort().join("；") : "沒有固定時間";
};
const uniqueList = (s, key) => [...new Set(s.meetings.flatMap((m) => m[key]))].sort().join("、") || "TBA";

/** 比較同一 CRN 的新舊資料，回傳 [{ label, before, after }]。 */
export function diffSection(before, after) {
  const fields = [
    ["Section", (s) => s.section],
    ["類型", (s) => s.type ?? ""],
    ["名稱", (s) => s.title],
    ["時間", meetingLines],
    ["課室", (s) => uniqueList(s, "rooms")],
    ["導師", (s) => uniqueList(s, "instructors")],
    ["學分", (s) => String(s.credits ?? "未列明")],
  ];
  const out = fields.map(([label, get]) => ({ label, before: get(before), after: get(after) })).filter((f) => f.before !== f.after);
  // 課室或導師總名單不變，但調換了時段，上面看不出來
  const detail = (s) => JSON.stringify(s.meetings.map((m) => [m.day, m.start, m.end, m.from, m.to, [...m.rooms].sort(), [...m.instructors].sort()].join("|")).sort());
  if (!out.length && detail(before) !== detail(after)) out.push({ label: "時段安排", before: "各時段的課室或導師", after: "已調換，請查看詳情" });
  return out;
}

export function indexByCrn(data) {
  const map = new Map();
  for (const course of data.courses) for (const section of course.sections) map.set(section.crn, { course, section });
  return map;
}

/** 已選 section 和現時資料的差異。snap 是選定（或上次確認變動）時的內容。 */
export function diffPlan(plan, byCrn) {
  const out = [];
  const codes = new Set([...byCrn.values()].map((x) => x.course.code));
  for (const s of plan.selected) {
    const now = byCrn.get(s.crn);
    // 自行加入的科目本來就不在資料內；之後有正式 section 時才提示
    if (!now && s.snap.extra && !codes.has(s.code)) continue;
    if (!now || now.course.code !== s.code) out.push({ ...s, removed: true, fields: [] });
    else {
      const fields = diffSection(s.snap, now.section);
      if (fields.length) out.push({ ...s, removed: false, fields });
    }
  }
  return out;
}

export const termKey = (data) => data.term ?? data.termLabel ?? "unknown";

// ---------- 備份還原 ----------

const isMin = (n) => Number.isInteger(n) && n >= 0 && n <= 1440;
const isIso = (s) => s == null || /^\d{4}-\d\d-\d\d$/.test(s);
const strings = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === "string") : []);

function cleanSection(s) {
  if (!s || typeof s.crn !== "string" || typeof s.section !== "string" || !Array.isArray(s.meetings)) return null;
  const meetings = s.meetings
    .filter((m) => m && isIso(m.from) && isIso(m.to))
    .map((m) => {
      const ok = m.day >= 1 && m.day <= 7 && Number.isInteger(m.day) && isMin(m.start) && isMin(m.end) && m.start < m.end;
      return {
        day: ok ? m.day : null, start: ok ? m.start : null, end: ok ? m.end : null,
        rooms: strings(m.rooms), from: m.from ?? null, to: m.to ?? null, instructors: strings(m.instructors),
      };
    });
  return {
    ...s, title: String(s.title ?? ""), type: s.type == null ? null : String(s.type),
    group: s.group === null ? null : String(s.group ?? "main"), credits: Number.isFinite(s.credits) ? s.credits : null, meetings, levels: strings(s.levels), scheduled: meetings.some((m) => m.day != null),
  };
}

/** 檢查並整理一個時間表，缺少必要欄位的項目會被略去。完全不像時間表就回傳 null。 */
export function cleanPlan(p, newId) {
  if (!p || typeof p !== "object" || !Array.isArray(p.selected) || !Array.isArray(p.activities)) return null;
  const selected = [];
  for (const s of p.selected) {
    const snap = cleanSection(s?.snap);
    if (snap && typeof s.code === "string" && s.crn === snap.crn && !selected.some((x) => x.crn === s.crn)) selected.push({ code: s.code, crn: s.crn, snap });
  }
  const activities = p.activities
    .filter((a) => a && Number.isInteger(a.day) && a.day >= 1 && a.day <= 7 && isMin(a.start) && isMin(a.end) && a.start < a.end)
    .map((a) => ({ id: newId(), name: String(a.name ?? "").slice(0, 60) || "活動", day: a.day, start: a.start, end: a.end, hue: Number.isInteger(a.hue) ? Math.abs(a.hue) % 8 : 0,
      // 為沒有固定時間的 section 自選的時段；section 不在時間表內就當作普通活動
      ...(selected.some((s) => s.crn === a.crn && s.code === a.code) && { code: a.code, crn: a.crn }) }));
  const colors = {};
  for (const [code, i] of Object.entries(p.colors ?? {})) if (Number.isInteger(i)) colors[code] = Math.abs(i) % 8;
  return {
    // 舊版本稱為「方案」
    id: newId(), name: String(p.name ?? "").slice(0, 40).replace(/^方案(?= \d+( 副本)?$)/, "時間表") || "匯入的時間表",
    uni: String(p.uni ?? "cityu"), term: p.term == null ? "unknown" : String(p.term), termLabel: String(p.termLabel ?? ""), selected, activities, colors,
  };
}

export const EXPORT_KIND = "timetable-plans";

/** 讀取備份檔。格式不對就拋出可以直接顯示的錯誤。 */
export function readExport(text, newId) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error("檔案不是有效的 JSON。"); }
  if (raw?.kind !== EXPORT_KIND || !Array.isArray(raw.plans)) throw new Error("這不是由本網站產生的備份檔。");
  const plans = raw.plans.map((p) => cleanPlan(p, newId)).filter(Boolean);
  if (!plans.length) throw new Error("檔案內沒有可用的時間表。");
  return plans;
}
