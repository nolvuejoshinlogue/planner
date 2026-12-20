import { parseSchedule } from "./parse-schedule.mjs";
import {
  DAY_NAMES, BACHELOR, EXPORT_KIND, clashesBetween, findClashes, termRange, formatRanges, formatTime, formatSpan,
  sectionBlocks, layoutDay, pickSection, courseWarnings, searchCourses, diffPlan, indexByCrn, termKey, cleanPlan, readExport,
} from "./logic.mjs";
import {
  UNIVERSITIES, emptyData, CUHK_SOURCE, convertCuhk, parseHkmu, convertHkmuPdf, convertLuPdf, hkuTerms, convertHku, parseHkust, HKBU_SOURCE, convertHkbu,
  mergeCourses, CSV_TEMPLATE, parseCsv, isThesis, extraCourse, withExtras,
} from "./universities.mjs";
import { readXlsx } from "./xlsx.mjs";
import { recognise } from "./scan.mjs";
import { PAGE_W, PAGE_H, buildPdf } from "./pdf.mjs";

const $ = (id) => document.getElementById(id);
const STORE = "timetable.v1";
const HOUR = 54, SNAP = 10, HUES = 8;
const PAGE = 60;

/** 建立元素。文字一律經 textContent，資料內的符號不會變成 HTML。 */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else if (k === "data") Object.assign(node.dataset, v);
    else if (k === "style") Object.assign(node.style, v);
    else if (k in node && k !== "list") node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}
const button = (label, onclick, props = {}) => el("button", { type: "button", onclick, ...props }, label);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- 課程資料 ----------

const packed = JSON.parse($("packed-data").textContent);
/** 解開內建資料。沒有內建資料的院校回傳空白資料。 */
async function unpack(key) {
  if (!packed[key]) return emptyData();
  const bytes = Uint8Array.from(atob(packed[key]), (c) => c.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}
const extras = JSON.parse($("extra-data").textContent);
const EXTRA_NOTE = "Class Schedule 沒有列出這科，註冊方法請向學系查詢";
// data 是來源的原樣；catalog 另外加上論文科目，供搜尋和選課
// builtIn 是目前大學的內建資料
let data, builtIn, catalog, byCrn, byCode, term, hasIds;
const addExtras = (d) => (state.uni === "cityu" ? withExtras(d, extras, { level: BACHELOR, note: EXTRA_NOTE }) : d);
function useData(next) {
  data = next;
  catalog = addExtras(data);
  byCrn = indexByCrn(catalog);
  byCode = new Map(catalog.courses.map((c) => [c.code, c]));
  term = termRange(data);
  hasIds = data.courses.some((c) => c.sections.some(hasId));
  // 未有課程資料時建立的時間表，在第一次載入資料後歸入該學期
  if (data.courses.length) for (const p of state.plans) if (p.uni === state.uni && p.term === "unknown") Object.assign(p, { term: termKey(data), termLabel: data.termLabel ?? "" });
}
const uni = () => UNIVERSITIES[state.uni];
const hasId = (s) => !s.extra && !s.noCrn;
const goneText = (s) => (s.extra ? "已有正式 section" : "已取消");
const sectionName = (code, s) => (s.section ? `${code} ${s.section}` : code);

/** 更新後的課程資料超過 localStorage 的容量，所以放在 IndexedDB。 */
function idb(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("timetable", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("data");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("data", mode);
      const req = run(tx.objectStore("data"));
      tx.oncomplete = () => { db.close(); resolve(req.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}
const dataKey = (key = state.uni) => (key === "cityu" ? "imported" : `data:${key}`);
const loadImported = (key) => Promise.race([
  idb("readonly", (s) => s.get(dataKey(key))).catch(() => null),
  new Promise((r) => setTimeout(r, 2000, null)),
]);

const dateValue = (d) => Date.parse(d.pageDate ?? "") || 0;
function formatPageDate(text) {
  const t = Date.parse(text ?? "");
  if (!t) return text || "頁面沒有列明";
  const d = new Date(t);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

// ---------- 時間表 ----------

const ui = { query: "", level: BACHELOR, ge: "", thesis: false, focus: null, limit: PAGE };
let state = load();

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE));
    const plans = (raw?.plans ?? []).map((p) => {
      const clean = cleanPlan(p, newId);
      return clean && { ...clean, id: String(p.id ?? clean.id), uni: UNIVERSITIES[clean.uni] ? clean.uni : "other" };
    }).filter(Boolean);
    return { version: 1, uni: UNIVERSITIES[raw?.uni] ? raw.uni : "cityu", active: raw?.active ?? null, last: raw?.last ?? {}, plans };
  } catch { return { version: 1, uni: "cityu", active: null, last: {}, plans: [] }; }
}
function save() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); return true; }
  catch { return false; }
}
const emptyPlan = (name) => ({ id: newId(), name, uni: state.uni, term: termKey(data), termLabel: data.termLabel ?? "", selected: [], activities: [], colors: {} });
const termPlans = () => state.plans.filter((p) => p.uni === state.uni && p.term === termKey(data));
function freeName() {
  const names = new Set(termPlans().map((p) => p.name));
  let i = 1;
  while (names.has(`時間表 ${i}`)) i++;
  return `時間表 ${i}`;
}
function plan() {
  const list = termPlans();
  const found = list.find((p) => p.id === state.active) ?? list.find((p) => p.id === state.last[state.uni]) ?? list[0];
  if (found) { state.active = state.last[state.uni] = found.id; return found; }
  const fresh = emptyPlan("時間表 1");
  state.plans.push(fresh);
  state.active = state.last[state.uni] = fresh.id;
  return fresh;
}

/** 所有改動都經這裏：儲存、重畫，並在有 message 時提供復原。 */
function commit(change, message) {
  const before = structuredClone(state);
  change(plan());
  const saved = save();
  render();
  if (!saved) toast("瀏覽器未能儲存這次改動，請先備份時間表。");
  else if (message) toast(message, () => { state = before; save(); render(); });
  else hideToast();
}

/** 已選 section 在現時資料中的內容；已被取消的就用選定時的記錄。 */
function chosen(p) {
  return p.selected.map((s) => {
    const now = byCrn.get(s.crn);
    const alive = now?.course.code === s.code;
    const own = !now && s.snap.extra && !byCode.has(s.code);
    return { ...s, id: s.crn, section: alive ? now.section : s.snap, missing: !alive && !own };
  });
}
const sectionItem = (section) => ({ id: section.crn, meetings: section.meetings });
const slotsOf = (p, crn) => p.activities.filter((a) => a.crn === crn).sort((a, b) => a.day - b.day || a.start - b.start);
const activityItem = (a) => ({ id: `act:${a.id}`, meetings: [{ day: a.day, start: a.start, end: a.end, from: null, to: null }] });

function hueOf(p, code) {
  if (p.colors[code] != null) return p.colors[code];
  const used = Object.values(p.colors);
  for (let i = 0; i < HUES; i++) if (!used.includes(i)) return i;
  return used.length % HUES;
}
function tidyColors(p) {
  for (const code of Object.keys(p.colors)) if (!p.selected.some((s) => s.code === code)) delete p.colors[code];
}

function toggleSection(code, section) {
  const p = plan();
  const name = sectionName(code, section);
  if (p.selected.some((s) => s.crn === section.crn)) {
    commit((q) => { q.selected = q.selected.filter((s) => s.crn !== section.crn); q.activities = q.activities.filter((a) => a.crn !== section.crn); tidyColors(q); }, `已移除 ${name}`);
    return;
  }
  const { selected, replaced } = pickSection(p.selected, code, section);
  const add = (slots) => commit((q) => {
    q.colors[code] = hueOf(q, code);
    q.selected = selected;
    q.activities = [...q.activities.filter((a) => !replaced || a.crn !== replaced.crn), ...slots];
  }, replaced && `${code} 的 ${section.type} 由 ${replaced.snap.section} 換成 ${section.section}`);
  if (section.scheduled) add([]);
  else chooseTime(code, section, add, true);
}

/** 為沒有固定時間的 section 選時段。done 收到新時段；可以略過時收到空陣列。 */
function chooseTime(code, section, done, skippable = false) {
  const free = [1, 2, 3, 4, 5].find((day) => !view.items.some((i) => clashesBetween(activityItem({ id: "x", day, start: 840, end: 960 }), i).length));
  editActivity(null, { day: free ?? 1, start: 840, end: 960 }, { name: sectionName(code, section), code, crn: section.crn, done, skippable });
}
const addSlots = (slots) => commit((q) => { q.activities.push(...slots); });

// ---------- 提示和複製 ----------

let toastTimer;
function toast(message, undo) {
  clearTimeout(toastTimer);
  $("toast").replaceChildren(el("span", {}, message), ...(undo ? [button("復原", () => { hideToast(); undo(); })] : []));
  $("toast").hidden = false;
  toastTimer = setTimeout(hideToast, undo ? 8000 : 4500);
}
function hideToast() { clearTimeout(toastTimer); $("toast").hidden = true; }

async function copy(text, done) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    const box = el("textarea", { value: text, style: { position: "fixed", opacity: 0 } });
    document.body.append(box);
    box.select();
    ok = document.execCommand("copy");
    box.remove();
  }
  toast(ok ? done : `未能複製，請手動複製：${text.replace(/\n/g, " ")}`);
}
const copyCrn = (crn) => copy(crn, `已複製 ${uni().idName} ${crn}`);

function download(name, content, type = "application/json") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------- 畫面 ----------

