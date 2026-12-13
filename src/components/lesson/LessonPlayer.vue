<script setup lang="ts">
/**
 * Shared step-playing engine for the lesson player and the concept deepening page
 * (quick-specs/concept-deepening-page.md §3). Owns the board geometry, per-step interaction
 * (hint / reveal / retry / prev / next), the coach typewriter bubble, and the finished
 * transition. Caller-specific bits — guard, progress write, back target, the wrap-up card and
 * its footer actions — stay in the thin wrapper view and arrive via props / slots:
 *   - props: steps / title / subtitle / playerColor / scenario / backTo / backLabel
 *   - emit:  complete  (fired once when the player taps the final 完成 button)
 *   - slots: #completion-card, #completion-actions
 */
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowLeft, ArrowRight, RotateCw, Lightbulb, Check, X } from 'lucide-vue-next'
import ChessBoard from '@/components/chess-board.vue'
import MoveAnnotationDisplay from '@/components/move-annotation-display.vue'
import { Button } from '@/components/ui/button'
import { TaskTopRow, WoodFrame, NeveDialog } from '@/components/ui/gambit'
import type { LessonStep } from '@/types/lesson'
import type { Annotation } from '@/modules/move-annotation/annotation-types'
import type { MoveMadePayload } from '@/composables/use-chess-board'
import type { Rect } from '@/utils/board-geometry'

const props = withDefaults(
  defineProps<{
    steps: LessonStep[]
    title: string
    /** 頂列標題下的一行副標（課程給「第一章 · 章名」；深化不給）。 */
    subtitle?: string
    playerColor?: 'white' | 'black'
    scenario?: string
    backTo: string
    backLabel: string
    /** 'inline' (default) swaps the coach bubble to the wrap-up card (lessons' certificate).
     *  'overlay' keeps the board/bubble on screen and lets the caller pop its own modal on
     *  @complete — 深化頁 uses this for its essence wrap-up popup. */
    completionMode?: 'inline' | 'overlay'
  }>(),
  { subtitle: undefined, playerColor: 'white', scenario: undefined, completionMode: 'inline' },
)

// `complete` reports whether the player finished without ANY aid (no wrong move / hint / reveal) —
// the deepen wrap-up uses it for Neve's "you saw it yourself" acknowledgment.
const emit = defineEmits<{ complete: [unaided: boolean] }>()

const router = useRouter()

// 返回用 replace（同 1a 的 PlayView／MemoryView）：瀏覽器上一頁不會再回到已離開的任務頁，
// 也不依賴 iOS standalone 空堆疊時靜默失效的 history.back()。落點由呼叫端依來源決定。
function goBack(): void {
  void router.replace(props.backTo)
}

const playerColor = computed<'white' | 'black'>(() => props.playerColor ?? 'white')

const stepIndex = ref(0)
const currentStep = computed<LessonStep | null>(() => props.steps[stepIndex.value] ?? null)
const isInteractive = computed(() => !!currentStep.value?.expectedMove)
const isLastStep = computed(() => stepIndex.value >= props.steps.length - 1)

// The side to move this step = the side the player moves with — name it so a bare「輪到你了」
// isn't ambiguous about colour (mirrors 試煉's turn indicator). Derived from the step FEN.
const turnLabel = computed(() => (currentStep.value?.fen?.split(' ')[1] === 'b' ? '黑方' : '白方'))

// Per-step interaction state — reset whenever the step changes.
const solved = ref(false)
const wrongMove = ref<{ from: string; to: string } | null>(null)
const everWrong = ref(false)
const hintShown = ref(false)
const answerRevealed = ref(false)
// A legal-but-not-taught move (softRejects) → Neve's gentle redirect; not a mistake.
const gentleNote = ref<string | null>(null)

// Session-level (NOT reset per step): did the player lean on any aid — a wrong move, a hint, or the
// answer reveal — anywhere in this run? Drives the deepen wrap-up's "you saw it unaided" line.
const usedAidThisSession = ref(false)

