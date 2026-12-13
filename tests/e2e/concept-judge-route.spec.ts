import { test, expect, type Page } from '@playwright/test'
import { recognitionSets } from '../../src/data/concept-deepening/recognition'
import type { RecognitionDecoyBoard, RecognitionRealBoard, RecognitionSet } from '../../src/types/recognition'

// 判斷場搬遷（positioning-v2 前置，2026-08-03）：RecognitionGate 從 ConceptDeepenView 的內部相位
// 拆成 /learn/concept/:conceptId/judge 這個獨立路由。unit 測試（concept-deepen-judge-route.test.ts）
// 已用 shallowMount + 真實 Pinia store 涵蓋 epiphany 跨路由傳遞的邏輯風險；本檔補的是 unit 測試
// 加不到的東西——真實瀏覽器裡這個新路由能不能實際掛載（含真的 chessground）。
//
// wave 1b 步驟 4 換骨架後，本檔另外守「carousel 的盤點得動」（計畫 R1）：開場白搬進對話框、第一盤在
// 開場時不 active，按「換我判斷」後要等 RecognitionBoard 的 360ms 重整才收走子，所以走子前一律等 400ms。
// 斷言的是「走上去了」（last-move 出現過、successText／trapText 出現），不只是「子在原格」——
// 死盤上子本來就在原格，只驗滑回會假綠。

const FORK = recognitionSets.fork as RecognitionSet
const MATE = recognitionSets.mate as RecognitionSet
const FORK_REAL_A = FORK.boards[0] as RecognitionRealBoard
const FORK_DECOY = FORK.boards[1] as RecognitionDecoyBoard
const FORK_REAL_B = FORK.boards[2] as RecognitionRealBoard
const MATE_DECOY = MATE.boards[1] as RecognitionDecoyBoard
// RecognitionGate.vue 的 MISSED_ACK（.vue 不能在 Playwright 端 import）。
const MISSED_ACK = '記下了。先看看其他盤。'
// RecognitionBoard 在 active 後 360ms 才 reapplyFen＋resize，這段時間點盤沒有反應。
const SETTLE_MS = 400

const slide = (page: Page, i: number) => page.getByTestId('recognition-slide').nth(i)

/** 白方視角：點第 i 盤的格子中心（chessground 吃 board 上的 pointer 座標，不吃 element click）。 */
async function clickSquare(page: Page, i: number, square: string): Promise<void> {
  const box = await slide(page, i).locator('cg-board').boundingBox()
  if (!box) throw new Error(`slide ${i} cg-board has no bounding box`)
  const sq = box.width / 8
  const file = square.charCodeAt(0) - 97
  const rank = Number(square[1])
  await page.mouse.click(box.x + (file + 0.5) * sq, box.y + (8 - rank + 0.5) * sq)
}

async function play(page: Page, i: number, from: string, to: string): Promise<void> {
  await clickSquare(page, i, from)
  await clickSquare(page, i, to)
}

type ProbeWindow = Window & { __lastMoveSeen: boolean[]; __whitePawns: (i: number) => string[] }

/**
 * 頁內探針：`__lastMoveSeen[i]` 記第 i 盤是否出現過 `square.last-move`（走錯的子很快滑回，
 * 從 Playwright 端輪詢在負載下會漏，改用 MutationObserver 在頁內記）；`__whitePawns(i)` 回第 i 盤
 * 白兵目前所在的格子（由棋子實際位置換算）。
 */
async function installProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as ProbeWindow
    const slides = () => [...document.querySelectorAll('[data-testid="recognition-slide"]')]
    w.__lastMoveSeen = slides().map(() => false)
    w.__whitePawns = (i: number) => {
      const el = slides()[i]?.querySelector('cg-board')
      if (!el) return []
      const br = el.getBoundingClientRect()
      const sq = br.width / 8
      return [...el.querySelectorAll('piece.white.pawn')]
        .filter((p) => !p.classList.contains('ghost'))
        .map((p) => {
          const r = p.getBoundingClientRect()
          const f = Math.floor((r.left + r.width / 2 - br.left) / sq)
          const rank = 8 - Math.floor((r.top + r.height / 2 - br.top) / sq)
          return `${'abcdefgh'[f]}${rank}`
        })
        .sort()
    }
    const record = (): void => {
      slides().forEach((s, i) => { if (s.querySelector('square.last-move')) w.__lastMoveSeen[i] = true })
    }
    new MutationObserver(record).observe(document.body, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['class'],
    })
  })
}

async function enter(page: Page, conceptId = 'fork'): Promise<void> {
  await page.goto(`/learn/concept/${conceptId}/judge?unaided=0`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByTestId('recognition-start')).toBeVisible()
}