/** section 的時間、課室和導師，每項一行。同一時段在不同日期用不同課室時，逐段列出。 */
function sectionLines(section) {
  const lines = [];
  for (const b of sectionBlocks(section, term)) {
    lines.push(`${DAY_NAMES[b.day]} ${formatSpan(b)}${b.partial ? `，只限 ${formatRanges(b.ranges)}` : ""}`);
    const byRoom = new Map();
    for (const p of b.parts) {
      const rooms = p.rooms.join("、") || "課室待定";
      byRoom.set(rooms, [...(byRoom.get(rooms) ?? []), p]);
    }
    for (const [rooms, parts] of byRoom) lines.push(byRoom.size > 1 ? `${formatRanges(parts)}：${rooms}` : rooms);
  }
  if (!lines.length) lines.push("沒有固定時間");
  const people = [...new Set(section.meetings.flatMap((m) => m.instructors))];
  if (people.length) lines.push(people.join("、"));
  if (section.note) lines.push(section.note);
  return lines;
}

/** 一個時間表的內容和撞堂。畫面和 PDF 共用。 */
function planModel(p) {
  const picked = chosen(p);
  // 已取消的 section 仍會顯示，但不計入撞堂和配對警告
  const items = [...picked.filter((s) => !s.missing).map((s) => ({ ...sectionItem(s.section), code: s.code, type: s.section.type })), ...p.activities.map((a) => {
    const own = a.crn && picked.find((s) => s.id === a.crn);
    return { ...activityItem(a), ...(own && { code: own.code, type: own.section.type }) };
  })];
  const names = new Map([...picked.map((s) => [s.id, sectionName(s.code, s.section)]), ...p.activities.map((a) => [`act:${a.id}`, a.name])]);
  return { p, picked, items, names, clashes: findClashes(items) };
}

let view; // 本次重畫共用的計算結果
function compute() {
  const model = planModel(plan());
  const { picked, items } = model;
  const focus = byCode.get(ui.focus) ?? null;
  const pickedCrns = new Set(picked.map((s) => s.crn));
  let sections = focus ? focus.sections.filter((s) => !ui.level || s.levels.includes(ui.level) || pickedCrns.has(s.crn)) : [];
  if (focus && !sections.length) sections = focus.sections;
  // 候選 section 只和選定後仍會保留的項目比較，同科同 type 的會被換走
  const candidateClashes = new Map(sections.filter((s) => !pickedCrns.has(s.crn)).map((s) => [
    s.crn, items.filter((i) => !(i.code === focus.code && i.type === s.type)).flatMap((i) => clashesBetween(sectionItem(s), i)),
  ]));
  view = { ...model, focus, sections, pickedCrns, candidateClashes };
}

function render() {
  const active = document.activeElement?.closest?.("[data-key]")?.dataset.key;
  compute();
  renderHeader();
  renderPlans();
  renderResults();
  renderGrid();
  renderChosen();
  if (active) document.querySelector(`[data-key="${CSS.escape(active)}"]`)?.focus({ preventScroll: true });
}

function renderHeader() {
  $("uni").value = uni().private ? "private" : state.uni;
  $("uni-private").hidden = !uni().private;
  if (uni().private) $("uni-private").value = state.uni;
  $("q").placeholder = `編號、名稱或導師${data.courses.length ? `，例如 ${byCode.has("SS1012") ? "SS1012" : data.courses[0].code}` : ""}`;
  $("asof").textContent = data.courses.length ? `${data.termLabel ?? "未知學期"}，資料日期：${formatPageDate(data.pageDate)}${data === builtIn && uni().notice ? `，${uni().notice}` : ""}` : "未有課程資料";
  $("restore-data").hidden = !packed[state.uni] || data === builtIn;
}

function renderPlans() {
  $("plans").replaceChildren(
    ...termPlans().map((p) => button(p.name, () => { if (p.id !== state.active) { state.active = p.id; save(); hideToast(); render(); } },
      { "aria-pressed": String(p === view.p), data: { key: `plan:${p.id}` } })),
    button("新增時間表", () => commit(() => { const p = emptyPlan(freeName()); state.plans.push(p); state.active = p.id; }), { data: { key: "plan:new" } }),
  );
}

// 搜尋結果

/** 候選 section 在畫面以外時，把時間表捲到第一個。只捲動時間表，不影響整頁。 */
function revealCandidates() {
  const box = $("grid-scroll"), view = box.getBoundingClientRect();
  const left = view.left + 48, head = view.top + 33;
  const rects = [...$("grid").querySelectorAll(".candidate")].map((n) => n.getBoundingClientRect());
  if (!rects.length || rects.some((r) => r.left >= left && r.right <= view.right && r.top >= head && r.top < view.bottom - 40)) return;
  box.scrollLeft += Math.min(...rects.map((r) => r.left)) - left - 8;
  box.scrollTop += Math.min(...rects.map((r) => r.top)) - head - 8;
}

function setFocus(code, scroll) {
  ui.focus = code;
  render();
  revealCandidates();
  if (scroll && code) $("results").querySelector(".course.open")?.scrollIntoView({ block: "start" });
}

function renderResults() {
  const hits = searchCourses(catalog.courses, ui.query, filters());
  const { focus } = view;
  const nodes = [];
  const clear = (label, code) => button(label, () => { ui.level = ui.ge = ""; ui.thesis = false; syncFilters(); code ? setFocus(code) : render(); });
  if (!data.courses.length) {
    nodes.push(el("div", { class: "hint" }, el("p", {}, `未有${uni().name}的課程資料。可以先匯入，或者直接輸入科目編號自行加入，再選上課時間。`), button("匯入課程資料", openDataDialog, { class: "primary" })));
  }
  if (focus && !hits.slice(0, ui.limit).some((h) => h.course === focus)) nodes.push(courseNode({ course: focus, instructor: null }));

  const exact = ui.query.replace(/\s+/g, "").toUpperCase();
  const hidden = byCode.get(exact);
  if (hidden && !hits.some((h) => h.course === hidden)) {
    nodes.push(el("div", { class: "hint" },
      el("p", {}, `${hidden.code} 不符合現時的篩選${hidden.sections[0].levels.length ? `（程度：${[...new Set(hidden.sections.flatMap((s) => s.levels))].join("、")}）` : ""}。`),
      clear("清除篩選並顯示", hidden.code)));
  } else if (!hits.length) {
    const more = searchCourses(catalog.courses, ui.query).length;
    const isCode = /^[A-Z]{2,7}\d[A-Z0-9]{2,6}$/.test(exact);
    nodes.push(el("div", { class: "hint" },
      (data.courses.length || ui.query) && el("p", {}, more ? `現時的篩選下沒有結果，清除篩選後有 ${more} 科。` : "找不到相符的科目。"),
      more > 0 && clear("清除篩選"),
      !more && isCode && button(`自行加入 ${exact}`, () => addCustomCourse(exact))));
  } else {
    nodes.push(el("p", { class: "type-head" }, `${hits.length} 科`), ...hits.slice(0, ui.limit).map(courseNode));
    if (hits.length > ui.limit) nodes.push(el("div", { class: "hint" }, button(`再顯示 ${Math.min(PAGE, hits.length - ui.limit)} 科`, () => { ui.limit += PAGE; render(); })));
  }
  $("results").replaceChildren(...nodes);
}

function courseNode({ course, instructor }) {
  const open = course === view.focus;
  const credits = Math.max(0, ...course.sections.map((s) => s.credits ?? 0));
  const ge = course.sections.find((s) => s.ge)?.ge;
  const listed = course.sections.filter((s) => !s.extra).length;
  const meta = [credits > 0 && `${credits} 學分`, listed ? `${listed} 個 section` : "沒有列出 section", ge && `GE：${ge}`, instructor && `導師：${instructor}`].filter(Boolean);
  return el("div", { class: `course h${hueOf(view.p, course.code)}${open ? " open" : ""}` },
    el("button", { type: "button", class: "course-head", "aria-expanded": String(open), data: { key: `course:${course.code}` }, onclick: () => setFocus(open ? null : course.code) },
      el("b", {}, course.code), el("span", { class: "title" }, course.title), el("span", { class: "meta" }, meta.join("，"))),
    open && sectionList(course));
}

function sectionList(course) {
  const groups = new Set(course.sections.map((s) => s.group)).size > 1;
  const types = [...new Set(view.sections.map((s) => s.type))];
  return el("div", { class: "course-sections" }, types.flatMap((type) => [
    el("p", { class: "type-head" }, type),
    ...view.sections.filter((s) => s.type === type).map((s) => {
      const on = view.pickedCrns.has(s.crn);
      return el("div", { class: "sec" },
        el("button", {
          type: "button", class: "sec-pick", "aria-pressed": String(on), data: { crn: s.crn, key: `sec:${s.crn}` }, onclick: () => toggleSection(course.code, s),
        },
          el("b", {}, s.section || "加入這科"),
          el("span", { class: "soft" }, `${[hasId(s) && `${uni().idName} ${s.crn}`, groups && s.group && (s.group === "main" ? "主組" : `組別 ${s.group}`)].filter(Boolean).join("，")} `),
          !on && view.candidateClashes.get(s.crn)?.length > 0 && el("span", { class: "tag" }, "撞堂"),
          s.title !== course.title && el("span", { class: "line" }, s.title),
          ...sectionLines(s).map((l) => el("span", { class: "line" }, l))),
        hasId(s) && button("複製", () => copyCrn(s.crn), { class: "text", title: `複製 ${uni().idName} ${s.crn}` }));
    }),
  ]));
}

// 時間表

/** 已選 section 和活動在時間表上的格。 */
function planBlocks(p, picked, clashes) {
  const own = (id) => clashes.filter((c) => c.a === id || c.b === id);
  return [
    ...picked.flatMap((s) => sectionCells(p, s.code, s.section, own(s.crn), { on: true, missing: s.missing })),
    ...p.activities.map((a) => {
      const id = `act:${a.id}`;
      return { kind: "activity", key: id, activity: a, day: a.day, start: a.start, end: a.end, hue: a.crn ? hueOf(p, a.code) : a.hue, clash: hits(own(id), a) };
    }),
  ];
}
const sectionCells = (p, code, section, clashes, extra) => sectionBlocks(section, term).map((b) => (
  { ...b, kind: "section", key: `${code} ${section.section} ${section.crn}`, code, section, hue: hueOf(p, code), clash: hits(clashes, b), ...extra }));
