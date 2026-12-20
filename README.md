# 選課時間表

自用的選課時間表，內建城大、港大、中大、科大、理大、浸大、嶺大和都大的課程。沒有伺服器，時間表只存在瀏覽器內。

## 使用

雙擊 `index.html`。課程資料和程式都在這一個檔案內。

- 輸入科目編號（例如 SS1012），時間表會顯示該科所有 section，按一下選定。
- 同一科的同一類型（例如兩個 Lecture）只可選一個，選另一個會自動換走，可以復原。
- 沒有列出時間的科目（例如 SS4595），加入時可以自選一個或多個時段，之後在時間表拖拉調整。搜尋不到的科目可以輸入編號「自行加入」。
- 在時間表空白位置拖拉可加活動。拖拉活動可移動，拖拉底邊可改長度，按一下可修改。
- 「時間表選項」可以把目前或所有時間表匯出為 PDF。所有時間表指目前大學和學期的時間表，每個一頁。
- 「掃描匯入」讀取時間表的截圖、相片或 PDF，確認後建立新的時間表。只會認出課程資料內有的科目，掃描前請先選對大學和學期。
- 「更新課程資料」套用前會列出已選 section 的變動。

## 各大學的課程資料

| 大學 | 內建學期 | 資料日期 | 來源 | 在網站更新 |
| --- | --- | --- | --- | --- |
| 港大 | 2026-27 Sem 2 | 2026-09-03 | HKU Portal 的 Class Timetable，取自 [hku-auto-planner](https://github.com/ShingZhanho/hku-auto-planner) | 匯入 Portal 的 .xlsx |
| 中大 | 2026-27 Term 2 | 2026-12-03 | [CUtopia](https://github.com/cutopia-labs/cuhk-course-data) | 按一下下載 |
| 科大 | 2026-27 Fall | 2026-12-18 | [UST Archive](https://huggingface.co/datasets/ust-archive/schedule) | 匯入另存的 Class Schedule & Quota 頁面 |
| 城大 | Semester B 2026/27 | 2026-12-20 | Class Schedule Listing | 匯入另存的頁面 |
| 理大 | 2026/27 Semester 2 | 2026-12-20 | [Subject Search](https://estudent.polyu.edu.hk/e-public/subject-search/) | 用 `tools/fetch-polyu.mjs` |
| 浸大 | Semester 2 2026-27 | 2026-11-13 | [HKBU_timetable](https://github.com/Horse630/HKBU_timetable) | 按一下下載 |
| 教大 | 沒有 | | 課表要登入 Portal 查看 | CSV 或自行加入 |
| 嶺大 | 2nd Term, 2026-27 | 2026-08-28 | [教務處的開課表](https://www.ln.edu.hk/reg/undergraduate-programmes/course-registration) | 匯入 PDF |
| 都大 | 2027 Spring Term | 2026-12-18 | Class Schedule for All Courses | 匯入 PDF，或者逐科的頁面 |
| 其他院校 | 沒有 | | | CSV 或自行加入 |

已知的缺口：

- 科大的 Spring 課表在 2026 年 12 月 20 日仍未公布。
- 港大和嶺大沒有學分。都大沒有科目名稱、學分和課堂編號。
- 浸大只有本科生科目，沒有課室。
- 都大的 PDF 也列出較早學期開始的班，名稱後面會註明，例如 `L01 (2026 Autumn)`。

中大、科大、浸大和港大的資料由學生或第三方整理，不是校方發佈，註冊前請以校方系統為準。在有內建課表的大學匯入 CSV，只會加入或改寫 CSV 內的科目。

城大的 Class Schedule 通常不列出論文和專題科目，所以 `data/extra-cityu.json` 另外補上一批本科生科目，資料來自 2024 至 2026 年間的 Catalogue 和學系頁面，未必齊全。也可以直接修改這個檔案再建置。

## 資料存放

時間表存於 localStorage，匯入的課程資料因為太大，存於 IndexedDB。清除瀏覽資料會一併刪除，重要的時間表請先備份（JSON）。雙擊開啟和 GitHub Pages 是兩個不同的網址，時間表不會互通，可以用備份和還原搬過去。PDF 只供閱讀和列印，不能完整還原。

掃描的檔案只在瀏覽器內處理。第一次掃描要連線到 jsDelivr 下載 pdf.js 或 Tesseract，匯入 PDF 課表同樣要下載 pdf.js，更新中大和浸大資料要連線到 GitHub，其餘功能可以離線使用。

## 撞堂規則

同一星期、時間重疊、日期範圍也重疊，才算撞堂。一節完結時另一節開始不算。活動和自選時段沒有日期，視為整個學期。資料更新後已取消的 section 不計算在內。

組別不同或漏選類型只會顯示警告。

## 修改

不要直接改 `index.html`，它由 `src/` 和 `data/` 產生。需要 Node.js，沒有其他依賴。

    npm test         # 跑測試
    npm run build    # 重新產生 index.html

| 檔案 | 內容 |
| --- | --- |
| `src/parse-schedule.mjs` | 原有的解析程式，沒有改動 |
| `src/logic.mjs` | 撞堂、排版、搜尋、比較變動 |
| `src/universities.mjs` | 各大學資料的轉換、論文科目 |
| `src/xlsx.mjs` | 讀取 .xlsx |
| `src/scan.mjs` | 由文字找出科目和 section |
| `src/pdf.mjs` | 產生 PDF |
| `src/app.mjs` | 介面 |
| `test/` | 測試，撞堂的在 `clash.test.mjs` |
| `data/universities/` | 各大學轉換後的資料，城大的在 `data/courses-*.json` |
| `tools/convert.mjs` | 把原始資料轉成 `data/universities/`，用法見檔案開頭 |
| `tools/fetch-polyu.mjs`、`tools/hkust.py` | 取得理大和科大的原始資料 |
| `tools/fake-page.mjs` | 由 JSON 產生模擬頁面，供測試匯入 |

換學期時，城大用解析程式產生 `data/courses-學期.json`，其他大學用 `tools/convert.mjs` 轉換，然後執行 `npm run build`。

## 放上 GitHub Pages

把整個資料夾推上 repository，在 Settings → Pages 選擇由 branch 的根目錄發佈。網站和課程資料會是公開的，你的時間表不會上載。公開前請先查看上面各個來源的使用條款，部分資料庫沒有列明授權。
