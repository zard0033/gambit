import { test, expect, type Page } from '@playwright/test'

// 課程任務頁（wave-1b 步驟 3）：課程換上 1a 的骨架——TaskTopRow、WoodFrame、NeveDialog。
// 返回鍵依來源決定落點（resolveTaskBack 讀 vue-router 的 history.state.back），一律 replace：
// 從首頁「繼續學習」進來回 /，從課程清單進來或冷啟動直接開網址回 /learn。

const NAV = 'nav[aria-label="主要導覽"]'
const FIRST_LESSON = '/learn/pawn-basics'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('gambit:guest-entry', '1'))
})

/** 白方視角點格子中心（chessground 吃 board 上的 pointer 座標）。 */
async function clickSquare(page: Page, square: string): Promise<void> {
  const box = await page.locator('cg-board').boundingBox()
  if (!box) throw new Error('cg-board has no bounding box')
  const sq = box.width / 8
  const file = square.charCodeAt(0) - 97
  const rank = Number(square[1])
  await page.mouse.click(box.x + (file + 0.5) * sq, box.y + (8 - rank + 0.5) * sq)
}

async function openFromHome(page: Page): Promise<void> {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: /^繼續 · 第/ }).first().click()
  // 課程頁是 lazy chunk：剛起的 dev server 第一次要現編
  await expect(page).toHaveURL(FIRST_LESSON, { timeout: 15000 })
  await expect(page.locator('cg-board')).toBeVisible()
}

test('(a) 課程清單 → 第一課：沒有導覽，返回回到 /learn', async ({ page }) => {
  await page.goto('/learn', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: /兵的走法與吃子/ }).click()

  await expect(page).toHaveURL(FIRST_LESSON, { timeout: 15000 })
  await expect(page.locator('cg-board')).toBeVisible()
  await expect(page.locator(NAV)).toHaveCount(0)
  await expect(page.getByTestId('wood-frame')).toHaveCount(1)
  await expect(page.getByTestId('neve-name')).toHaveText('Neve')

  await page.getByTestId('task-top-row-back').click()
  await expect(page).toHaveURL('/learn')
})

test('(b) 首頁「繼續學習」→ 課程 → 返回回到 /', async ({ page }) => {
  await openFromHome(page)

  await page.getByTestId('task-top-row-back').click()
  await expect(page).toHaveURL('/')
})

test('(c) 冷啟動直接開課程網址 → 返回回到 /learn', async ({ page }) => {
  await page.goto(FIRST_LESSON, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('cg-board')).toBeVisible()

  await page.getByTestId('task-top-row-back').click()
  await expect(page).toHaveURL('/learn')
})

test('(f) 首頁進第一課走完 →「繼續下一課」→ 返回仍回到 /', async ({ page }) => {
  await openFromHome(page)
  const next = page.getByRole('button', { name: '下一步' })

  // pawn-basics 五步：敘述 → e2-e4 → 敘述 → e4xd5 → 敘述（src/data/lessons/rules.ts）
  await next.click()
  await clickSquare(page, 'e2')
  await clickSquare(page, 'e4')
  await expect(next).toBeEnabled()
  await next.click()
  await next.click()
  await clickSquare(page, 'e4')
  await clickSquare(page, 'd5')
  await expect(next).toBeEnabled()
  await next.click()
  await page.getByRole('button', { name: '完成' }).click()

  await expect(page.getByTestId('lesson-completion')).toBeVisible()
  await page.getByTestId('lesson-completion-next').click()
  await expect(page).toHaveURL('/learn/rook-and-bishop', { timeout: 15000 })
  await expect(page.locator('cg-board')).toBeVisible()

  await page.getByTestId('task-top-row-back').click()
  await expect(page).toHaveURL('/')
})

test('(d) 1440×900：對話框在摺線內，棋盤不超過 74vh', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(FIRST_LESSON, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('cg-board')).toBeVisible()

  const dialog = await page.getByTestId('neve-dialog').boundingBox()
  const board = await page.locator('cg-board').boundingBox()
  if (!dialog || !board) throw new Error('dialog or board has no bounding box')
  expect(dialog.y + dialog.height).toBeLessThanOrEqual(900)
  expect(board.width).toBeLessThanOrEqual(0.74 * 900)
})

test('(e) 390×664：動作列在畫面內，第一步旁白至少三行完整可見', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 })
  await page.goto(FIRST_LESSON, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('cg-board')).toBeVisible()

  const nextBtn = await page.getByRole('button', { name: '下一步' }).boundingBox()
  if (!nextBtn) throw new Error('next button has no bounding box')
  expect(nextBtn.y + nextBtn.height).toBeLessThanOrEqual(664)

  const { clientHeight, lineHeight } = await page.locator('.coach-scroll').evaluate((el) => {
    const p = el.querySelector('p.font-lesson')
    return {
      clientHeight: el.clientHeight,
      lineHeight: p ? parseFloat(getComputedStyle(p).lineHeight) : Number.POSITIVE_INFINITY,
    }
  })
  expect(clientHeight).toBeGreaterThanOrEqual(3 * lineHeight)
})