function gridBlocks() {
  const { p, picked, focus, sections, pickedCrns, candidateClashes, clashes } = view;
  const candidates = sections.filter((s) => !pickedCrns.has(s.crn));
  return [...planBlocks(p, picked, clashes), ...candidates.flatMap((s) => sectionCells(p, focus.code, s, candidateClashes.get(s.crn), { on: false, missing: false }))];
}
const hits = (clashes, b) => clashes.some((c) => c.day === b.day && c.start < b.end && b.start < c.end);

let gridStart = 480, gridEnd = 1380;
function renderGrid() {
  const blocks = gridBlocks();
  gridStart = Math.min(480, ...blocks.map((b) => Math.floor(b.start / 60) * 60));
  gridEnd = Math.max(1380, ...blocks.map((b) => Math.ceil(b.end / 60) * 60));
  const days = blocks.some((b) => b.day === 7) ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6];
  const height = `${((gridEnd - gridStart) / 60) * HOUR}px`;
  const heads = [el("div", { class: "corner" })], bodies = [], columns = ["48px"];
  let minWidth = 48;

  const hours = el("div", { class: "hours", style: { height } });
  for (let t = gridStart; t < gridEnd; t += 60) hours.append(el("span", { style: { top: `${((t - gridStart) / 60) * HOUR}px` } }, formatTime(t)));
  bodies.push(hours);

  for (const day of days) {
    const placed = layoutDay(blocks.filter((b) => b.day === day));
    const lanes = Math.max(1, ...placed.map((b) => b.lanes));
    // 並排越多，該日的欄越闊；放不下就橫向捲動
    const width = Math.max(92, lanes * 68);
    minWidth += width;
    columns.push(`minmax(${width}px, ${1 + (lanes - 1) * 0.5}fr)`);
    heads.push(el("div", { class: "day-name" }, el("span", {}, DAY_NAMES[day])));
    bodies.push(el("div", { class: "day", data: { day }, style: { height } }, placed.map(blockNode)));
  }
  $("grid").style.setProperty("--hour", `${HOUR}px`);
  $("grid").style.gridTemplateColumns = columns.join(" ");
  $("grid").style.minWidth = `max(100%, ${minWidth}px)`;
  $("grid").replaceChildren(...heads, ...bodies);
  renderPreviewBar(blocks);
  renderUnscheduled();
}

const top = (t) => `${((t - gridStart) / 60) * HOUR}px`;
const tall = (b) => `${((b.end - b.start) / 60) * HOUR - 1}px`;

/** 「Mong Man Wai Building 3420」→ 先寫房號，格子太小時仍然看得到。 */
function roomParts(room) {
  const m = room.match(/^(.*?\D)\s+((?:LT|[A-Z]*\d|[A-Z]+-)\S*(?:\s+[A-Z])?)$/);
  return m ? [m[2], m[1]] : [room, ""];
}
function roomNode(room) {
  const [number, building] = roomParts(room);
  return el("span", { class: "where" }, ...(building ? [el("strong", {}, number), ` ${building}`] : [room]));
}

function blockNode(b) {
  const style = { top: top(b.start), height: tall(b), left: `calc(${(b.lane / b.lanes) * 100}% + 1px)`, width: `calc(${100 / b.lanes}% - 2px)` };
  const tag = b.clash && el("span", { class: "tag" }, "撞堂");
  if (b.kind === "activity") {
    const a = b.activity;
    return el("button", {
      type: "button", class: `block activity h${b.hue}${b.clash ? " clash" : ""}`, style, data: { key: b.key, activity: a.id },
      title: `${a.name}${a.crn ? "（自選時段）" : ""}\n${DAY_NAMES[a.day]} ${formatSpan(a)}\n拖拉可移動，拖拉底邊可改長度，按一下可修改`,
    }, el("b", {}, a.name), tag, el("span", {}, formatSpan(a)), el("span", { class: "resize" }));
  }
  const { section: s, code } = b;
  const dates = b.partial && (b.ranges.length > 2 ? `${formatRanges(b.ranges.slice(0, 2))} 等 ${b.ranges.length} 段` : formatRanges(b.ranges));
  return el("button", {
    type: "button", "aria-pressed": String(b.on), style, data: { crn: s.crn, key: `block:${s.crn}:${b.day}:${b.start}` },
    class: `block h${b.hue} ${b.on ? "on" : "candidate"}${b.clash ? " clash" : ""}${b.missing ? " gone" : ""}${b.end - b.start < 60 ? " short" : ""}`,
    title: [`${code} ${s.section}${hasId(s) ? `（${uni().idName} ${s.crn}）` : ""}`, s.title, s.type, ...sectionLines(s)].join("\n"),
    // 未在預覽的已選科目，第一下先顯示該科所有 section，避免誤刪
    onclick: () => (b.on && view.focus?.code !== code && byCode.has(code) ? setFocus(code, true) : toggleSection(code, s)),
  },
    el("b", {}, b.on ? `${code} ${s.section}` : s.section), tag,
    b.missing && el("span", {}, "已取消"),
    dates && el("span", { class: "dates" }, `只限 ${dates}`),
    b.rooms.length ? b.rooms.map(roomNode) : el("span", { class: "where" }, "課室待定"));
}

function renderPreviewBar(blocks) {
  const { focus, sections, p } = view;
  const bar = $("preview-bar");
  bar.hidden = false;
  if (focus) {
    bar.replaceChildren(
      el("p", {}, el("span", { class: `swatch h${hueOf(p, focus.code)}` }), el("b", {}, focus.code), `${sections.every((s) => s.extra) ? " 沒有列出時間，在左邊按「加入這科」就可以自選時段。" : ` 有 ${sections.length} 個 section，按一下選定，再按一下取消。`}`),
      button("收起未選的 section", () => setFocus(null), { data: { key: "close-preview" } }));
  } else {
    bar.replaceChildren(el("p", { class: "soft" }, blocks.length
      ? "按已選的 section 可查看該科其他 section。在空白位置拖拉可以加活動。"
      : "在左邊輸入科目編號，該科所有 section 會顯示在這裏。在空白位置拖拉可以加活動。"));
  }
}

function renderUnscheduled() {
  const { picked, focus, sections, pickedCrns, p } = view;
  const list = [
    ...picked.filter((s) => !s.section.scheduled && !slotsOf(p, s.crn).length).map((s) => ({ code: s.code, section: s.section, on: true })),
    ...sections.filter((s) => !s.scheduled && !pickedCrns.has(s.crn)).map((section) => ({ code: focus.code, section, on: false })),
  ];
  $("unscheduled").hidden = !list.length;
  $("unscheduled").replaceChildren(el("h2", {}, "沒有固定時間"), el("div", { class: "chips" }, list.map(({ code, section: s, on }) =>
    el("button", {
      type: "button", class: `chip h${hueOf(p, code)}`, "aria-pressed": String(on), data: { crn: s.crn, key: `chip:${s.crn}` },
      title: sectionLines(s).join("\n"), onclick: () => (on ? chooseTime(code, s, addSlots) : toggleSection(code, s)),
    }, el("b", {}, sectionName(code, s)), ` ${s.extra ? s.title : s.type}${on ? "，按此選時間" : ""}`))));
}

// 已選

function renderChosen() {
  const { p, picked, clashes, names } = view;
  const live = picked.filter((s) => !s.missing), ids = live.filter((s) => hasId(s.section));
  const credits = live.reduce((sum, s) => sum + (s.section.credits ?? 0), 0);
  const nodes = [
    el("div", { class: "chosen-head" },
      el("h2", {}, picked.length ? `已選 ${new Set(picked.map((s) => s.code)).size} 科${picked.some((s) => s.section.credits != null) ? `，${credits} 學分` : ""}` : "已選 section"),
      button(`複製全部 ${uni().idName}`, () => copy(ids.map((s) => s.crn).join("\n"), `已複製 ${ids.length} 個 ${uni().idName}`), { disabled: !ids.length, hidden: !hasIds, data: { key: "copy-all" } })),
  ];
  const changes = diffPlan(p, byCrn);
  const updates = changes.filter((c) => !c.removed);
  if (changes.length) {
    nodes.push(el("div", { class: "notice note" },
      el("h3", {}, `${changes.length} 個已選 section 和選定時不同`),
      el("ul", {}, changes.map((c) => el("li", {}, `${sectionName(c.code, c.snap)}：${c.removed ? (c.snap.extra ? "已有正式 section，請重新選擇" : "資料中已找不到") : `${c.fields.map((f) => f.label).join("、")}有變`}`))),
      button("查看詳情", () => openDialog([el("h2", {}, "已選 section 的變動"), changeList(changes)], [closeButton("關閉"), updates.length > 0 && button("標為已看", () => {
        $("dialog").close();
        commit((q) => { for (const s of q.selected) if (updates.some((u) => u.crn === s.crn)) s.snap = byCrn.get(s.crn).section; }, "已記錄最新內容");
      }, { class: "primary" })], "wide"))));
  }
  if (clashes.length) {
    nodes.push(el("div", { class: "notice alert" }, el("h3", {}, `${clashes.length} 項撞堂`), el("ul", {}, clashes.map((c) => {
      const all = c.ranges.every((r) => !r.from && !r.to) || (term && c.ranges.some((r) => (!r.from || r.from <= term.from) && (!r.to || r.to >= term.to)));
      return el("li", {}, `${names.get(c.a)} 和 ${names.get(c.b)}：${DAY_NAMES[c.day]} ${formatSpan(c)}${all ? "" : `，${formatRanges(c.ranges)}`}`);
    }))));
  }
  if (!picked.length) nodes.push(el("p", { class: "empty" }, `選定的 section${hasIds ? ` 和 ${uni().idName} ` : ""}會列在這裏。`));
  for (const code of [...new Set(picked.map((s) => s.code))].sort()) {
    const mine = picked.filter((s) => s.code === code);
    const course = byCode.get(code);
    nodes.push(el("section", { class: `picked h${hueOf(p, code)}` },
      el("button", { type: "button", class: "picked-head", disabled: !course, data: { key: `picked:${code}` }, onclick: () => setFocus(code, true) },
        el("span", { class: "swatch" }), el("span", {}, el("b", {}, code), ` ${course?.title ?? mine[0].snap.title}`)),
      mine.flatMap((s) => [el("div", { class: "row" },
        el("span", { class: "name" }, `${s.section.section} ${s.section.type ?? ""}${s.missing ? `（${goneText(s.section)}）` : ""} `, hasId(s.section) && el("span", { class: "crn" }, s.crn)),
        hasId(s.section) && button("複製", () => copyCrn(s.crn), { class: "text", title: `複製 ${uni().idName} ${s.crn}` }),
        button("移除", () => toggleSection(code, s.section), { class: "text", title: `移除 ${sectionName(code, s.section)}` })),
        !s.section.scheduled && !s.missing && el("div", { class: "slots" },
          slotsOf(p, s.crn).map((a) => button(`${DAY_NAMES[a.day]} ${formatSpan(a)}`, () => editActivity(a), { class: "text", title: "修改時段", data: { key: `slot:${a.id}` } })),
          button(slotsOf(p, s.crn).length ? "加時段" : "選時間", () => chooseTime(code, s.section, addSlots), { class: "text", data: { key: `slot-add:${s.crn}` } }))].filter(Boolean)),
      courseWarnings(course, mine.filter((s) => !s.missing).map((s) => s.section)).map((w) => el("p", { class: "warn" }, w))));
  }
  $("chosen").replaceChildren(...nodes);
}

