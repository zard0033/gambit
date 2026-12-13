import type { EndReason, TerminalState } from './use-game-lifecycle'

/** 從玩家角度看的結果。 */
export type PlayerOutcome = 'win' | 'loss' | 'draw'

/** 完局紙要顯示的文字（標題／副標），純資料、不含樣式。 */
export interface GameOverDisplay {
  readonly outcome: PlayerOutcome
  /** 「你贏了」／「你輸了」／「和局」——不加驚嘆號。 */
  readonly title: string
  /** 結束原因標籤，例如「將殺」；玩家贏且對手投降時寫「對手投降」。 */
  readonly reasonLabel: string
  /** 結束在第幾回合（最後一手所在的回合，最少 1）。 */
  readonly moveNumber: number
  /** 「{原因} · 第 N 回合」。 */
  readonly subtitle: string
}

const TITLE: Record<PlayerOutcome, string> = {
  win: '你贏了',
  loss: '你輸了',
  draw: '和局',
}

const REASON_LABEL: Record<EndReason, string> = {
  checkmate: '將殺',
  resignation: '投降',
  stalemate: '逼和',
  'insufficient-material': '子力不足',
  'fifty-move': '五十回合',
  threefold: '三次重複',
}

/**
 * 依終局狀態算出完局紙的標題、原因與回合數。
 *
 * 回合數＝最後一手所在的回合：從初始局面起算，第 1、2 個 ply 都是第 1 回合，所以是 ceil(ply / 2)；
 * 執黑或執白都用同一套編號（白方先走）。一手都沒走就投降時算第 1 回合。
 *
 * @param terminal 對局的終局狀態
 * @param playerColor 玩家執的顏色
 * @param plyCount 實際走了幾個 ply（`moveHistory.length`）
 * @throws RangeError plyCount 不是非負整數時
 */
export function gameOverDisplay(
  terminal: TerminalState,
  playerColor: 'white' | 'black',
  plyCount: number,
): GameOverDisplay {
  if (!Number.isInteger(plyCount) || plyCount < 0) {
    throw new RangeError(`gameOverDisplay: plyCount 必須是非負整數，收到 ${String(plyCount)}`)
  }
  const outcome: PlayerOutcome =
    terminal.result === '1/2-1/2'
      ? 'draw'
      : (terminal.result === '1-0') === (playerColor === 'white')
        ? 'win'
        : 'loss'
  const reasonLabel =
    terminal.endReason === 'resignation' && outcome === 'win' ? '對手投降' : REASON_LABEL[terminal.endReason]
  const moveNumber = Math.max(1, Math.ceil(plyCount / 2))
  return {
    outcome,
    title: TITLE[outcome],
    reasonLabel,
    moveNumber,
    subtitle: `${reasonLabel} · 第 ${moveNumber} 回合`,
  }
}

const WIN_BLURB: Record<'checkmate' | 'resignation', string> = {
  checkmate: '將殺成立了。',
  resignation: '對手投降了，這盤由你收下。',
}

const LOSS_BLURB: Record<'checkmate' | 'resignation', string> = {
  checkmate: '你的王被將死了。回頭看看，局面是從哪一步開始鬆的。',
  resignation: '這盤你投降了。撐不住之前的那幾步，值得再看一次。',
}

const DRAW_BLURB: Record<'insufficient-material' | 'fifty-move' | 'threefold', string> = {
  'insufficient-material': '雙方剩下的子都不夠將死對方，這盤只能和。',
  'fifty-move': '連著五十回合沒有吃子、也沒有動兵，這盤算和。',
  threefold: '同一個局面出現了第三次，這盤算和。',
}

/**
 * 完局一句話講評（Gambit 平靜語氣，稱呼你；不長）。依結果＋結束原因給不同句子。
 *
 * 逼和的條件是「輪到的一方沒被將軍、但整方沒有任何合法步」，所以要知道是誰被逼和：
 * `sideToMove` 取終局 FEN 的輪走方（逼和時就是被逼和的一方）。
 *
 * @param terminal 對局的終局狀態
 * @param playerColor 玩家執的顏色
 * @param sideToMove 終局局面輪到哪一方走
 */
export function outcomeBlurb(
  terminal: TerminalState,
  playerColor: 'white' | 'black',
  sideToMove: 'white' | 'black',
): string {
  const reason = terminal.endReason
  if (terminal.result === '1/2-1/2') {
    if (reason === 'stalemate') {
      return sideToMove === playerColor
        ? '你沒被將軍，卻已經無棋可走，這盤成了逼和。'
        : '對手沒被將軍，卻已經無棋可走，這盤成了逼和。'
    }
    if (reason === 'checkmate' || reason === 'resignation') {
      throw new RangeError(`outcomeBlurb: 和局不會因 ${reason} 結束`)
    }
    return DRAW_BLURB[reason]
  }
  if (reason !== 'checkmate' && reason !== 'resignation') {
    throw new RangeError(`outcomeBlurb: 分出勝負的對局不會因 ${reason} 結束`)
  }
  const playerWon = (terminal.result === '1-0') === (playerColor === 'white')
  // 不輕易讚美、陳述結果（persona-neve.md）。落敗句指向回顧，不催下一局——主按鈕是賽後檢討。
  return (playerWon ? WIN_BLURB : LOSS_BLURB)[reason]
}