watch(stepIndex, async () => {
  solved.value = false
  wrongMove.value = null
  everWrong.value = false
  hintShown.value = false
  answerRevealed.value = false
  gentleNote.value = null
  // Force the board onto the new step's FEN even when it's an identical string to the previous
  // step (Vue won't re-fire watch(props.fen); the player's last move would otherwise stay on the
  // board — 上一步沒把棋子移回修正).
  await nextTick()
  board.value?.reapplyFen()
})

// Board key is stable (NOT the step) so stepping never remounts the board — chessground
// syncs each step's FEN via setPosition (smooth), instead of a full rebuild that replays the
// piece entry animation (上一步/下一步換步棋盤 dash 修正).
const boardDisabled = computed(() => !isInteractive.value || solved.value || !!wrongMove.value)

const board = ref<{
  boardRef: HTMLElement | null
  squareToRect: (s: string) => Rect | null
  resetPosition: () => void
  rejectMove: (payload: MoveMadePayload, stillValid: () => boolean) => Promise<void>
  reapplyFen: () => void
} | null>(null)
const geomTick = ref(0)
const boardEl = computed<HTMLElement | null>(() => {
  void geomTick.value
  return board.value?.boardRef ?? null
})
const boardSizePx = computed(() => {
  void geomTick.value
  return boardEl.value?.offsetWidth ?? 0
})
function squareToRect(square: string): Rect | null {
  void geomTick.value
  return board.value?.squareToRect?.(square) ?? null
}

let _boardRO: ResizeObserver | null = null
onMounted(async () => {
  await nextTick()
  geomTick.value++
  // Recompute overlay geometry (wrong-tint / ✓✗ badges / boardSizePx) when the board resizes —
  // viewport rotate or useBoardFit width change otherwise leaves them on stale coords.
  const el = board.value?.boardRef
  if (el) {
    _boardRO = new ResizeObserver(() => geomTick.value++)
    _boardRO.observe(el)
  }
})
onBeforeUnmount(() => {
  _boardRO?.disconnect()
  _boardRO = null
})

// Annotations: highlights always show; arrows only on narration steps or after answer revealed.
const annotations = computed<Annotation[]>(() => {
  const step = currentStep.value
  if (!step) return []
  const out: Annotation[] = []
  for (const sq of step.highlights ?? []) {
    out.push({ kind: 'highlight', role: 'keySquare', square: sq })
  }
  // Once solved, drop the answer arrow — the player already made the move (走子後箭頭消失).
  const showArrows = !isInteractive.value || (answerRevealed.value && !solved.value)
  if (showArrows) {
    for (const a of step.arrows ?? []) {
      out.push({ kind: 'arrow', role: 'bestMove', from: a.orig, to: a.dest })
    }
  }
  return out
})

// Wrong-move square tint geometry.
const wrongGeom = computed(() => {
  void geomTick.value
  const wm = wrongMove.value
  if (!wm) return null
  const from = squareToRect(wm.from)
  const to = squareToRect(wm.to)
  return from && to ? { from, to } : null
})

function cornerBadge(square: string | undefined) {
  void geomTick.value
  if (!square) return null
  const r = squareToRect(square)
  if (!r) return null
  const size = Math.max(18, r.width * 0.42)
  return { left: r.x + r.width - size / 2, top: r.y - size / 2, size }
}
const wrongBadge = computed(() => (wrongMove.value ? cornerBadge(wrongMove.value.to) : null))
const correctBadge = computed(() =>
  solved.value ? cornerBadge(currentStep.value?.expectedMove?.to) : null,
)

