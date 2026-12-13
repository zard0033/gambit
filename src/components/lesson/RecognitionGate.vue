<script lang="ts">
// Pure swipe-direction decision (extracted for unit testing, D2b). Horizontal displacement >48px
// and greater than the vertical component counts as a swipe; dx<0 (finger moves left) → 'next',
// dx>0 → 'prev'. Mirrors onBubbleTouchEnd's threshold exactly.
export function shouldSwipe(dx: number, dy: number): 'prev' | 'next' | null {
  if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'next' : 'prev'
  return null
}

/**
 * Neve's interim line after a real board is declared empty while the round is still open. Spec
 * §15.4 says the miss is only surfaced once the round settles and never names which board, so this
 * says neither right nor wrong — it just acknowledges and points to the other boards (decisions-pending P4).
 */
export const MISSED_ACK = '記下了。先看看其他盤。'
</script>

<script setup lang="ts">
/**
 * Recognition Gate — the deepening's third step as a judgement field (quick-specs/
 * concept-deepening-page.md §15). A silent carousel of full-size boards: the player decides per
 * board whether the concept's tactic is present (play it) or absent (press「這裡沒有」), with no
 * on-board hint. Trains recognition, not execution.
 *
 * Verdict state machine (§15.4):
 *   real  → play expectedMove = correct | press「沒有」= missed (recorded, never named)
 *   decoy → press「沒有」= correct       | play temptMove = trap (demo refutation, must re-judge)
 * Pass = every board 'correct'. When a round settles with a missed real board, Neve surfaces
 * 「還有一手在等你」(without naming which) and reopens the missed board. `complete(unaided)` fires
 * once all boards are correct; unaided = no miss, no trap, no aid the whole way (drives epiphany).
 */
import { ref, reactive, computed, nextTick, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowRight, ChevronLeft, ChevronRight, Ban } from 'lucide-vue-next'
import RecognitionBoard from '@/components/lesson/RecognitionBoard.vue'
import { Button } from '@/components/ui/button'
import { TaskTopRow, NeveDialog } from '@/components/ui/gambit'
import { RECOGNITION_COMPLETE_LINGER_MS } from '@/config/learning-loop-tuning'
import type { RecognitionSet } from '@/types/recognition'

const props = withDefaults(
  defineProps<{
    set: RecognitionSet
    title: string
    backTo: string
    backLabel: string
    playerColor?: 'white' | 'black'
  }>(),
  { playerColor: 'white' },
)

const emit = defineEmits<{ complete: [unaided: boolean] }>()

const router = useRouter()

type Verdict = 'pending' | 'correct' | 'missed' | 'trap'
const boards = computed(() => props.set.boards)
const idx = ref(0)
// Initialised once. Load-bearing invariant: this component is remounted per conceptId (RouterView
// :key=route.fullPath), so props.set never mutates under a live instance — verdicts/idx/everMisjudged
// need no re-sync. A future router refactor dropping that key must add watch(() => props.set, reset).
const verdicts = reactive<Verdict[]>(boards.value.map(() => 'pending'))
// Any miss or trap anywhere → the run wasn't unaided (no epiphany). Sticky once set.
const everMisjudged = ref(false)
const showMissedHint = ref(false)
let _completed = false

const current = computed(() => boards.value[idx.value])
const currentVerdict = computed(() => verdicts[idx.value])

// Neve's per-board feedback, shown once the current board is judged (pending = no feedback).
const feedback = computed<string | null>(() => {
  const b = current.value
  const v = currentVerdict.value
  if (v === 'correct') return b.kind === 'real' ? b.successText : b.emptyText
  if (v === 'trap' && b.kind === 'decoy') return b.trapText
  if (v === 'missed') return MISSED_ACK
  return null
})

// The board's「這裡沒有」declaration lives in Neve's bubble — the gate forwards it to the active
// board's exposed declareEmpty(). Boards are collected by index via a function ref.
const boardRefs = ref<{ declareEmpty: () => void }[]>([])
function setBoardRef(el: unknown, i: number): void {
  if (el) boardRefs.value[i] = el as { declareEmpty: () => void }
}
function declareCurrentEmpty(): void {
  boardRefs.value[idx.value]?.declareEmpty()
}

// Bubble hierarchy (Eason): Neve's question is narration (folds into the teaching text, not blown
// up); the player's colour is the ACT-ON state — that's the emphasised chip. How-to is the quiet tail.
const turnColor = computed(() => (props.playerColor === 'black' ? '黑方' : '白方'))

function onJudge(i: number, result: 'correct' | 'missed' | 'trap'): void {
  showMissedHint.value = false // clear any prior「還有一手」before re-evaluating the round
  if (result === 'correct') {
    verdicts[i] = 'correct'
  } else if (result === 'missed') {
    verdicts[i] = 'missed'
    everMisjudged.value = true
  } else {
    verdicts[i] = 'trap'
    everMisjudged.value = true
  }
  checkRound()
}

