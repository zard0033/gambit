---
title: "wave1b-traps 1b 踩到的三個坑：滑回斷言在動畫起點就成立、Sarasa 新版 hinting 讓子集漲 55%、桌機關動畫效果看不到動效（2026-12-13）"
tags: ["e2e", "chessground", "fonts", "reduced-motion", "wave-1b"]
created: 2026-12-13T15:17:27.195Z
updated: 2026-12-13T15:17:27.195Z
sources: []
links: []
category: debugging
confidence: medium
schemaVersion: 1
---

# wave1b-traps 1b 踩到的三個坑：滑回斷言在動畫起點就成立、Sarasa 新版 hinting 讓子集漲 55%、桌機關動畫效果看不到動效（2026-12-13）

## 1. 「子滑回原格」的 E2E 斷言在動畫起點就成立

走錯一步後，chessground 的走子動畫剛開始時，棋子在 DOM 上還畫在起點格。只輪詢「子回到原格」會在第一次就成立，測試接著點下一步，但那時 `rejectMove` 的重設（約 316ms＋rAF＋300ms 動畫）還沒跑完，點擊被吞，正解不被判定。

- 做法：先輪詢「子到了目標格」（證明真的走上去），再輪詢「回到原格」。`concept-judge-route.spec.ts` (a) 就是這樣修的。
- 通則：任何「回到初始狀態」的斷言，初始狀態本身就滿足它。要先斷言離開過。

## 2. Sarasa 1.0.44 起帶 ttfautohint，子集照舊參數切會漲 55%

`scripts/subset-sarasa.py` 原本沒指定 hinting。原始字型更新到 1.0.44 後多了 `cvt`／`fpgm`／`prep` 表與每字指令，子集從約 210KB 漲到 327KB（兩個字重都下載，首屏多約 230KB）。已出貨的子集一直沒有 hinting，所以腳本加 `options.hinting = False`。另外 Windows 主控台是 cp950，印不出 ♕ 會讓腳本在 print 中止——腳本已改 `sys.stdout.reconfigure(encoding="utf-8")`。

- 通則：重切子集後看一下檔案大小，字數只多幾個、大小卻跳一截，就是原始字型換了。

## 3. 這台桌機關了 Windows「動畫效果」

瀏覽器因此回報 `prefers-reduced-motion: reduce`。Gambit 與跟隨系統的對照頁在這台上全部不動。評估動效時：對照頁預設忽略系統設定（`motion-compare-1b.html` 已改），看 app 本身要在手機或 DevTools 模擬 `no-preference`。