function handleMove(payload: MoveMadePayload): void {
  const exp = currentStep.value?.expectedMove
  if (!exp || solved.value || wrongMove.value) return
  const correct =
    payload.from === exp.from &&
    payload.to === exp.to &&
    (exp.promotion === undefined || payload.promotion === exp.promotion)
  if (correct) {
    solved.value = true
    gentleNote.value = null
    return
  }
  // Legal but not the taught move (e.g. d4 in the e4 lesson): gentle redirect, no penalty.
  const soft = currentStep.value?.softRejects?.find(
    (s) => s.from === payload.from && s.to === payload.to,
  )
  if (soft) {
    gentleNote.value = soft.note
    // slide the piece home, board stays on the step's FEN
    const step = stepIndex.value
    void board.value?.rejectMove(payload, () => stepIndex.value === step && !solved.value)
    return
  }
  wrongMove.value = { from: payload.from, to: payload.to }
  everWrong.value = true
  usedAidThisSession.value = true
}

function retry(): void {
  wrongMove.value = null
  board.value?.resetPosition() // snap the wrong piece home without remounting (no entry-animation replay)
}

// A wrong move that matches this step's trapFeedback → show its bespoke teaching in place of the
// generic hint (e.g. the Qg3 stalemate one square from mate). null for any other wrong move.
const trapNote = computed<string | null>(() => {
  const wm = wrongMove.value
  const tf = currentStep.value?.trapFeedback
  if (!wm || !tf) return null
  return wm.from === tf.from && wm.to === tf.to ? tf.text : null
})

const canAdvance = computed(() => !isInteractive.value || solved.value)
const lightbulbGlowing = computed(
  () => everWrong.value && !wrongMove.value && !solved.value && !hintShown.value,
)

// 對話框自動捲：換步、或提示／回饋／成功訊息新增時，把焦點維持在最新內容。
const coachScroll = ref<HTMLElement | null>(null)
function scrollCoachToBottom(): void {
  const el = coachScroll.value
  if (el) el.scrollTop = el.scrollHeight
}
watch(
  [stepIndex, hintShown, wrongMove, answerRevealed, solved, gentleNote],
  async () => {
    await nextTick()
    scrollCoachToBottom()
  },
)

// ── Wrap-up: in-bubble finish. The card content + footer actions come from the wrapper via slots. ──
// 課末不跳彈窗：最後一步按「完成」才就地切成收尾。必須由使用者明確觸發——不能在「走到最後一步」自動完成，
// 否則敘述型 5/5 會被秒跳過（4/5 走對就快轉）。
const finished = ref(false) // inline mode only: swaps the bubble to the wrap-up card

// 對話框欄：作答中貼著棋盤（桌機與盤等高、w-80）；完成後棋盤收起，收尾卡置中、桌機放寬到 w-104。
const DIALOG_COL_CLASS = {
  playing: 'items-start md:w-80 md:self-stretch',
  finished: 'items-center md:w-104',
} as const
let _completed = false
function complete(): void {
  if (_completed) return
  _completed = true
  const unaided = !usedAidThisSession.value
  if (props.completionMode === 'inline') {
    finished.value = true
    nextTick().then(scrollCoachToBottom)
  }
  // overlay mode leaves the board/bubble in place; the caller pops its own modal on this event.
  emit('complete', unaided)
}

function next(): void {
  stepIndex.value++
}
function prev(): void {
  if (stepIndex.value > 0) stepIndex.value--
}
</script>

