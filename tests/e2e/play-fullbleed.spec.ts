import { test, expect, type Page } from '@playwright/test'

// 對局頁全屏（wave-1a 步驟 3）：/play 是任務頁——不顯示底部導覽、頂列自畫返回，返回一律 replace('/')。
// 四條入口／出口流程：(a) 首頁設定彈窗開局、(b) 直接進 /play 再取消、(c) 走一步後返回再接回、
// (d) spa-deep-link 照舊（那支 spec 本身）。

const NAV = 'nav[aria-label="主要導覽"]'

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

test('(a) 首頁設定彈窗開局 → /play，沒有導覽', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '開始對局' }).first().click() // 首頁卡上的按鈕 → 開設定彈窗
  await page.getByRole('dialog').getByRole('button', { name: '開始對局' }).click()

  // /play 是 lazy chunk：剛起的 dev server 第一次要現編，URL 要等 chunk 載完才換，給寬一點
  await expect(page).toHaveURL('/play', { timeout: 15000 })
  await expect(page.locator('cg-board')).toBeVisible()
  await expect(page.locator(NAV)).toHaveCount(0)
  await expect(page.locator('header h1')).toHaveText(/^對 /)
  await expect(page.getByTestId('score-paper')).toBeVisible()
})

test('(b) 直接進 /play 再取消 → 回到 /', async ({ page }) => {
  await page.goto('/play', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: '開始對局' })).toBeVisible()
  // 開局前：頂列只寫「對局」、還沒有記譜紙
  // 設定彈窗開著時背景是 aria-hidden，用 DOM 定位頂列標題
  await expect(page.locator('header h1')).toHaveText('對局')
  await expect(page.getByTestId('score-paper')).toHaveCount(0)
  await expect(page.locator(NAV)).toHaveCount(0)

  await page.keyboard.press('Escape')
  await expect(page).toHaveURL('/')
})

test('(c) 走一步後按返回 → 回到 /，「繼續對局」接得回原局', async ({ page }) => {
  // 換掉真的 Stockfish：只回 uciok／readyok、不回 bestmove（AI 永遠在想）。這條測的是續玩快照，不是引擎；
  // 真引擎的 WASM 在平行負載下載入＋編譯要 4 秒以上，超過 handshake 的 5 秒 uciok 上限就會 CRASHED，
  // 玩家一走子 AI 就認輸、對局結束、續玩快照被清掉，卡片永遠不會出現。
  await page.route('**/stockfish/stockfish-18-lite-single.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: "onmessage=function(e){var d=String(e.data).trim();if(d==='uci')postMessage('uciok');else if(d==='isready')postMessage('readyok')}",
    }),
  )
  await page.goto('/play', { waitUntil: 'domcontentloaded' })
  // 預設執色可能是黑或白；這裡固定選白，才能用白方視角的座標走第一步
  await page.getByRole('button', { name: '執白' }).click()
  await page.getByRole('button', { name: '開始對局' }).click()
  await expect(page.getByText('輪到你')).toBeVisible()

  await clickSquare(page, 'e2')
  await clickSquare(page, 'e4')
  await expect(page.getByTestId('score-sheet')).toContainText('e4')

  await page.getByTestId('task-top-row-back').click()
  await expect(page).toHaveURL('/')
  await expect(page.getByText('繼續對局')).toBeVisible()

  await page.getByRole('button', { name: /^繼續/ }).first().click()
  await expect(page).toHaveURL('/play')
  await expect(page.getByTestId('score-sheet')).toContainText('e4')
  await expect(page.locator(NAV)).toHaveCount(0)
})

// 換掉真的 Stockfish：只回 uciok／readyok、不回 bestmove（AI 永遠在想）。下面三條測的是畫面與旗標，不是引擎。
async function stubStockfish(page: Page): Promise<void> {
  await page.route('**/stockfish/stockfish-18-lite-single.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: "onmessage=function(e){var d=String(e.data).trim();if(d==='uci')postMessage('uciok');else if(d==='isready')postMessage('readyok')}",
    }),
  )
}

async function startAsWhite(page: Page): Promise<void> {
  await page.goto('/play', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '執白' }).click()
  await page.getByRole('button', { name: '開始對局' }).click()
  await expect(page.getByText('輪到你')).toBeVisible()
}

test('(e) 「思考中」字色是 ink，仍帶 ai-breathe（對比修正，動畫不動）', async ({ page }) => {
  await stubStockfish(page)
  await startAsWhite(page)
  await clickSquare(page, 'e2')
  await clickSquare(page, 'e4')
  // 引擎被換掉不會回 bestmove，AI 一直在想；MIN_THINK_MS＝900ms 之內也穩定停在這個狀態
  const thinking = page.getByText('思考中')
  await expect(thinking).toBeVisible()
  await expect(thinking).toHaveCSS('color', 'rgb(61, 34, 16)')
  await expect(thinking).toHaveClass(/ai-breathe/)
})