async function startJudging(page: Page): Promise<void> {
  await page.getByTestId('recognition-start').click()
  await expect(page.getByTestId('recognition-prompt')).toBeVisible()
  await page.waitForTimeout(SETTLE_MS)
}

async function nextBoard(page: Page): Promise<void> {
  await page.getByRole('button', { name: '下一盤' }).click()
  await page.waitForTimeout(SETTLE_MS)
}

/** 對話框裡最下面那顆按鈕的底緣；沒有按鈕就量對話框底緣。 */
async function dialogBottom(page: Page): Promise<number> {
  return page.evaluate(() => {
    const dialog = document.querySelector('[data-testid="neve-dialog"]') as HTMLElement
    const buttons = [...dialog.querySelectorAll('button')].filter((b) => !b.closest('.invisible'))
    const bottoms = buttons.map((b) => b.getBoundingClientRect().bottom)
    return bottoms.length > 0 ? Math.max(...bottoms) : dialog.getBoundingClientRect().bottom
  })
}

test.describe('/learn/concept/:conceptId/judge — independent route', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('gambit:guest-entry', '1'))
  })

  test('direct entry with a concept that has a judgement field mounts the board, no redirect', async ({ page }) => {
    // Deliberate: judge has no "lesson phase completed" gate (only `deepening`/`recognitionSet`
    // existence, see RecognitionFieldView.vue) — this asserts CURRENT design, not a permanent
    // contract. If a lesson-completion gate is added later, this test is expected to need updating,
    // not a sign the gate broke something (precommit-review 2026-08-03 flagged this coupling).
    await page.goto('/learn/concept/fork/judge?unaided=1', { waitUntil: 'domcontentloaded' })

    await expect(page).toHaveURL(/\/learn\/concept\/fork\/judge/)
    await expect(page.locator('cg-board').first()).toBeVisible()
    // 開場白在對話框裡；按「換我判斷」之後才出現提問。
    await expect(page.getByTestId('recognition-intro')).toHaveText(FORK.intro)
    await page.getByTestId('recognition-start').click()
    await expect(page.getByTestId('recognition-prompt')).toBeVisible()
    // 「換我判斷」被 v-if 拿掉後，焦點要落在提問上，不能掉回 body。
    await expect(page.getByTestId('recognition-prompt')).toBeFocused()
  })

  test('unknown concept id redirects to the concept map (Calm rule guard)', async ({ page }) => {
    await page.goto('/learn/concept/not-a-real-concept/judge', { waitUntil: 'domcontentloaded' })

    await expect(page).toHaveURL('/learn/concepts')
  })

  test('concept with no judgement field (material) redirects to the concept map', async ({ page }) => {
    // material has canned lesson content but no recognitionSet — /judge for it must never dead-end.
    await page.goto('/learn/concept/material/judge?unaided=1', { waitUntil: 'domcontentloaded' })

    await expect(page).toHaveURL('/learn/concepts')
  })
})