function checkRound(): void {
  // Explicit `: boolean` opts out of TS 5.5 inferred type predicates — otherwise `every` narrows
  // `verdicts` to ('correct'|'missed')[] and the reopen-as-pending write below fails to typecheck.
  if (verdicts.every((v): boolean => v === 'correct')) {
    finish()
    return
  }
  // Round "settles" only when nothing is pending or mid-trap. A missed real board then surfaces
  // 「還有一手」and reopens — without naming which (Eason: choice A).
  const settled = verdicts.every((v): boolean => v === 'correct' || v === 'missed')
  if (settled && verdicts.some((v) => v === 'missed')) {
    showMissedHint.value = true
    verdicts.forEach((v, k) => { if (v === 'missed') verdicts[k] = 'pending' })
    // Slide the player back to the first reopened board so the retry path is obvious.
    const first = verdicts.findIndex((v) => v === 'pending')
    if (first >= 0) idx.value = first
  }
}

function finish(): void {
  if (_completed) return
  _completed = true
  // Let the final board's feedback bubble breathe before the wrap-up overlay covers it
  // (iPhone 複驗 2026-07-11). Pacing, not motion — kept under prefers-reduced-motion too.
  _lingerTimer = window.setTimeout(() => emit('complete', !everMisjudged.value), RECOGNITION_COMPLETE_LINGER_MS)
}

let _lingerTimer: number | undefined
onBeforeUnmount(() => { if (_lingerTimer !== undefined) window.clearTimeout(_lingerTimer) })

function go(delta: number): void {
  if (showIntro.value) return
  const next = idx.value + delta
  if (next >= 0 && next < boards.value.length) idx.value = next
}

// 氣泡卡上的左右滑切盤（M2）：手勢區放氣泡、不放棋盤——棋盤的 pointer 事件歸 chessground
// （tap-to-move / drag）。水平位移 >48px 且大於垂直分量才算滑，按鈕點擊不受影響；chevron 保留。
let touchX = 0
let touchY = 0
function onBubbleTouchStart(e: TouchEvent): void {
  touchX = e.touches[0].clientX
  touchY = e.touches[0].clientY
}
function onBubbleTouchEnd(e: TouchEvent): void {
  const dx = e.changedTouches[0].clientX - touchX
  const dy = e.changedTouches[0].clientY - touchY
  const dir = shouldSwipe(dx, dy)
  if (dir === 'next') go(1)
  else if (dir === 'prev') go(-1)
}

// The intro is Neve's first line in the dialog (persona: her words always live in the dialog). No
// board accepts input until「換我判斷」— the first board then goes active and takes the same 360ms
// reapplyFen + resize path as boards 2/3 (RecognitionBoard's active watch).
const showIntro = ref(true)
const promptEl = ref<HTMLElement | null>(null)
async function startJudging(): Promise<void> {
  showIntro.value = false
  // 按鈕被 v-if 拿掉，焦點會掉回 body；移到提問，鍵盤與讀屏使用者從這裡接著走。
  await nextTick()
  promptEl.value?.focus({ preventScroll: true })
}
</script>


