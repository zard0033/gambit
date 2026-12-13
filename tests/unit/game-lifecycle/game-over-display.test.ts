import { describe, expect, it } from 'vitest'
import { gameOverDisplay, outcomeBlurb } from '@/modules/game-lifecycle/game-over-display'
import { lintNeve } from '@/modules/memory/persona-lint'

describe('gameOverDisplay', () => {
  describe('outcome and title', () => {
    it('test_white_player_wins_on_1_0', () => {
      const d = gameOverDisplay({ endReason: 'checkmate', result: '1-0' }, 'white', 7)
      expect(d.outcome).toBe('win')
      expect(d.title).toBe('你贏了')
    })

    it('test_black_player_wins_on_0_1', () => {
      const d = gameOverDisplay({ endReason: 'checkmate', result: '0-1' }, 'black', 4)
      expect(d.outcome).toBe('win')
      expect(d.title).toBe('你贏了')
    })

    it('test_black_player_loses_on_1_0', () => {
      const d = gameOverDisplay({ endReason: 'checkmate', result: '1-0' }, 'black', 7)
      expect(d.outcome).toBe('loss')
      expect(d.title).toBe('你輸了')
    })

    it('test_draw', () => {
      const d = gameOverDisplay({ endReason: 'stalemate', result: '1/2-1/2' }, 'white', 60)
      expect(d.outcome).toBe('draw')
      expect(d.title).toBe('和局')
    })

    it('test_titles_have_no_exclamation_mark', () => {
      const d = gameOverDisplay({ endReason: 'checkmate', result: '1-0' }, 'white', 7)
      expect(d.title).not.toMatch(/[!！]/)
    })
  })

  describe('reason labels', () => {
    it.each([
      ['checkmate', '1-0', '將殺'],
      ['stalemate', '1/2-1/2', '逼和'],
      ['insufficient-material', '1/2-1/2', '子力不足'],
      ['fifty-move', '1/2-1/2', '五十回合'],
      ['threefold', '1/2-1/2', '三次重複'],
    ] as const)('test_%s_label', (endReason, result, label) => {
      expect(gameOverDisplay({ endReason, result }, 'white', 10).reasonLabel).toBe(label)
    })

    it('test_player_resigns_reads_resignation', () => {
      // 玩家執白投降 → 0-1
      const d = gameOverDisplay({ endReason: 'resignation', result: '0-1' }, 'white', 10)
      expect(d.outcome).toBe('loss')
      expect(d.reasonLabel).toBe('投降')
    })

    it('test_opponent_resigns_reads_opponent_resigned', () => {
      // AI 投降，玩家執黑 → 0-1
      const d = gameOverDisplay({ endReason: 'resignation', result: '0-1' }, 'black', 10)
      expect(d.outcome).toBe('win')
      expect(d.reasonLabel).toBe('對手投降')
    })
  })

  describe('move number', () => {
    it('test_white_mates_on_own_move_counts_its_round', () => {
      // Scholar's mate：第 7 個 ply（4. Qxf7#）
      expect(gameOverDisplay({ endReason: 'checkmate', result: '1-0' }, 'white', 7).moveNumber).toBe(4)
    })

    it('test_black_mates_on_black_move_counts_same_round', () => {
      // Fool's mate：第 4 個 ply（2... Qh4#），玩家執黑
      expect(gameOverDisplay({ endReason: 'checkmate', result: '0-1' }, 'black', 4).moveNumber).toBe(2)
    })

    it('test_resign_before_any_move_is_round_1', () => {
      expect(gameOverDisplay({ endReason: 'resignation', result: '0-1' }, 'white', 0).moveNumber).toBe(1)
    })

    it('test_subtitle_joins_reason_and_round', () => {
      const d = gameOverDisplay({ endReason: 'resignation', result: '1-0' }, 'white', 23)
      expect(d.subtitle).toBe('對手投降 · 第 12 回合')
    })

    it('test_invalid_ply_count_throws', () => {
      expect(() => gameOverDisplay({ endReason: 'checkmate', result: '1-0' }, 'white', -1)).toThrow(RangeError)
      expect(() => gameOverDisplay({ endReason: 'checkmate', result: '1-0' }, 'white', 2.5)).toThrow(RangeError)
    })
  })

  describe('outcomeBlurb', () => {
    it('test_stalemate_opponent_is_stalemated_says_opponent', () => {
      // 玩家執白、輪到黑（對手）卻無棋可走
      const s = outcomeBlurb({ endReason: 'stalemate', result: '1/2-1/2' }, 'white', 'black')
      expect(s).toBe('對手沒被將軍，卻已經無棋可走，這盤成了逼和。')
    })

    it('test_stalemate_player_is_stalemated_says_you', () => {
      const s = outcomeBlurb({ endReason: 'stalemate', result: '1/2-1/2' }, 'white', 'white')
      expect(s).toBe('你沒被將軍，卻已經無棋可走，這盤成了逼和。')
    })

    it('test_stalemate_blurbs_do_not_use_king_cannot_move_as_condition', () => {
      for (const side of ['white', 'black'] as const) {
        const s = outcomeBlurb({ endReason: 'stalemate', result: '1/2-1/2' }, 'white', side)
        expect(s).not.toContain('國王')
        expect(s).not.toContain('動不了')
      }
    })

    it.each([
      ['insufficient-material', '雙方剩下的子都不夠將死對方，這盤只能和。'],
      ['fifty-move', '連著五十回合沒有吃子、也沒有動兵，這盤算和。'],
      ['threefold', '同一個局面出現了第三次，這盤算和。'],
    ] as const)('test_draw_%s_blurb', (endReason, expected) => {
      expect(outcomeBlurb({ endReason, result: '1/2-1/2' }, 'black', 'white')).toBe(expected)
    })

    it('test_win_blurbs_state_the_result', () => {
      expect(outcomeBlurb({ endReason: 'checkmate', result: '1-0' }, 'white', 'black')).toBe('將殺成立了。')
      expect(outcomeBlurb({ endReason: 'resignation', result: '0-1' }, 'black', 'white')).toBe('對手投降了，這盤由你收下。')
    })

    it('test_loss_blurbs_point_back_to_review', () => {
      expect(outcomeBlurb({ endReason: 'checkmate', result: '0-1' }, 'white', 'white')).toBe('你的王被將死了。回頭看看，局面是從哪一步開始鬆的。')
      expect(outcomeBlurb({ endReason: 'resignation', result: '1-0' }, 'black', 'white')).toBe('這盤你投降了。撐不住之前的那幾步，值得再看一次。')
    })

    it('test_impossible_reason_result_combos_throw', () => {
      expect(() => outcomeBlurb({ endReason: 'fifty-move', result: '1-0' }, 'black', 'white')).toThrow(RangeError)
      expect(() => outcomeBlurb({ endReason: 'checkmate', result: '1/2-1/2' }, 'white', 'white')).toThrow(RangeError)
    })

    it('test_every_blurb_passes_lintNeve', () => {
      const decisive = ['checkmate', 'resignation'] as const
      const drawn = ['stalemate', 'insufficient-material', 'fifty-move', 'threefold'] as const
      const combos = [
        ...(['1-0', '0-1'] as const).flatMap((result) => decisive.map((endReason) => ({ endReason, result }))),
        ...drawn.map((endReason) => ({ endReason, result: '1/2-1/2' as const })),
      ]
      for (const terminal of combos) {
        for (const color of ['white', 'black'] as const) {
          for (const side of ['white', 'black'] as const) {
            expect(lintNeve(outcomeBlurb(terminal, color, side))).toEqual([])
          }
        }
      }
    })
  })
})