test.describe('判斷場：盤點得動、回應不空、版面放得下', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('gambit:guest-entry', '1'))
  })

  test('(a) 第一盤（真盤）：非正解走上去後滑回，正解走出 successText，第一個進度點變實心', async ({ page }) => {
    // Arrange
    await enter(page)
    await installProbe(page)
    await startJudging(page)
    const pawnsBefore = await page.evaluate(() => (window as unknown as ProbeWindow).__whitePawns(0))
    expect(pawnsBefore).toContain('a2')

    // Act — 非正解 a2→a3
    await play(page, 0, 'a2', 'a3')

    // Assert — 真的走上去過，之後滑回原格
    await expect.poll(() => page.evaluate(() => (window as unknown as ProbeWindow).__lastMoveSeen[0]), { timeout: 2000 })
      .toBe(true)
    // 先等兵真的落到 a3：動畫剛開始時它還畫在 a2，直接等「回到原格」會在重設之前就成立，
    // 下一步的點擊落在重設前，被 chessground 吃掉。
    await expect.poll(() => page.evaluate(() => (window as unknown as ProbeWindow).__whitePawns(0)), { timeout: 2000 })
      .toContain('a3')
    await expect.poll(() => page.evaluate(() => (window as unknown as ProbeWindow).__whitePawns(0)), { timeout: 2000 })
      .toEqual(pawnsBefore)

    // Act — 正解
    await play(page, 0, FORK_REAL_A.expectedMove.from, FORK_REAL_A.expectedMove.to)

    // Assert
    await expect(page.getByTestId('recognition-feedback')).toHaveText(FORK_REAL_A.successText)
    await expect(page.getByTestId('recognition-dot').first()).toHaveClass(/bg-primary/)
  })

  test('(b) 真盤按「這裡沒有」：對話框有即時回應，「這裡沒有」收起', async ({ page }) => {
    // Arrange
    await enter(page)
    await startJudging(page)

    // Act
    await page.getByTestId('recognition-empty').click()

    // Assert
    await expect(page.getByTestId('recognition-feedback')).toHaveText(MISSED_ACK)
    await expect(page.getByTestId('recognition-empty')).toHaveCount(0)
  })

  test('(c) 第二盤（誘餌，建立時在畫面外）：滑過去後走誘餌，出現 trapText', async ({ page }) => {
    // Arrange
    await enter(page)
    await startJudging(page)
    await nextBoard(page)

    // Act
    await play(page, 1, FORK_DECOY.temptMove.from, FORK_DECOY.temptMove.to)

    // Assert
    await expect(page.getByTestId('recognition-feedback')).toHaveText(FORK_DECOY.trapText)
  })

  test('(d) 1440×900：對話框在摺線內、棋盤不超過 74vh', async ({ page }) => {
    // Arrange
    await page.setViewportSize({ width: 1440, height: 900 })
    await enter(page)

    // Assert
    const dialog = await page.getByTestId('neve-dialog').boundingBox()
    const board = await slide(page, 0).locator('cg-board').boundingBox()
    expect(dialog).not.toBeNull()
    expect(board).not.toBeNull()
    expect(dialog!.y + dialog!.height).toBeLessThanOrEqual(900)
    expect(board!.width).toBeLessThanOrEqual(0.74 * 900)
  })

  test('(e) 返回鍵回到棋理地圖', async ({ page }) => {
    // Arrange
    await enter(page)

    // Act
    await page.getByTestId('task-top-row-back').click()

    // Assert
    await expect(page).toHaveURL('/learn/concepts')
  })

  for (const [width, height] of [[390, 664], [375, 553]] as const) {
    test(`(f) ${width}×${height}：每一種狀態，對話框最下面的按鈕都在視窗內`, async ({ page }) => {
      // Arrange
      await page.setViewportSize({ width, height })
      const fits = async (state: string): Promise<void> => {
        expect(await dialogBottom(page), state).toBeLessThanOrEqual(height)
      }
      await enter(page)
      await fits('開場')
      await startJudging(page)
      await fits('提問')

      // 第一盤（真盤）按「這裡沒有」→ 即時回應
      await page.getByTestId('recognition-empty').click()
      await expect(page.getByTestId('recognition-feedback')).toHaveText(MISSED_ACK)
      await fits('真盤按這裡沒有')

      // 第二盤（誘餌）走誘餌 → trapText（fork 最長的一句）
      await nextBoard(page)
      await play(page, 1, FORK_DECOY.temptMove.from, FORK_DECOY.temptMove.to)
      await expect(page.getByTestId('recognition-feedback')).toHaveText(FORK_DECOY.trapText)
      await fits('走誘餌')

      // 示範（兩步各 1300ms）走完後改按「這裡沒有」→ 判對。示範中盤是凍結的、按了不算，所以重試到生效為止，
      // 不用固定等待（機器慢時示範還沒播完會誤報紅）。
      await expect(async () => {
        await page.getByTestId('recognition-empty').click()
        await expect(page.getByTestId('recognition-feedback')).toHaveText(FORK_DECOY.emptyText, { timeout: 500 })
      }).toPass({ timeout: 8000 })

      // 第三盤（真盤）答對 → 整輪判完有漏看，回到第一盤並出現 missedHint
      await nextBoard(page)
      await play(page, 2, FORK_REAL_B.expectedMove.from, FORK_REAL_B.expectedMove.to)
      await expect(page.getByTestId('recognition-missed')).toHaveText(FORK.missedHint)
      await page.waitForTimeout(SETTLE_MS)
      await fits('漏看重開')

      // 第一盤答對
      await play(page, 0, FORK_REAL_A.expectedMove.from, FORK_REAL_A.expectedMove.to)
      await expect(page.getByTestId('recognition-feedback')).toHaveText(FORK_REAL_A.successText)
      await fits('答對')
    })

    test(`(f) ${width}×${height}：mate 組走誘餌，對話框最下面的按鈕在視窗內`, async ({ page }) => {
      // Arrange
      await page.setViewportSize({ width, height })
      await enter(page, 'mate')
      await startJudging(page)
      await nextBoard(page)

      // Act
      await play(page, 1, MATE_DECOY.temptMove.from, MATE_DECOY.temptMove.to)

      // Assert
      await expect(page.getByTestId('recognition-feedback')).toHaveText(MATE_DECOY.trapText)
      expect(await dialogBottom(page)).toBeLessThanOrEqual(height)
    })
  }
})