// 滑鼠移到列表或時間表時，標示同一 section 的其他格
for (const [on, off] of [["pointerover", "pointerout"], ["focusin", "focusout"]]) {
  const mark = (add) => (e) => {
    const crn = e.target.closest?.("[data-crn]")?.dataset.crn;
    if (crn) document.querySelectorAll(`[data-crn="${CSS.escape(crn)}"]`).forEach((n) => n.classList.toggle("linked", add));
  };
  document.addEventListener(on, mark(true));
  document.addEventListener(off, mark(false));
}

// ---------- 拖拉 ----------

let dragged = false;
$("grid").addEventListener("click", (e) => {
  const node = e.target.closest("[data-activity]");
  if (!node) return;
  if (dragged) { dragged = false; return; }
  editActivity(plan().activities.find((a) => a.id === node.dataset.activity));
});

$("grid").addEventListener("pointerdown", (e) => {
  dragged = false;
  if (e.button !== 0) return;
  const node = e.target.closest("[data-activity]");
  const body = e.target.closest(".day");
  // 觸控時空白位置留給捲動，只有滑鼠可以拖出新活動
  if (!node && (e.target !== body || !body || e.pointerType !== "mouse")) return;
  if (!node) e.preventDefault();

  const source = node && plan().activities.find((a) => a.id === node.dataset.activity);
  const mode = !node ? "create" : e.target.classList.contains("resize") ? "resize" : "move";
  const minuteAt = (y) => gridStart + ((y - body.getBoundingClientRect().top) / HOUR) * 60;
  const snap = (t) => Math.round(t / SNAP) * SNAP;
  const clamp = (t, lo, hi) => Math.min(hi, Math.max(lo, t));
  const last = Math.min(gridEnd, 1430);
  const origin = { x: e.clientX, y: e.clientY, minute: minuteAt(e.clientY) };
  const grab = source ? origin.minute - source.start : 0;
  const scroller = $("grid-scroll");
  let next = null, ghost = null;

  const move = (ev) => {
    if (!ghost && Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) < 5) return;
    const box = scroller.getBoundingClientRect();
    if (ev.clientY > box.bottom - 28) scroller.scrollTop += 10; else if (ev.clientY < box.top + 50) scroller.scrollTop -= 10;
    if (ev.clientX > box.right - 24) scroller.scrollLeft += 10; else if (ev.clientX < box.left + 60) scroller.scrollLeft -= 10;

    const minute = minuteAt(ev.clientY);
    if (mode === "move") {
      const length = source.end - source.start;
      const start = clamp(snap(minute - grab), gridStart, last - length);
      const over = [...$("grid").querySelectorAll(".day")].find((d) => { const r = d.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX < r.right; });
      next = { day: over ? +over.dataset.day : next?.day ?? source.day, start, end: start + length };
    } else if (mode === "resize") {
      next = { day: source.day, start: source.start, end: clamp(snap(minute), source.start + SNAP, last) };
    } else {
      const a = clamp(snap(origin.minute), gridStart, last), b = clamp(snap(minute), gridStart, last);
      next = { day: +body.dataset.day, start: Math.min(a, b), end: Math.max(a, b) };
    }
    if (!ghost) {
      ghost = el("div", { class: `block activity ghost h${source?.hue ?? 0}` });
      node?.classList.add("moving");
      document.body.classList.add("dragging");
    }
    const self = source ? `act:${source.id}` : "new";
    const clash = next.end > next.start && view.items.some((i) => i.id !== self && clashesBetween(activityItem({ id: "x", ...next }), i).length);
    ghost.classList.toggle("clash", clash);
    ghost.replaceChildren(el("b", {}, source?.name ?? "新活動"), el("span", {}, formatSpan(next)), ...(clash ? [el("span", { class: "tag" }, "撞堂")] : []));
    Object.assign(ghost.style, { top: top(next.start), height: tall(next), left: "1px", width: "calc(100% - 2px)" });
    const column = $("grid").querySelector(`.day[data-day="${next.day}"]`);
    if (ghost.parentNode !== column) column.append(ghost);
  };
  const finish = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    ghost?.remove();
    node?.classList.remove("moving");
    document.body.classList.remove("dragging");
  };
  const cancel = () => { dragged = !!ghost; finish(); };
  const key = (ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); } };
  const up = () => {
    const moved = ghost && next;
    finish();
    if (!moved) return;
    dragged = true;
    if (mode === "create") { if (next.end - next.start >= 20) editActivity(null, next); return; }
    if (next.day === source.day && next.start === source.start && next.end === source.end) return;
    commit((p) => Object.assign(p.activities.find((a) => a.id === source.id), next), `${source.name} 改為${DAY_NAMES[next.day]} ${formatSpan(next)}`);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
});

// ---------- 對話框 ----------

const closeButton = (label = "取消") => button(label, () => $("dialog").close());
function openDialog(content, actions, size = "", onsubmit = null) {
  const form = el("form", { method: "dialog", onsubmit: (e) => { e.preventDefault(); onsubmit?.(form); } },
    ...content, el("div", { class: "dialog-actions" }, ...actions.filter(Boolean)));
  $("dialog").className = size;
  $("dialog").replaceChildren(form);
  if (!$("dialog").open) $("dialog").showModal();
  return form;
}

/** 加入或修改活動。link 是自選時段所屬的 section，這類時段用科目的名稱和顏色。 */
function editActivity(activity, preset = { day: 1, start: 1080, end: 1200 }, link = activity?.crn ? activity : null) {
  const a = activity ?? { name: "", hue: plan().activities.length % HUES, ...preset };
  const error = el("p", { class: "error", role: "alert", hidden: true });
  const toMin = (v) => { const m = /^(\d\d):(\d\d)/.exec(v); return m ? +m[1] * 60 + +m[2] : NaN; };
  const form = openDialog([
    el("h2", {}, link ? `${activity ? "修改" : "選擇"} ${link.name} 的時間` : activity ? "修改活動" : "加活動"),
    link ? !activity && el("p", { class: "soft" }, "來源沒有列出時間。加入後可以在時間表拖拉調整。") : el("div", { class: "field" }, el("label", { htmlFor: "act-name" }, "名稱"), el("input", { type: "text", id: "act-name", name: "name", value: a.name, maxLength: 60, placeholder: "例如：兼職、校隊練習" })),
    el("fieldset", { class: "field" }, el("legend", {}, activity ? "星期" : "星期（可選多日）"),
      el("div", { class: "options" }, DAY_NAMES.slice(1).map((name, i) => el("label", {},
        el("input", { type: activity ? "radio" : "checkbox", name: "day", value: String(i + 1), checked: i + 1 === a.day, "aria-label": name }), el("span", {}, name.slice(2)))))),
    el("div", { class: "field" }, el("label", { htmlFor: "act-start" }, "時間"), el("div", { class: "times" },
      el("input", { type: "time", id: "act-start", name: "start", value: formatTime(a.start), required: true }), "至",
      el("input", { type: "time", name: "end", value: formatTime(Math.min(a.end, 1439)), required: true, "aria-label": "完結時間" }))),
    !link && el("fieldset", { class: "field" }, el("legend", {}, "顏色"),
      el("div", { class: "options colours" }, ["藍", "綠", "紫", "啡", "青", "橄欖綠", "粉紅", "靛藍"].map((name, i) => el("label", { class: `h${i}`, title: name },
        el("input", { type: "radio", name: "hue", value: String(i), checked: i === a.hue, "aria-label": name }), el("span", {}))))),
    error,
  ].filter(Boolean), [
    link?.skippable && button("暫不定時間", () => { $("dialog").close(); link.done([]); }, { class: "aside" }),
    activity && button("刪除", () => { $("dialog").close(); commit((p) => { p.activities = p.activities.filter((x) => x.id !== activity.id); }, `已刪除 ${activity.name}${link ? " 的時段" : ""}`); }, { class: "left" }),
    closeButton(),
    el("button", { type: "submit", class: "primary" }, activity ? "儲存" : "加入"),
  ], "", (f) => {
    const values = new FormData(f);
    const days = values.getAll("day").map(Number);
    const next = { name: link ? link.name : values.get("name").trim() || "活動", start: toMin(values.get("start")), end: toMin(values.get("end")), hue: link ? 0 : +values.get("hue"), ...(link && { code: link.code, crn: link.crn }) };
    const problem = !days.length ? "請選擇最少一日。" : !(next.end > next.start) ? "完結時間要遲於開始時間。" : null;
    if (problem) { error.textContent = problem; error.hidden = false; return; }
    $("dialog").close();
    if (link && !activity) { link.done(days.map((day) => ({ id: newId(), ...next, day }))); return; }
    commit((p) => {
      if (activity) Object.assign(p.activities.find((x) => x.id === activity.id), next, { day: days[0] });
      else for (const day of days) p.activities.push({ id: newId(), ...next, day });
    });
  });
  form.querySelector(link ? "input:checked" : "#act-name").focus();
}