<template>
  <div class="flex h-dvh flex-col bg-surface-deep text-ink-on-deep">
    <TaskTopRow :title="title" :back-label="backLabel" @back="router.replace(backTo)" />

    <!-- 手機：頂列 → 棋盤 → 對話框；桌機（≥md）：左盤右對話框，同 PlayView 的骨架。
         每一格自帶左右 1rem（給木框陰影），所以桌機的邊距與欄距各扣 1rem，視覺上等於 PlayView 的 p-6／gap-6。 -->
    <div class="flex min-h-0 flex-1 flex-col md:m-auto md:flex-none md:flex-row md:items-start md:gap-2 md:px-2 md:py-6">
      <!-- Carousel：一次一盤，只移動整排盤、不改盤的大小。外框寬＝木框寬度公式＋2rem（每格 px-4），
           木框寬 F＝max(13rem, min(100vw−2rem, 28rem, 100dvh−21.25rem))；21.25rem＝頂列 3.5rem＋盤下 1.25rem
           ＋對話框下緣 0.75rem＋最高的對話框（整輪判完、回到漏看的那一盤，fork／mate 實量 250px（15.625rem），再留 2px）。≥sm 的下限照 PlayView
           （chess-board.vue 在 sm 以上自帶 min-w 352px）。只在水平方向 clip（overflow-x: clip），
           上下的木框陰影照樣畫得出來；pb-5 是盤與對話框之間的距離，也讓下方陰影落在深青底上。 -->
      <div
        class="mx-auto w-[max(15rem,min(100vw,30rem,100dvh_-_19.25rem))] shrink-0 overflow-x-clip pb-5 sm:w-[max(25.5rem,min(100vw,30rem,100dvh_-_19.25rem))] md:mx-0 md:w-[max(25.5rem,min(74vh_+_2rem,100vw_-_24rem,58rem))] md:pb-0"
        data-testid="recognition-carousel"
      >
        <div
          class="flex transition-transform duration-300 ease-out motion-reduce:transition-none"
          :style="{ transform: `translateX(-${idx * 100}%)` }"
        >
          <div
            v-for="(b, i) in boards"
            :key="i"
            class="flex w-full shrink-0 justify-center"
            :inert="i !== idx"
            data-testid="recognition-slide"
          >
            <RecognitionBoard
              :ref="(el) => setBoardRef(el, i)"
              :board="b"
              :player-color="playerColor"
              :active="!showIntro && i === idx"
              :locked="verdicts[i] === 'correct'"
              @judge="onJudge(i, $event)"
            />
          </div>
        </div>
      </div>

      <!-- Neve 對話框：內容高、不撐滿。滑動手勢綁在這裡、不綁在棋盤上——棋盤的 pointer 事件歸 chessground。
           讀屏播報靠 NeveDialog 根上的 aria-live（常駐節點、只換裡面的字）。 -->
      <div class="shrink-0 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:w-80 md:p-0">
        <NeveDialog
          tone="light"
          @touchstart.passive="onBubbleTouchStart"
          @touchend.passive="onBubbleTouchEnd"
        >
          <template #nav>
            <!-- 開場時先藏起來但保留位置，開場前後對話框不跳。 -->
            <div class="flex items-center gap-2" :class="showIntro ? 'invisible' : ''">
              <button
                type="button"
                aria-label="上一盤"
                class="flex size-11 items-center justify-center rounded-full text-ink-muted transition-colors hover:text-ink disabled:opacity-30"
                :disabled="idx === 0"
                @click="go(-1)"
              ><ChevronLeft :size="18" :stroke-width="1.8" /></button>
              <div class="flex items-center gap-1.5" aria-hidden="true">
                <span
                  v-for="(v, i) in verdicts"
                  :key="i"
                  class="size-2 rounded-full transition-colors"
                  :class="[
                    v === 'pending' ? 'bg-ink/15' : 'bg-primary',
                    i === idx ? 'ring-2 ring-primary/40 ring-offset-1 ring-offset-surface-card' : '',
                  ]"
                  data-testid="recognition-dot"
                />
              </div>
              <button
                type="button"
                aria-label="下一盤"
                class="flex size-11 items-center justify-center rounded-full text-ink-muted transition-colors hover:text-ink disabled:opacity-30"
                :disabled="idx === boards.length - 1"
                @click="go(1)"
              ><ChevronRight :size="18" :stroke-width="1.8" /></button>
            </div>
          </template>

          <!-- 開場：Neve 先說這次不一樣，按「換我判斷」才開始（之前所有盤都不收走子）。 -->
          <template v-if="showIntro">
            <p data-testid="recognition-intro" class="font-lesson text-base leading-relaxed text-ink">{{ set.intro }}</p>
            <Button
              class="mt-3 h-11 min-h-11 w-full justify-center gap-2 text-sm"
              data-testid="recognition-start"
              @click="startJudging"
            >換我判斷 <ArrowRight :size="16" :stroke-width="1.8" aria-hidden="true" /></Button>
          </template>

          <template v-else>
            <!-- 整輪判完有漏看：重開那一盤，不點破是哪一盤。 -->
            <p
              v-if="showMissedHint"
              data-testid="recognition-missed"
              class="mb-2 font-lesson text-base leading-relaxed text-ink"
            >{{ set.missedHint }}</p>

            <!-- 未判定：主問（執色併提問一句）＋小字引導。 -->
            <template v-if="currentVerdict === 'pending'">
              <p ref="promptEl" tabindex="-1" data-testid="recognition-prompt" class="font-lesson text-base leading-relaxed text-ink outline-none">
                你執<span class="font-bold">{{ turnColor }}</span>，{{ set.prompt }}
              </p>
              <p class="mt-1 font-sans text-label text-ink-muted">有的話走出來，沒有的話就按「這裡沒有」。</p>
            </template>

            <!-- 已判定：Neve 回饋。誘餌走錯仍可重判（見下方鈕）；真盤按了「這裡沒有」只先記下、不說對錯。 -->
            <p
              v-else
              data-testid="recognition-feedback"
              class="font-lesson text-base leading-relaxed text-ink"
            >{{ feedback }}</p>

            <!-- 「這裡沒有」：未判定與誘餌走錯時才在；判對、或真盤已按過「這裡沒有」就收起。 -->
            <Button
              v-if="currentVerdict === 'pending' || currentVerdict === 'trap'"
              variant="outline"
              class="mt-3 h-11 min-h-11 w-full justify-center gap-2 text-sm transition active:scale-[0.98]"
              data-testid="recognition-empty"
              @click="declareCurrentEmpty"
            ><Ban :size="16" :stroke-width="1.8" aria-hidden="true" /> 這裡沒有</Button>
          </template>
        </NeveDialog>
      </div>
    </div>
  </div>
</template>
