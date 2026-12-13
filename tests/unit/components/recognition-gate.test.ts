// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, type PropType } from 'vue'
import RecognitionGate, { MISSED_ACK } from '@/components/lesson/RecognitionGate.vue'
import { getRecognitionSet } from '@/data/concept-deepening/recognition'
import { lintNeve } from '@/modules/memory/persona-lint'
import type { RecognitionBoard as Board, RecognitionSet } from '@/types/recognition'

// 判斷場骨架（wave 1b 步驟 4）：開場白在對話框裡、真盤按「這裡沒有」不再是空氣泡、單一 live region。
// 棋盤是 stub：chessground 在 happy-dom 起不來，這裡只驗 gate 的狀態機與對話框；走子落地由
// concept-judge-route.spec.ts 在真瀏覽器驗。
const replace = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ replace }) }))

vi.mock('@/components/lesson/RecognitionBoard.vue', () => ({
  default: defineComponent({
    name: 'RecognitionBoard',
    props: {
      board: { type: Object as PropType<Board>, required: true },
      playerColor: String,
      active: Boolean,
      locked: Boolean,
    },
    emits: ['judge'],
    setup(props, { emit, expose }) {
      expose({
        declareEmpty: () => {
          if (!props.active || props.locked) return
          emit('judge', props.board.kind === 'decoy' ? 'correct' : 'missed')
        },
      })
      return () => null
    },
  }),
}))

const SET = getRecognitionSet('fork') as RecognitionSet

function mountGate(): VueWrapper {
  return mount(RecognitionGate, {
    props: { set: SET, title: '捉雙 · 深化', backTo: '/learn/concepts', backLabel: '返回概念' },
  })
}

const boardsOf = (w: VueWrapper) => w.findAllComponents({ name: 'RecognitionBoard' })
const activeOf = (w: VueWrapper) => boardsOf(w).map((b) => b.props('active'))

async function start(w: VueWrapper): Promise<void> {
  await w.get('[data-testid="recognition-start"]').trigger('click')
}

beforeEach(() => {
  replace.mockClear()
})

describe('RecognitionGate — intro lives in the dialog', () => {
  it('test_intro_allBoardsInactive_thenStartActivatesFirstBoard', async () => {
    // Arrange
    const w = mountGate()

    // Assert — intro in the dialog, no board takes input yet
    expect(w.get('[data-testid="neve-dialog"]').text()).toContain(SET.intro)
    expect(w.get('[data-testid="recognition-start"]').text()).toContain('換我判斷')
    expect(activeOf(w)).toEqual([false, false, false])
    expect(w.find('[data-testid="recognition-empty"]').exists()).toBe(false)

    // Act
    await start(w)

    // Assert
    expect(activeOf(w)).toEqual([true, false, false])
    expect(w.find('[data-testid="recognition-intro"]').exists()).toBe(false)
    expect(w.find('[data-testid="recognition-prompt"]').exists()).toBe(true)
  })

  it('test_intro_noFixedOverlay_andNameTagIsNeve', () => {
    // Arrange
    const w = mountGate()

    // Assert
    expect(w.find('.fixed').exists()).toBe(false)
    expect(w.get('[data-testid="neve-name"]').text()).toBe('Neve')
  })
})

describe('RecognitionGate — a real board declared empty is acknowledged, not blank', () => {
  it('test_realBoardDeclaredEmpty_showsAck_andHidesEmptyButton', async () => {
    // Arrange
    const w = mountGate()
    await start(w)

    // Act
    await w.get('[data-testid="recognition-empty"]').trigger('click')

    // Assert
    const feedback = w.get('[data-testid="recognition-feedback"]').text()
    expect(feedback).toBe(MISSED_ACK)
    expect(w.find('[data-testid="recognition-empty"]').exists()).toBe(false)
  })

  it('test_missedAck_passesLintNeve', () => {
    expect(lintNeve(MISSED_ACK)).toEqual([])
  })

  it('test_roundSettlesWithMiss_showsMissedHint_andReopensFirstMissedBoard', async () => {
    // Arrange — board 0 (real) declared empty, board 1 (decoy) declared empty, board 2 (real) solved
    const w = mountGate()
    await start(w)
    await w.get('[data-testid="recognition-empty"]').trigger('click')
    await w.get('button[aria-label="下一盤"]').trigger('click')
    await w.get('[data-testid="recognition-empty"]').trigger('click')
    await w.get('button[aria-label="下一盤"]').trigger('click')

    // Act
    boardsOf(w)[2].vm.$emit('judge', 'correct')
    await w.vm.$nextTick()

    // Assert
    expect(w.get('[data-testid="recognition-missed"]').text()).toBe(SET.missedHint)
    expect(activeOf(w)).toEqual([true, false, false])
    expect(w.find('[data-testid="recognition-prompt"]').exists()).toBe(true)
    expect(w.find('[data-testid="recognition-empty"]').exists()).toBe(true)
  })
})

describe('RecognitionGate — dialog and back', () => {
  it('test_gateOwnLiveRegion_isOnlyNeveDialog', async () => {
    // 盤被 stub 掉：這裡只驗 gate 自己沒有第二個 live region。真頁面上每盤 chess-board 另有自己的播報區。
    // Arrange
    const w = mountGate()
    await start(w)

    // Assert
    expect(w.findAll('[aria-live]')).toHaveLength(1)
    expect(w.get('[data-testid="neve-dialog"]').attributes('aria-live')).toBe('polite')
  })

  it('test_back_replacesToBackTo', async () => {
    // Arrange
    const w = mountGate()

    // Act
    await w.get('[data-testid="task-top-row-back"]').trigger('click')

    // Assert
    expect(replace).toHaveBeenCalledWith('/learn/concepts')
  })
})