function changeList(changes) {
  return el("ul", { class: "changes" }, changes.map((c) => el("li", {}, el("b", {}, sectionName(c.code, c.snap)), hasId(c.snap) && ` ${uni().idName} ${c.crn}`,
    c.removed ? el("span", { class: "field-change" }, c.snap.extra ? "新資料已有這科的正式 section，請重新選擇。" : "新資料中已找不到這個 section。")
      : c.fields.map((f) => el("span", { class: "field-change" }, `${f.label}：`, el("del", {}, f.before), " → ", el("ins", {}, f.after))))));
}

// ---------- 時間表選項 ----------

function toggleMenu(open) {
  $("plan-menu").hidden = !open;
  $("plan-menu-button").setAttribute("aria-expanded", String(open));
}
$("plan-menu-button").addEventListener("click", () => toggleMenu($("plan-menu").hidden));
document.addEventListener("pointerdown", (e) => { if (!e.target.closest(".menu-wrap")) toggleMenu(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("plan-menu").hidden) { toggleMenu(false); $("plan-menu-button").focus(); } });

const safeName = (name) => name.replace(/[\\/:*?"<>|]/g, "_");
function backup() {
  download(`時間表備份 ${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ kind: EXPORT_KIND, version: 1, exportedAt: new Date().toISOString(), plans: state.plans }, null, 2));
  toast(`已備份 ${state.plans.length} 個時間表`);
}
const actions = {
  rename() {
    const p = plan();
    const form = openDialog([el("h2", {}, "時間表改名"), el("div", { class: "field" }, el("label", { htmlFor: "plan-name" }, "名稱"), el("input", { type: "text", id: "plan-name", name: "name", value: p.name, maxLength: 40, required: true }))],
      [closeButton(), el("button", { type: "submit", class: "primary" }, "儲存")], "", (f) => {
        const name = new FormData(f).get("name").trim();
        if (!name) return;
        $("dialog").close();
        commit((q) => { q.name = name; });
      });
    form.querySelector("input").select();
  },
  duplicate() {
    commit((p) => {
      const twin = { ...structuredClone(p), id: newId(), name: `${p.name} 副本`.slice(0, 40) };
      twin.activities.forEach((a) => { a.id = newId(); });
      state.plans.push(twin);
      state.active = twin.id;
    }, "已複製時間表");
  },
  delete() {
    const { name } = plan();
    commit((p) => { state.plans = state.plans.filter((x) => x !== p); state.active = null; }, `已刪除 ${name}`);
  },
  "pdf-one": () => exportPdf([plan()], plan().name),
  "pdf-all": () => exportPdf(termPlans(), "所有時間表"),
  backup,
  restore: () => $("plan-file").click(),
};
$("plan-menu").addEventListener("click", (e) => {
  const act = e.target.dataset.act;
  if (!act) return;
  toggleMenu(false);
  actions[act]();
});

async function readFile(input) {
  const file = input.files[0];
  input.value = "";
  return file ? file.text() : null;
}
const showError = (title, message) => openDialog([el("h2", {}, title), el("p", {}, message)], [closeButton("關閉")]);

$("plan-file").addEventListener("change", async (e) => {
  try {
    const text = await readFile(e.target);
    if (text == null) return;
    const plans = readExport(text, newId);
    const taken = new Set(state.plans.map((p) => p.name));
    for (const p of plans) {
      const name = p.name;
      for (let i = 2; taken.has(p.name); i++) p.name = `${name}（${i}）`;
      taken.add(p.name);
    }
    const here = plans.filter((p) => p.uni === state.uni && p.term === termKey(data));
    const away = plans.length - here.length;
    commit(() => { state.plans.push(...plans); if (here.length) state.active = here[0].id; },
      `已還原 ${plans.length} 個時間表${away ? `，其中 ${away} 個屬於其他大學或學期，切換後才會顯示` : ""}`);
  } catch (err) { showError("未能還原備份", err.message); }
});

// ---------- 更新課程資料 ----------

let switching = 0;
/** 切換大學：先用瀏覽器內儲存的資料，沒有的話用內建資料。 */
async function switchUni(key) {
  const turn = ++switching;
  const [imported, own] = await Promise.all([loadImported(key), unpack(key)]);
  if (turn !== switching) return;
  state.uni = key;
  builtIn = own;
  // 同一學期就用日期較新的一份，例如重新打包了更新的資料。importedAt 是加入各校內建資料之後才有的記錄
  const otherTerm = imported && termKey(imported) !== termKey(own) && (key === "cityu" || imported.importedAt);
  const useImported = imported?.courses?.length && (!own.courses.length || otherTerm || dateValue(imported) >= dateValue(own));
  Object.assign(ui, { query: "", focus: null, limit: PAGE, ge: "", thesis: false, level: UNIVERSITIES[key].level ?? "" });
  $("q").value = "";
  hideToast();
  useData(useImported ? imported : own);
  resetFind();
  save();
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const link = (href, label) => el("a", { href, target: "_blank", rel: "noreferrer" }, label);

$("import-html").addEventListener("click", openDataDialog);
function openDataDialog() {
  const pick = (accept, multiple) => () => { Object.assign($("data-file"), { accept, multiple }); $("data-file").click(); };
  const page = pick(".html,.htm,text/html", ["hkmu", "hkust"].includes(state.uni)), pdf = pick(".pdf,application/pdf", false), csv = pick(".csv,text/csv", false);
  const choose = (label, onclick) => button(label, onclick, { class: "primary" });
  const guides = {
    cityu: () => [el("p", {}, "在 AIMS 開啟 Class Schedule Listing，列出所需學科，然後另存為 HTML 檔。"), el("div", { class: "dialog-tools" }, button("選擇 HTML 檔", page, { class: "primary" }))],
    cuhk: cuhkGuide,
    hkbu: hkbuGuide,
    hku: () => [el("p", {}, "登入 HKU Portal，在 Timetables 下載 Class Timetable（.xlsx），然後在這裏選擇。"), el("div", { class: "dialog-tools" }, choose("選擇 .xlsx 檔", pick(".xlsx", false)))],
    hkust: () => [
      el("p", {}, "開啟 ", link("https://w5.ab.ust.hk/wcq/cgi-bin/", "Class Schedule & Quota"), "，選擇學期和學科，把頁面另存為 HTML。每個學科一個檔案，可以一次選取多個，會累積在同一學期。"),
      el("div", { class: "dialog-tools" }, choose("選擇 HTML 檔", page))],
    polyu: () => [el("p", {}, "Subject Search 沒有下載功能。要更新整份資料，可以在電腦執行專案內的 tools/fetch-polyu.mjs，再重新建置。")],
    eduhk: () => [el("p", {}, "輸入科目編號就可以自行加入，再選上課時間。要一次加入多科，可以用下面的表格。")],
    lu: () => [el("p", {}, "在", link("https://www.ln.edu.hk/reg/undergraduate-programmes/course-registration", "教務處的 Course Registration 頁面"), "下載該學期的開課表（PDF），然後在這裏選擇。"), el("div", { class: "dialog-tools" }, choose("選擇 PDF 檔", pdf))],
    hkmu: () => [
      el("p", {}, "有全校的 Class Schedule for All Courses（PDF）可以直接匯入。"),
      el("div", { class: "dialog-tools" }, choose("選擇 PDF 檔", pdf)),
      el("p", {}, "或者逐科開啟上課時間頁面，另存為 HTML，再一次選取多個檔案。這種頁面有科目名稱和課堂編號。把網址中的 MGT、8020BCF 換成你的科目，W_STRM 是學期代號，2604 是 2026 Autumn。"),
      el("p", {}, link("https://student.intranet.hkmu.edu.hk/ers/OUDL_ONR_CLS.jsp?lang=eng&env=S90PRD&W_STRM=2604&W_SUBJECT=MGT&W_CATALOG_NBR=8020BCF&W_CLASS_SECTION=T01", "開啟 MGT 8020BCF 的例子")),
      el("p", { class: "soft" }, "頁面屬暫定版本，最後以 MyHKMU 為準。"),
      el("div", { class: "dialog-tools" }, button("選擇 HTML 檔", page))],
    other: () => [el("p", {}, "用 CSV 匯入任何大學的課程表。下載範本，每行填一個上課時段，用 Excel 或 Numbers 另存為 CSV。")],
  };
  openDialog([
    el("h2", {}, `${uni().name}的課程資料`),
    (uni().from || uni().gap) && el("p", { class: "notice" }, uni().from && "內建資料來源：", uni().from && (uni().from[1] ? link(uni().from[1], uni().from[0]) : uni().from[0]), uni().from && "。", uni().gap),
    uni().from && el("h3", {}, "更新"), ...guides[state.uni](),
    el("div", { class: "dialog-tools" }, el("span", { class: "soft" }, packed[state.uni] ? "或者用表格加入個別科目：" : ""),
      button("匯入 CSV", csv, { class: packed[state.uni] ? "" : "primary" }), button("下載 CSV 範本", () => download("課程資料範本.csv", CSV_TEMPLATE, "text/csv"))),
  ].filter(Boolean), [closeButton("關閉")], "wide");
}

$("data-file").addEventListener("change", async (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  if (!files.length) return;
  let next;
  try {
    if (/\.csv$/i.test(files[0].name)) {
      const text = await files[0].text();
      askTerm((label) => { try {
        const list = parseCsv(text, label, today());
        // 有內建課表的大學，CSV 只補上或改寫個別科目
        confirmUpdate(packed[state.uni] && label === data.termLabel ? mergeCourses(data, { ...list, term: data.term }) : list);
      } catch (err) { showError("未能讀取 CSV", err.message); } });
      return;
    }
    if (/\.xlsx$/i.test(files[0].name)) {
      toast("正在讀取檔案…");
      const rows = await readXlsx(await files[0].arrayBuffer()), terms = hkuTerms(rows), d = new Date(files[0].lastModified);
      const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      hideToast();
      chooseTerm(terms, (name) => confirmUpdate(convertHku(rows, name, date)));
      return;
    }
    if (/\.pdf$/i.test(files[0].name)) {
      toast("正在讀取 PDF…");
      const doc = await openPdf(files[0]), pages = [];
      for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items.filter((t) => t.str.trim()).map((t) => ({ x: t.transform[4], y: t.transform[5], str: t.str })));
      const made = /^D:(\d{4})(\d\d)(\d\d)/.exec((await doc.getMetadata()).info?.CreationDate ?? "");
      hideToast();
      confirmUpdate((state.uni === "lu" ? convertLuPdf : convertHkmuPdf)(pages, made ? made.slice(1).join("-") : today()));
      return;
    }
    if (state.uni === "hkmu" || state.uni === "hkust") {
      const parse = state.uni === "hkmu" ? parseHkmu : parseHkust;
      next = data;
      const warnings = [];
      for (const file of files) {
        let one;
        try { one = parse(await file.text(), today()); } catch (err) { warnings.push({ where: file.name, message: err.message }); continue; }
        warnings.push(...one.warnings);
        next = mergeCourses(next, one);
      }
      if (next === data) throw new Error(warnings.map((w) => `${w.where}：${w.message}`).join("\n"));
      next = { ...next, warnings };
    } else {
      next = parseSchedule(await files[0].text());
      if (!next.courses.length) throw new Error("頁面內沒有可以讀取的 section。");
      // 另存的頁面可能沒有學期代碼，名稱相同就當作同一學期
      if (!next.term && next.termLabel && next.termLabel === data.termLabel) next = { ...next, term: data.term };
    }
  } catch (err) { hideToast(); showError("未能讀取這個檔案", err.message); return; }
  confirmUpdate(next);
});

function askTerm(done) {
  const form = openDialog([el("h2", {}, "這份資料屬於哪個學期？"), el("p", { class: "soft" }, packed[state.uni] ? "保留現時的學期名稱，科目會加到現有資料。改用其他名稱就會當作另一個學期。" : "同一學期請用相同的名稱，時間表會按學期分開。"),
    el("div", { class: "field" }, el("label", { htmlFor: "term-name" }, "學期"), el("input", { type: "text", id: "term-name", name: "term", value: data.termLabel ?? "", placeholder: "例如：2026/27 下學期", required: true, maxLength: 40 }))],
  [closeButton(), el("button", { type: "submit", class: "primary" }, "繼續")], "", (f) => { const t = new FormData(f).get("term").trim(); if (t) done(t); });
  form.querySelector("input").focus();
}

/** 檔案內有多個學期時選一個。 */
function chooseTerm(terms, done) {
  const now = terms.find((t) => t === data.term) ?? terms.at(-1);
  openDialog([el("h2", {}, "選擇學期"), el("div", { class: "field" }, el("label", { htmlFor: "term-pick" }, "學期"), el("select", { id: "term-pick", name: "term" }, terms.map((t) => new Option(t, t, false, t === now))))],
    [closeButton(), el("button", { type: "submit", class: "primary" }, "繼續")], "", (f) => { try { done(new FormData(f).get("term")); } catch (err) { showError("未能讀取這個檔案", err.message); } });
}

/** 浸大：整份資料是一個檔案，按下按鈕後才連線。 */
function hkbuGuide() {
  const status = el("p", { class: "soft", role: "status" });
  const go = button("下載最新資料", async () => {
    go.disabled = true;
    status.className = "soft";
    status.textContent = "正在下載…";
    try {
      const r = await fetch(HKBU_SOURCE);
      if (!r.ok) throw new Error(String(r.status));
      const next = convertHkbu(await r.json());
      if (go.isConnected && $("dialog").open) confirmUpdate(next);
    } catch (err) { go.disabled = false; status.className = "error"; status.textContent = `未能下載（${err.message}）。請檢查網絡後再試。`; }
  }, { class: "primary" });
  return [el("div", { class: "dialog-tools" }, go), status];
}

/** 中大：由 CUtopia 的公開資料庫下載，只在按下按鈕後才連線。 */
function cuhkGuide() {
  const select = el("select", { "aria-label": "學期", disabled: true }, new Option("正在讀取學期…", ""));
  const bar = el("progress", { max: 1, value: 0 }), status = el("p", { class: "soft" });
  const box = el("div", { class: "progress", hidden: true }, bar, status);
  const go = button("下載課程資料", run, { class: "primary", disabled: true });
  const get = async (path) => { const r = await fetch(`${CUHK_SOURCE}/${path}`); if (!r.ok) throw new Error(`${path}：${r.status}`); return r.json(); };
  const fail = (err) => { box.hidden = false; bar.hidden = true; status.className = "error"; status.textContent = `未能下載（${err.message}）。請檢查網絡後再試。`; go.disabled = !select.value; };
  let info;
  get("last-update.json").then((x) => {
    info = x;
    const terms = x.availableTerms ?? Object.keys(x.offeredCourses);
    select.replaceChildren(...terms.map((t) => new Option(`${t}（${x.offeredCourses[t] ?? 0} 科）`, t)));
    select.value = x.currentTerm ?? terms[0];
    select.disabled = go.disabled = false;
  }).catch(fail);
  async function run() {
    go.disabled = select.disabled = true;
    box.hidden = bar.hidden = false;
    status.className = "soft";
    try {
      const name = select.value, subjects = Object.keys(await get("derived/subjects.json")), files = {}, missing = [];
      let done = 0;
      const queue = [...subjects];
      await Promise.all(Array.from({ length: 8 }, async () => {
        for (let s = queue.shift(); s && bar.isConnected; s = queue.shift()) {
          try { files[s] = await get(`courses/${s}.json`); } catch { missing.push(s); }
          bar.value = ++done / subjects.length;
          status.textContent = `${done} / ${subjects.length} 個學科`;
        }
      }));
      if (!bar.isConnected || !$("dialog").open) return; // 中途關閉
      // 少量學科在來源沒有檔案屬正常；大量失敗多數是網絡問題
      if (missing.length > subjects.length * 0.3) throw new Error(`${missing.length} 個學科讀取失敗`);
      const next = convertCuhk(files, name, (info.checkedAt ?? "").slice(0, 10) || null);
      next.warnings.push(...missing.map((s) => ({ where: s, message: "來源沒有這個學科的檔案" })));
      confirmUpdate(next);
    } catch (err) { select.disabled = false; fail(err); }
  }
  return [
    el("p", {}, "由 CUtopia 的公開資料庫下載，註冊前請以 CUSIS 為準。"),
    el("div", { class: "dialog-tools" }, select, go), box,
  ];
}

function confirmUpdate(next) {
  const same = termKey(next) === termKey(data);
  const nextIndex = indexByCrn(addExtras(next));
  const affected = same ? termPlans().map((p) => ({ p, changes: diffPlan(p, nextIndex) })).filter((x) => x.changes.length) : [];
  const older = same && dateValue(next) && dateValue(next) < dateValue(data);
  openDialog([
    el("h2", {}, "更新課程資料"),
    el("p", {}, `${next.termLabel ?? "未知學期"}，${next.stats.courses} 科，${next.stats.sections} 個 section。`),
    el("p", {}, `資料日期：${data.courses.length ? `${formatPageDate(data.pageDate)} → ` : ""}${formatPageDate(next.pageDate)}`),
    older && el("p", { class: "notice note" }, "這份資料比現時使用的舊。"),
    next.warnings.length > 0 && el("details", { class: "notice note" }, el("summary", {}, `解析時有 ${next.warnings.length} 個警告`),
      el("ul", {}, next.warnings.slice(0, 50).map((w) => el("li", {}, `${w.where}：${w.message}`)))),
    !data.courses.length ? null : !same ? el("p", { class: "notice note" }, `這是另一個學期的資料。${data.termLabel ?? "現時學期"} 的時間表會保留，載入該學期資料後會再顯示。`)
      : !affected.length ? el("p", { class: "notice" }, "所有時間表的已選 section 都沒有變動。") : null,
    ...affected.flatMap(({ p, changes }) => [el("h3", {}, `${p.name}：${changes.length} 個已選 section 有變動`), changeList(changes)]),
  ].filter(Boolean), [closeButton(), el("button", { type: "submit", class: "primary" }, data.courses.length ? "套用新資料" : "使用這份資料")], "wide", async () => {
    $("dialog").close();
    const key = dataKey();
    useData(next);
    resetFind();
    let stored = true;
    try { await idb("readwrite", (s) => s.put({ ...next, importedAt: new Date().toISOString() }, key)); } catch { stored = false; }
    toast(stored ? "已更新課程資料" : "已更新，但瀏覽器未能儲存，重新開啟後會用回舊資料。");
  });
}

$("restore-data").addEventListener("click", () => {
  openDialog([el("h2", {}, "還原內建資料"), el("p", {}, `會改用 ${builtIn.termLabel}、資料日期 ${formatPageDate(builtIn.pageDate)} 的內建資料，並清除匯入的課程資料。時間表不受影響。`)],
    [closeButton(), el("button", { type: "submit", class: "primary" }, "還原")], "", async () => {
      $("dialog").close();
      try { await idb("readwrite", (s) => s.delete(dataKey())); } catch { /* 沒有儲存過，無需清除 */ }
      useData(builtIn);
      resetFind();
      toast("已還原內建資料");
    });
});

// ---------- 自行加入科目 ----------

function addCustomCourse(code) {
  const form = openDialog([
    el("h2", {}, `自行加入 ${code}`), el("p", { class: "soft" }, "課程資料沒有這科。下一步可以選擇上課時間。"),
    el("div", { class: "field" }, el("label", { htmlFor: "own-title" }, "科目名稱"), el("input", { type: "text", id: "own-title", name: "title", maxLength: 80, required: true })),
    el("div", { class: "field" }, el("label", { htmlFor: "own-credits" }, "學分"), el("input", { type: "number", id: "own-credits", name: "credits", min: 0, max: 30, step: 0.5, value: 3, required: true })),
  ], [closeButton(), el("button", { type: "submit", class: "primary" }, "繼續")], "", (f) => {
    const v = new FormData(f), title = v.get("title").trim();
    if (!title) return;
    const { sections: [section] } = extraCourse({ code, title, credits: +v.get("credits") }, { type: "自行加入" });
    $("dialog").close();
    toggleSection(code, section);
  });
  form.querySelector("input").focus();
}

// ---------- 匯出 PDF ----------

const SCALE = 3; // 每點 3 像素，約 216 dpi
const HUE = [255, 150, 305, 75, 205, 118, 345, 280];
const FONT = '"PingFang HK", "Noto Sans HK", "Microsoft JhengHei", system-ui, sans-serif';

function drawPage(p) {
  const { picked, clashes, names } = planModel(p);
  const canvas = el("canvas", { width: Math.round(PAGE_W * SCALE), height: Math.round(PAGE_H * SCALE) });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = "top";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  const texts = [];
  const font = (size, bold) => { ctx.font = `${bold ? 600 : 400} ${size}px ${FONT}`; };
  const write = (text, x, y, size, { bold, color = "#1d2733" } = {}) => {
    font(size, bold);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    if (/[A-Z0-9]/i.test(text)) texts.push({ x, y: y + size, size, text });
  };
  /** 英文按字、中文按字元換行。 */
  const wrap = (text, width, size, bold) => {
    font(size, bold);
    const out = [""];
    for (const part of text.match(/[\u2e80-\uffef]|[^\s\u2e80-\uffef]+\s*|\s+/g) ?? []) {
      if (out.at(-1) && ctx.measureText(out.at(-1) + part.trimEnd()).width > width) out.push("");
      if (ctx.measureText(part.trimEnd()).width <= width) { out[out.length - 1] += part; continue; }
      for (const ch of part) { if (out.at(-1) && ctx.measureText(out.at(-1) + ch).width > width) out.push(""); out[out.length - 1] += ch; }
    }
    return out.map((l) => l.trimEnd()).filter(Boolean);
  };

  const M = 26, side = 208, gridX = M + 30, gridRight = PAGE_W - M - side - 16, topY = 66, bottom = PAGE_H - M;
  const live = picked.filter((s) => !s.missing);
  write(p.name, M, M - 4, 17, { bold: true });
  const credits = live.reduce((n, s) => n + (s.section.credits ?? 0), 0);
  write([UNIVERSITIES[p.uni].name, p.termLabel, data.pageDate && `資料日期：${formatPageDate(data.pageDate)}`, credits > 0 && `${credits} 學分`].filter(Boolean).join("，"), M, M + 19, 9, { color: "#586574" });

  // 時間表
  const blocks = planBlocks(p, picked, clashes);
  const from = Math.min(540, ...blocks.map((b) => Math.floor(b.start / 60) * 60)), to = Math.max(1080, ...blocks.map((b) => Math.ceil(b.end / 60) * 60));
  const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => d < 6 || blocks.some((b) => b.day === d || (d === 6 && b.day === 7)));
  const placed = days.map((d) => layoutDay(blocks.filter((b) => b.day === d)));
  const weights = placed.map((list) => 1 + (Math.max(1, ...list.map((b) => b.lanes)) - 1) * 0.5), total = weights.reduce((a, b) => a + b, 0);
  const yOf = (t) => topY + 18 + ((t - from) / (to - from)) * (bottom - topY - 18);
  ctx.lineWidth = 0.5;
  for (let t = from; t <= to; t += 60) {
    ctx.strokeStyle = "#d5dbe2";
    ctx.beginPath(); ctx.moveTo(gridX, yOf(t)); ctx.lineTo(gridRight, yOf(t)); ctx.stroke();
    write(formatTime(t), M, yOf(t) - 4, 8, { color: "#586574" });
  }
  let x = gridX;
  days.forEach((d, i) => {
    const width = ((gridRight - gridX) * weights[i]) / total;
    ctx.strokeStyle = "#c3cbd4";
    ctx.strokeRect(x, topY, width, bottom - topY);
    font(9.5, true);
    write(DAY_NAMES[d], x + (width - ctx.measureText(DAY_NAMES[d]).width) / 2, topY + 4, 9.5, { bold: true });
    for (const b of placed[i]) {
      const w = width / b.lanes - 2, bx = x + (b.lane * width) / b.lanes + 1, by = yOf(b.start), h = yOf(b.end) - by - 1, act = b.kind === "activity", hue = HUE[b.hue];
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(bx, by, w, h, 3);
      ctx.fillStyle = act ? `oklch(0.48 0.1 ${hue})` : `oklch(0.91 0.06 ${hue})`;
      ctx.fill();
      ctx.lineWidth = b.clash ? 1.5 : 0.8;
      ctx.strokeStyle = b.clash ? "#b3261e" : `oklch(0.6 0.12 ${hue})`;
      ctx.stroke();
      ctx.clip();
      const color = act ? "#fff" : `oklch(0.3 0.09 ${hue})`;
      let ty = by + 3;
      const put = (text, size, bold, c = color) => { for (const l of wrap(text, w - 6, size, bold)) { if (ty + size > by + h) return; write(l, bx + 3, ty, size, { bold, color: c }); ty += size * 1.25; } };
      put(act ? b.activity.name : sectionName(b.code, b.section), 8.5, true);
      if (b.clash) put("撞堂", 7.5, true, act ? "#fff" : "#b3261e");
      if (b.missing) put("已取消", 7.5, true);
      put(formatSpan(b), 7.5);
      if (b.partial) put(`只限 ${formatRanges(b.ranges)}`, 7, true);
      for (const room of b.rooms ?? []) put(roomParts(room).join(" ").trim(), 7.5);
      ctx.restore();
    }
    x += width;
  });

  // 右邊的清單；內容太多時縮小字體
  const listX = gridRight + 16;
  const rows = (s) => {
    const out = [];
    const add = (text, size, o = {}) => wrap(text, side - (o.indent ?? 0), size * s, o.bold).forEach((l) => out.push({ text: l, size: size * s, h: size * s * 1.35, ...o }));
    const gap = (h) => out.push({ h: h * s });
    for (const code of [...new Set(picked.map((q) => q.code))].sort()) {
      const mine = picked.filter((q) => q.code === code);
      add(`${code} ${byCode.get(code)?.title ?? mine[0].snap.title}`, 9, { bold: true });
      for (const q of mine) {
        add([q.section.section, q.section.type, hasId(q.section) && `(${uni().idName} ${q.crn})`, q.missing && goneText(q.section)].filter(Boolean).join(" "), 8.5, { indent: 8 });
        if (!q.section.scheduled) add(slotsOf(p, q.crn).map((a) => `${DAY_NAMES[a.day]} ${formatSpan(a)}`).join("；") || "沒有固定時間", 8, { indent: 8, color: "#586574" });
        const people = [...new Set(q.section.meetings.flatMap((m) => m.instructors))];
        if (people.length) add(people.join("、"), 8, { indent: 8, color: "#586574" });
      }
      gap(6);
    }
    if (clashes.length) {
      add(`${clashes.length} 項撞堂`, 9, { bold: true, color: "#b3261e" });
      for (const c of clashes) add(`${names.get(c.a)} 和 ${names.get(c.b)}：${DAY_NAMES[c.day]} ${formatSpan(c)}`, 8, { color: "#b3261e" });
    }
    if (!out.length) add("未有已選 section", 9, { color: "#586574" });
    return out;
  };
  let list = rows(1);
  for (let s = 0.95; s >= 0.5 && list.reduce((n, r) => n + r.h, 0) > bottom - topY; s -= 0.05) list = rows(s);
  let y = topY;
  for (const r of list) { if (r.text && y + r.size <= bottom) write(r.text, listX + (r.indent ?? 0), y, r.size, r); y += r.h; }
  return { canvas, ctx, texts };
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function exportPdf(plans, name) {
  toast("正在製作 PDF…");
  try {
    const pages = [];
    for (const p of plans) {
      const { canvas, ctx, texts } = drawPage(p);
      const { width, height } = canvas, rgba = ctx.getImageData(0, 0, width, height).data, rgb = new Uint8Array(width * height * 3);
      for (let i = 0, j = 0; i < rgba.length; i += 4) { rgb[j++] = rgba[i]; rgb[j++] = rgba[i + 1]; rgb[j++] = rgba[i + 2]; }
      pages.push({ width, height, data: await deflate(rgb), texts });
    }
    download(`${safeName(name)}.pdf`, buildPdf(pages, name), "application/pdf");
    toast(`已匯出 ${pages.length} 頁 PDF`);
  } catch (err) { hideToast(); showError("未能匯出 PDF", err.message); }
}

// ---------- 掃描 PDF 或圖片 ----------

// 只在第一次掃描時由 CDN 載入；檔案本身在瀏覽器內處理，不會上載
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build";
const TESSERACT = { src: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js", integrity: "sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F" };
const loadTesseract = () => window.Tesseract ?? new Promise((resolve, reject) => {
  document.head.append(el("script", { ...TESSERACT, crossOrigin: "anonymous", onload: () => resolve(window.Tesseract), onerror: () => reject(new Error("未能載入文字識別程式，請檢查網絡。")) }));
});

async function ocr(canvases, report) {
  report("正在載入文字識別程式…", null);
  const { createWorker } = await loadTesseract();
  let page = 0;
  const worker = await createWorker("eng", 1, { logger: (m) => { if (m.status === "recognizing text") report(`正在識別第 ${page} / ${canvases.length} 頁`, (page - 1 + m.progress) / canvases.length); } });
  try {
    // 11：逐塊尋找文字，適合時間表的格子
    await worker.setParameters({ tessedit_pageseg_mode: "11" });
    const out = [];
    for (const c of canvases) { page++; out.push((await worker.recognize(c)).data.text); }
    return out.join("\n");
  } finally { await worker.terminate(); }
}

async function openPdf(file) {
  const pdfjs = await import(`${PDFJS}/pdf.min.mjs`).catch(() => { throw new Error("未能載入 PDF 讀取程式，請檢查網絡。"); });
  pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.mjs`;
  return pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
}

async function readScan(file, report) {
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
    report("正在讀取 PDF…", null);
    const doc = await openPdf(file);
    const count = Math.min(doc.numPages, 10), pages = [];
    for (let i = 1; i <= count; i++) pages.push(await doc.getPage(i));
    const text = (await Promise.all(pages.map((p) => p.getTextContent()))).map((c) => c.items.map((x) => x.str).join(" ")).join("\n");
    const direct = recognise(text, byCode, byCrn);
    if (direct.sections.length || direct.unresolved.length) return text;
    // 沒有文字層，多數是掃描件
    const canvases = [];
    for (const p of pages) {
      const viewport = p.getViewport({ scale: 2400 / p.getViewport({ scale: 1 }).width });
      const canvas = el("canvas", { width: viewport.width, height: viewport.height });
      await p.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      canvases.push(canvas);
    }
    return ocr(canvases, report);
  }
  const image = await createImageBitmap(file).catch(() => { throw new Error("瀏覽器未能開啟這張圖片。請改用 PNG 或 JPEG。"); });
  // 螢幕截圖的字通常太小，放大後較準確
  const scale = Math.min(3, Math.max(0.2, 2800 / image.width));
  const canvas = el("canvas", { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  const ctx = canvas.getContext("2d");
  ctx.filter = "grayscale(1)";
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return ocr([canvas], report);
}

$("scan").addEventListener("click", () => {
  if (!data.courses.length) { openDataDialog(); return; }
  openDialog([el("h2", {}, "掃描 PDF 或圖片"),
    el("p", {}, "選擇時間表的截圖、相片或 PDF。程式會找出科目編號、section 和編號，核對現時的課程資料，再由你確認。"),
    el("p", { class: "soft" }, "檔案只在瀏覽器內處理，不會上載。第一次使用要連線下載識別程式，需時較長。")],
  [closeButton(), button("選擇檔案", () => $("scan-file").click(), { class: "primary" })]);
});

$("scan-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const bar = el("progress", { max: 1 }), status = el("p", { class: "soft", role: "status" }, "正在開啟檔案…");
  const form = openDialog([el("h2", {}, "正在掃描"), el("div", { class: "progress" }, bar, status)], [closeButton()]);
  const report = (message, value) => { status.textContent = message; if (value == null) bar.removeAttribute("value"); else bar.value = value; };
  const from = state.uni;
  try {
    const text = await readScan(file, report);
    if (form.isConnected && $("dialog").open && from === state.uni) reviewScan(text, file.name.replace(/\.[^.]+$/, ""));
  } catch (err) { if (form.isConnected && $("dialog").open) showError("未能掃描", err.message); }
});

function reviewScan(text, name) {
  const { sections, unresolved } = recognise(text, byCode, byCrn);
  const raw = el("details", {}, el("summary", {}, "查看讀到的文字"), el("pre", {}, text.trim() || "（沒有文字）"));
  if (!sections.length && !unresolved.length) {
    openDialog([el("h2", {}, "找不到科目"), el("p", {}, `檔案內沒有${data.termLabel ?? "現時學期"}課程資料中的科目。請確認大學和學期正確，或換一張較清晰的圖片。`), raw], [closeButton("關閉")], "wide");
    return;
  }
  const taken = new Set();
  const rows = sections.map(({ course, section }) => {
    const key = `${course.code}|${section.type}`, first = !taken.has(key);
    taken.add(key);
    return el("label", { class: "scan-row" }, el("input", { type: "checkbox", name: "crn", value: section.crn, checked: first }),
      el("div", {}, el("b", {}, sectionName(course.code, section)), ` ${course.title}`, el("span", { class: "soft" }, [section.type, hasId(section) && `${uni().idName} ${section.crn}`, sectionLines(section)[0], !first && "同一類型已認到另一個 section"].filter(Boolean).join("，"))));
  });
  const loose = unresolved.map((course) => el("div", { class: "scan-row" }, el("div", {}, el("b", {}, course.code), ` ${course.title}`),
    el("div", { class: "scan-picks" }, [...new Set(course.sections.map((s) => s.type))].map((type) => {
      const list = course.sections.filter((s) => s.type === type);
      return el("select", { name: "crn", "aria-label": `${course.code} 的 ${type}` }, new Option(`${type}：不加入`, ""),
        ...list.map((s) => new Option(`${s.section || "加入這科"} ${s.section ? sectionLines(s)[0] : ""}`.trim(), s.crn, false, course.sections.length === 1)));
    }))));
  openDialog([
    el("h2", {}, "確認掃描結果"), el("p", {}, "請對照原圖，取消認錯的項目。"),
    ...(rows.length ? [el("h3", {}, `認到 ${rows.length} 個 section`), ...rows] : []),
    ...(loose.length ? [el("h3", {}, `${loose.length} 科認不到 section，請自行選擇`), ...loose] : []),
    el("div", { class: "field", style: { marginTop: "14px" } }, el("label", { htmlFor: "scan-name" }, "時間表名稱"), el("input", { type: "text", id: "scan-name", name: "name", value: name.slice(0, 40), maxLength: 40 })), raw,
  ], [closeButton(), el("button", { type: "submit", class: "primary" }, "建立時間表")], "wide", (f) => {
    const v = new FormData(f), crns = v.getAll("crn").filter(Boolean);
    if (!crns.length) { showError("沒有建立時間表", "沒有選擇任何 section。"); return; }
    $("dialog").close();
    commit(() => {
      const p = emptyPlan(v.get("name").trim() || freeName());
      for (const crn of crns) {
        const { course, section } = byCrn.get(crn);
        p.colors[course.code] = hueOf(p, course.code);
        p.selected = pickSection(p.selected, course.code, section).selected;
      }
      state.plans.push(p);
      state.active = p.id;
    }, "已由掃描結果建立時間表");
  });
}

// ---------- 搜尋列 ----------

const filters = () => ({ level: ui.level || null, ge: ui.ge || null, only: ui.thesis ? isThesis : null });
function syncFilters() { $("level").value = ui.level; $("ge").value = ui.ge; $("thesis").checked = ui.thesis; }
function resetFind() {
  const unique = (get) => [...new Set(catalog.courses.flatMap((c) => c.sections.flatMap(get)))].filter(Boolean).sort();
  const levels = unique((s) => s.levels), ges = unique((s) => s.ge);
  $("level").replaceChildren(new Option("全部", ""), ...levels.map((x) => new Option(x, x)));
  $("ge").replaceChildren(new Option("不限", ""), ...ges.map((x) => new Option(x, x)));
  if (!levels.includes(ui.level)) ui.level = levels.includes(uni().level) ? uni().level : "";
  $("level").parentElement.hidden = !levels.length;
  $("ge").parentElement.hidden = !ges.length;
  if (!ges.includes(ui.ge)) ui.ge = "";
  syncFilters();
  render();
}
function visibleExact() {
  const course = byCode.get(ui.query.replace(/\s+/g, "").toUpperCase());
  return course && course.sections.some((s) => (!ui.level || s.levels.includes(ui.level)) && (!ui.ge || s.ge === ui.ge) && (!ui.thesis || isThesis(s))) ? course.code : null;
}
function onFind() {
  ui.limit = PAGE;
  ui.focus = visibleExact();
  $("results").scrollTop = 0;
  render();
  revealCandidates();
}
$("q").addEventListener("input", (e) => { ui.query = e.target.value; onFind(); });
$("q").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  const first = searchCourses(catalog.courses, ui.query, filters())[0];
  if (ui.query.trim() && first) setFocus(first.course.code, true);
});
$("level").addEventListener("change", (e) => { ui.level = e.target.value; onFind(); });
$("ge").addEventListener("change", (e) => { ui.ge = e.target.value; onFind(); });
$("thesis").addEventListener("change", (e) => { ui.thesis = e.target.checked; onFind(); });
$("add-activity").addEventListener("click", () => editActivity(null));

// 另一個分頁改動了時間表時同步，但各分頁可以看不同大學
window.addEventListener("storage", (e) => { if (e.key === STORE) { state = { ...load(), uni: state.uni }; hideToast(); render(); } });

// ---------- 開始 ----------

const uniOptions = (isPrivate) => Object.entries(UNIVERSITIES).filter(([, u]) => !!u.private === isPrivate).map(([key, u]) => new Option(u.name, key));
$("uni").replaceChildren(...uniOptions(false), new Option("其他私立大學/大專院校", "private"));
$("uni-private").replaceChildren(...uniOptions(true));
$("uni").addEventListener("change", (e) => switchUni(e.target.value === "private" ? $("uni-private").value : e.target.value));
$("uni-private").addEventListener("change", (e) => switchUni(e.target.value));
await switchUni(state.uni);