test('(f) 完局讀屏播報：常駐 role=status 在完局後念出標題與原因', async ({ page }) => {
  await stubStockfish(page)
  await startAsWhite(page)
  const status = page.getByTestId('game-over-announcement')
  await expect(status).toHaveAttribute('role', 'status')
  await expect(status).toHaveText('')

  // DEV 工具（Ctrl+Shift+F）擺一個白方一步殺：Ra8#
  await page.keyboard.press('Control+Shift+F')
  await page.getByPlaceholder(/Paste FEN/).fill('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1')
  await page.getByRole('button', { name: 'Set FEN' }).click()
  await clickSquare(page, 'a1')
  await clickSquare(page, 'a8')

  await expect(page.getByTestId('game-over-paper')).toBeVisible()
  await expect(status).toHaveText('你贏了，將殺，第 1 回合。')
})

test('(g) 走一步後返回首頁，isGameInProgress 歸零', async ({ page }) => {
  await stubStockfish(page)
  await startAsWhite(page)
  await clickSquare(page, 'e2')
  await clickSquare(page, 'e4')
  await expect(page.getByTestId('score-sheet')).toContainText('e4')

  const inProgress = (): Promise<boolean> =>
    page.evaluate(() => {
      const app = (document.querySelector('#app') as unknown as { __vue_app__: { config: { globalProperties: { $pinia: { state: { value: { game: { isGameInProgress: boolean } } } } } } } }).__vue_app__
      return app.config.globalProperties.$pinia.state.value.game.isGameInProgress
    })
  expect(await inProgress()).toBe(true)

  await page.getByTestId('task-top-row-back').click()
  await expect(page).toHaveURL('/')
  // out-in 轉場：網址換了之後舊頁還要淡出 200ms 才 unmount，所以要輪詢，不能只讀一次。
  await expect.poll(inProgress).toBe(false)
})

test('(h) 繼續對局：記譜紙捲到最新一手', async ({ page }) => {
  await stubStockfish(page)
  // 44 回合（88 個 ply）的合法對局，輪到白方（玩家）
  const moves = ["g2g4","b7b6","h2h3","b6b5","f2f3","f7f6","a2a3","h7h5","e2e4","f6f5","f1e2","h8h6","a1a2","g8f6","d2d3","a7a5","a3a4","b5b4","e1d2","f5g4","f3f4","e7e5","b1a3","f8c5","d3d4","d7d5","d1f1","e5d4","d2d3","e8d7","f1g2","d8e8","a3c4","e8e6","h3h4","e6d6","h1h3","d6e6","g2g3","d7e7","g3g2","c5d6","g2h2","e7f8","a2a1","h6h8","h2g3","b8a6","h3h2","c8b7","e2d1","g7g6","h2d2","h8h7","g3h3","h7e7","h3h1","d5c4","d3d4","a8b8","d2d3","f8g7","d1e2","b8c8","d3d1","c7c5","d4e3","b7c6","g1f3","c6d7","a1b1","f6e4","d1d4","e6e5","d4d5","d6c7","f3g1","g7f6","e2d1","d7f5","b1a1","e4c3","f4e5","f6f7","h1e4","a6b8","d5d6","f5d7"]
  await page.addInitScript((m) => {
    localStorage.setItem('pgr:resume:game', JSON.stringify({ moves: m, playerColor: 'white', level: 3, playerMoveTimes: [], updatedAt: Date.now() }))
  }, moves)
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: /^繼續/ }).first().click()
  await expect(page).toHaveURL('/play')

  const sheet = page.getByTestId('score-sheet')
  await expect(sheet).toBeVisible()
  const gap = await sheet.evaluate((el) => el.scrollHeight - (el.scrollTop + el.clientHeight))
  expect(gap).toBeLessThanOrEqual(36 + 1) // 一列高（ROW_PX）以內
  // 最後一手（第 44 回合）在可視範圍內
  const last = sheet.locator('[data-last]')
  await expect(last).toBeVisible()
  const inView = await last.evaluate((row) => {
    const scroller = row.closest('[data-testid=score-sheet]') as HTMLElement
    const r = row.getBoundingClientRect()
    const s = scroller.getBoundingClientRect()
    return r.top >= s.top - 1 && r.bottom <= s.bottom + 1
  })
  expect(inView).toBe(true)
})