<template>
  <div class="flex h-dvh flex-col bg-surface-deep text-ink-on-deep">
    <!-- 任務頁骨架（同 1a 的 PlayView）：頂列 → 木盤 → Neve 對話框；桌機（≥md）左盤右框、兩欄同高。
         固定視口高 flex column：對話框內文自捲、動作列釘在對話框底，按鈕永遠可見。
         註解放在根元素裡：放在 template 根層會讓元件變成多根節點，route 的 out-in Transition 在 dev 下整頁空白。 -->
    <TaskTopRow :title="title" :subtitle="subtitle" :back-label="backLabel" @back="goBack" />

    <div class="flex min-h-0 flex-1 flex-col md:m-auto md:flex-none md:flex-row md:gap-6 md:p-6">
      <!-- 棋盤寬度只用寬度公式設上限（PlayView 同一套）：手機另扣掉「頂列＋對話框最小高度」(21rem：
           頂列 3.5＋上下間距 1.5＋對話框 16＝名牌列 54px、三行文楷 96px、內距與動作列約 106px)，
           矮螢幕盤跟著縮、不小於 15rem。≥sm 下限 23.5rem（chess-board.vue 在 sm 以上自帶 min-w 352px）。
           不用 max-w 依高度硬縮（technical-preferences 棋盤護欄）。 -->
      <div
        v-if="!finished"
        class="mx-auto w-[max(15rem,min(100vw_-_2rem,28rem,100dvh_-_21rem))] shrink-0 sm:w-[max(23.5rem,min(100vw_-_2rem,28rem,100dvh_-_21rem))] md:mx-0 md:w-[max(23.5rem,min(74vh,100vw_-_26rem,56rem))]"
      >
        <!-- 標註層、走錯色塊與 ✓／✗ 角標都是 absolute，貼著 WoodFrame 內層的 relative board-fit。 -->
        <WoodFrame surface="deep">
          <ChessBoard
            ref="board"
            :fen="currentStep?.fen ?? ''"
            :player-color="playerColor"
            :disabled="boardDisabled"
            :coordinates="true"
            @move-made="handleMove"
          />

          <!-- Blue answer arrow / highlights -->
          <MoveAnnotationDisplay
            v-if="boardEl"
            :annotations="annotations"
            :evaluation="null"
            :square-to-rect="squareToRect"
            :board-ref="boardEl"
            :board-size-px="boardSizePx"
            :shaft-scale="0.5"
          />

          <!-- Wrong-move square tint (no arrow) -->
          <svg
            v-if="wrongGeom"
            class="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
            aria-hidden="true"
          >
            <rect
              :x="wrongGeom.from.x" :y="wrongGeom.from.y"
              :width="wrongGeom.from.width" :height="wrongGeom.from.height"
              fill="var(--color-danger)" opacity="0.18"
            />
            <rect
              :x="wrongGeom.to.x" :y="wrongGeom.to.y"
              :width="wrongGeom.to.width" :height="wrongGeom.to.height"
              fill="var(--color-danger)" opacity="0.32"
            />
          </svg>

          <!-- Corner badges: ✗ wrong / ✓ correct -->
          <div
            v-if="wrongBadge"
            class="pointer-events-none absolute z-10 flex items-center justify-center rounded-full bg-danger text-danger-fg shadow-button"
            :style="{ left: `${wrongBadge.left}px`, top: `${wrongBadge.top}px`, width: `${wrongBadge.size}px`, height: `${wrongBadge.size}px` }"
            aria-hidden="true"
          ><X :size="wrongBadge.size * 0.62" :stroke-width="3" /></div>
          <div
            v-if="correctBadge"
            class="pointer-events-none absolute z-10 flex items-center justify-center rounded-full bg-success text-success-fg shadow-button"
            :style="{ left: `${correctBadge.left}px`, top: `${correctBadge.top}px`, width: `${correctBadge.size}px`, height: `${correctBadge.size}px` }"
            aria-hidden="true"
          ><Check :size="correctBadge.size * 0.62" :stroke-width="3" /></div>
        </WoodFrame>
      </div>

      <!-- 對話框欄。手機：填滿棋盤下方的高度，框貼內容高、最高到欄底（內文自捲）。
           桌機：框絕對定位填滿這一欄，欄高跟著棋盤，所以框與盤等高。
           完成後棋盤收起，這一欄換成收尾卡、置中。 -->
      <div
        class="relative flex min-h-0 flex-1 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:flex-none md:p-0"
        :class="DIALOG_COL_CLASS[finished ? 'finished' : 'playing']"
      >
        <NeveDialog v-if="!finished" tone="light" class="flex max-h-full min-h-0 min-w-0 flex-1 flex-col md:absolute md:inset-0">
          <template #nav>
            <span class="font-num text-label text-ink-muted" data-testid="lesson-step-count">{{ stepIndex + 1 }} / {{ steps.length }}</span>
          </template>

          <!-- 可捲的內文（捲軸隱藏，靠動作列上緣漸層暗示）。Neve 說的話一律文楷，用段落間距分開；
               對錯的視覺訊號交給棋盤上的 ✓／✗ 角標與走錯色塊。 -->
          <div ref="coachScroll" class="coach-scroll min-h-0 flex-1 overflow-y-auto pb-3">
            <p
              v-if="stepIndex === 0 && scenario"
              class="mb-3 font-lesson text-base leading-loose text-ink"
            >{{ scenario }}</p>

            <p class="font-lesson text-base leading-loose text-ink">{{ currentStep?.text }}</p>

            <!-- 走錯（按鈕在下方釘底動作列） -->
            <template v-if="wrongMove">
              <p class="mt-3 font-lesson text-base leading-loose text-ink" data-testid="lesson-wrong-note">這一步不是答案。{{ trapNote || currentStep?.hint || '' }}</p>
              <p v-if="answerRevealed" class="mt-2 font-sans text-label text-ink-muted">
                答案箭頭已畫在棋盤上——點「重試」後照著走。
              </p>
            </template>

            <template v-else-if="isInteractive && !solved">
              <p class="mt-3 font-sans text-base leading-relaxed text-ink-muted">你執<span class="font-bold">{{ turnLabel }}</span>，在棋盤上走一步。</p>
              <!-- 軟引導：走了合理但非本課的一步（如 e4 課走 d4），溫和帶回、不算錯 -->
              <p v-if="gentleNote" class="mt-3 font-lesson text-base leading-loose text-ink">{{ gentleNote }}</p>
              <template v-if="hintShown">
                <p class="mt-3 font-lesson text-base leading-loose text-ink">{{ currentStep?.hint }}</p>
                <p v-if="answerRevealed" class="mt-2 font-sans text-label text-ink-muted">答案已畫在棋盤上——照著箭頭走走看。</p>
              </template>
            </template>

            <p v-if="solved && currentStep?.successText" class="mt-3 font-lesson text-base leading-loose text-ink">{{ currentStep.successText }}</p>
          </div>

          <!-- 動作列：釘在對話框底，永遠可見。上緣分隔線 + 漸層（暗示上方內文可捲）。 -->
          <div class="relative shrink-0 border-t border-line-subtle pt-3 before:pointer-events-none before:absolute before:inset-x-0 before:-top-5 before:h-5 before:bg-linear-to-t before:from-surface-card before:to-transparent">
            <!-- 提示＋上一步＋下一步同列時，桌機對話框內容寬只有 288px：按鈕用 px-3（不是 sm 預設的 px-4）才放得下。 -->
            <div class="flex items-center gap-2">
              <!-- 走錯：只留 揭曉答案 + 重試（重試靠右為主行動），不顯示上一步／下一步 -->
              <template v-if="wrongMove">
                <div class="flex-1" />
                <Button v-if="!answerRevealed" variant="secondary" size="sm" class="text-sm" @click="answerRevealed = true; usedAidThisSession = true">揭曉答案</Button>
                <Button variant="secondary" size="sm" class="text-sm" data-testid="lesson-retry" @click="retry"><RotateCw :size="15" :stroke-width="1.8" /> 重試</Button>
              </template>

              <template v-else>
                <!-- 互動提示狀態：提示按下後「替換」成揭曉答案（非並存） -->
                <template v-if="isInteractive && !solved">
                  <Button
                    v-if="!hintShown"
                    variant="outline"
                    size="sm"
                    class="border-hint-ring bg-hint-light px-3 text-sm text-hint-fg hover:bg-hint-ring"
                    :class="{ 'lightbulb-glow': lightbulbGlowing }"
                    @click="hintShown = true; usedAidThisSession = true"
                  >
                    <Lightbulb :size="15" :stroke-width="1.8" /> 提示
                  </Button>
                  <Button
                    v-else-if="!answerRevealed"
                    size="sm"
                    class="bg-hint-ring text-sm text-hint-fg hover:bg-hint"
                    @click="answerRevealed = true; usedAidThisSession = true"
                  >揭曉答案</Button>
                </template>

                <div class="flex-1" />

                <Button
                  v-if="stepIndex > 0"
                  variant="secondary"
                  size="sm" class="px-3 text-sm"
                  @click="prev"
                ><ArrowLeft :size="15" :stroke-width="1.8" /> 上一步</Button>
                <Button
                  v-if="!isLastStep"
                  size="sm" class="px-3 text-sm"
                  variant="default"
                  :disabled="!canAdvance"
                  @click="next"
                >下一步 <ArrowRight :size="16" :stroke-width="1.8" /></Button>
                <Button
                  v-else
                  size="sm" class="text-sm"
                  variant="default"
                  :disabled="!canAdvance"
                  @click="complete"
                ><Check :size="16" :stroke-width="1.8" /> 完成</Button>
              </template>
            </div>
          </div>
        </NeveDialog>

        <!-- 課末收尾卡：不是 Neve 在說話，所以不用 NeveDialog、沒有名牌；外框與對話框同款。
             內容與動作由 caller 提供（入門課＝證書；深化頁走 overlay，不會到這裡）。 -->
        <div
          v-else
          class="flex max-h-full min-h-0 min-w-0 flex-1 flex-col rounded-card bg-surface-card p-3.75 text-ink shadow-on-deep"
          data-testid="lesson-finish-card"
        >
          <div ref="coachScroll" class="coach-scroll flex min-h-0 flex-1 flex-col justify-center overflow-y-auto">
            <div class="lesson-complete flex flex-col items-center py-5 text-center">
              <slot name="completion-card" />
            </div>
          </div>
          <div class="relative shrink-0 border-t border-line-subtle pt-3 before:pointer-events-none before:absolute before:inset-x-0 before:-top-5 before:h-5 before:bg-linear-to-t before:from-surface-card before:to-transparent">
            <div class="flex items-center gap-2">
              <slot name="completion-actions" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Coach bubble scrolls when narration is long; hide the scrollbar — the gradient fade is the cue. */
.coach-scroll {
  scrollbar-width: none;
}
.coach-scroll::-webkit-scrollbar {
  display: none;
}
/* 完成收尾卡入場：250ms ease-settle，只動 opacity + translateY、不回彈（keyframes 無法用 utility 表達）。 */
@keyframes lesson-complete-in {
  from { opacity: 0; transform: translateY(8px); }
  to   { opacity: 1; transform: translateY(0); }
}
.lesson-complete {
  animation: lesson-complete-in 250ms var(--ease-settle) both;
}
@media (prefers-reduced-motion: reduce) {
  .lesson-complete {
    animation: none;
  }
}
/* 提示鈕光圈：靜態光圈畫在 ::after，動畫只動 opacity（box-shadow 動畫禁止；偽元素無法用 utility 表達）。 */
@keyframes lightbulb-glow {
  0%, 100% { opacity: 0; }
  50%      { opacity: 1; }
}
.lightbulb-glow {
  position: relative;
}
.lightbulb-glow::after {
  content: "";
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--color-hint) 45%, transparent);
  opacity: 0;
  pointer-events: none;
  animation: lightbulb-glow 1.1s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .lightbulb-glow::after {
    animation: none;
    opacity: 1;
  }
}
</style>
