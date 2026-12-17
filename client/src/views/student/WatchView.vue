<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';
import VideoRating from '../../components/VideoRating.vue';

const { locale, t, te } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);
const id = useRoute().params.id;

const data = ref(null);
const error = ref('');
const starting = ref(false);
const checkpoints = ref([]);
const answered = ref(new Set());
const active = ref(null);
const aiLoading = ref(false);
const rated = ref(false); // الطالب قيّم الفيديو؟ (شرط فتح الملخص والبطاقات)
const aiUnlocked = computed(() => (state.completed && rated.value) || !!data.value?.isOwner);
const aiResult = ref(null);

async function generateSummary() {
  aiLoading.value = true;
  try {
    const { data } = await api.post('/ai/tools', {
      feature: 'video_summary',
      language: locale.value === 'ar' ? 'ar' : 'en',
      payload: {
        videoId: id
      }
    });
    aiResult.value = data.result;
    
       } catch (e) {
    const c = errCode(e);
    error.value = te('errors.' + c) ? t('errors.' + c) : L('تعذر إنشاء الملخص.', 'Could not generate the summary.');
       }finally {
    aiLoading.value = false;
  }
}

async function generateFlashcards() {
  aiLoading.value = true;
  try {
    const { data } = await api.post('/ai/tools', {
      feature: 'flashcards',
      language: locale.value === 'ar' ? 'ar' : 'en',
      payload: {
        videoId: id
      }
    });
    aiResult.value = data.result;
  } catch (e) {
      const c = errCode(e);
      error.value = te('errors.' + c) ? t('errors.' + c) : L('تعذر إنشاء البطاقات .', 'Could not generate the flashcards.');
  } finally {
    aiLoading.value = false;
  }
}

const quiz = reactive({
  choice: null,
  result: null,
  busy: false,
  left: 60,
  expiresAt: null,
  attemptsUsed: 0,
  feedback: ''
});
const state = reactive({ playing: false, time: 0, duration: 0, maxPos: 0, completed: false, finishing: false, finishFailed: false });
const mount = ref(null);
let player = null, tickTimer = null, beatTimer = null, quizTimer = null;

const unlocked = computed(() => !!data.value?.video.provider);
const pct = computed(() => (state.duration ? Math.min(100, (state.time / state.duration) * 100) : 0));
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const ERR = {
  INSUFFICIENT_CREDITS: ['رصيدك مش كفاية. اشحن من المحفظة.', 'Not enough credits. Top up in your wallet.'],
  NOT_FINISHED: ['لازم تكمل الفيديو وتجاوب على كل الأسئلة.', 'Finish the video and answer every question first.'],
  NOT_FOUND: ['الفيديو غير موجود.', 'Video not found.'],
};
const errText = (c) => (ERR[c] ? L(...ERR[c]) : te('errors.' + c) ? t('errors.' + c) : L('حصلت مشكلة. حاول تاني.', 'Something went wrong. Please try again.'));

// ---------- player adapters (YouTube / mp4) ----------

async function createPlayer(media, startAt) {
  if (media.provider !== 'file' || !media.url) {
    throw new Error('INVALID_VIDEO_SOURCE');
  }

  const v = document.createElement('video');

  v.src = media.url;
  v.preload = 'metadata';
  v.playsInline = true;
  v.controls = false;
  v.disablePictureInPicture = true;
  v.playbackRate = 1;

  mount.value.replaceChildren(v);

  v.addEventListener('play', () => {
    state.playing = true;
  });

  v.addEventListener('pause', () => {
    state.playing = false;
  });

  v.addEventListener('ended', () => {
    state.playing = false;
  });

  v.addEventListener('ratechange', () => {
    if (v.playbackRate !== 1) {
      v.playbackRate = 1;
    }
  });

  await new Promise((resolve, reject) => {
    v.addEventListener('loadedmetadata', resolve, {
      once: true
    });

    v.addEventListener('error', reject, {
      once: true
    });
  });

  let lastGood = startAt;
  let programmatic = false;
  let unlockTimer = null;
  const moveTo = (t) => {
    const target = Math.max(0, t);
    if (Math.abs(v.currentTime - target) < 0.01) return;
    programmatic = true;
    lastGood = target;
    clearTimeout(unlockTimer);
    unlockTimer = setTimeout(() => { programmatic = false; }, 1500);
    v.currentTime = target;
  };

  v.addEventListener('timeupdate', () => {
    if (!v.seeking && !programmatic && Math.abs(v.currentTime - lastGood) < 3) lastGood = v.currentTime;
  });
  v.addEventListener('seeking', () => {
    if (programmatic) return;
    if (Math.abs(v.currentTime - lastGood) > 1.2) moveTo(lastGood);
  });
  v.addEventListener('seeked', () => {
    programmatic = false;
    lastGood = v.currentTime;
  });
  v.addEventListener('keydown', (e) => e.preventDefault());

  moveTo(startAt);

  return {
    play: () => v.play(),
    pause: () => v.pause(),
    seek: (t) => moveTo(t),
    time: () => v.currentTime,
    destroy: () => {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
  };
}

// ---------- flow ----------
const nextPending = () => checkpoints.value.find((c) => !answered.value.has(c.id)) || null;

function applyView(r) {
  data.value = r;
  checkpoints.value = r.checkpoints;
  answered.value = new Set(r.session?.answered || []);
  state.maxPos = r.session?.maxPosition || 0;
  state.completed = !!r.session?.completed;
  state.duration = r.video.durationSec;
}

async function initPlayer() {
  await nextTick();
  const gate = nextPending();

  const retryFrom = data.value.session?.retry?.from;

  const resume = retryFrom !== null &&
    retryFrom !== undefined
      ? retryFrom
      : Math.max(
          0,
          Math.min(
            state.maxPos,
            gate ? gate.at : state.maxPos
          ) - 3
        );

  player = await createPlayer(data.value.video, resume);
  state.time = resume;
  tickTimer = setInterval(onTick, 400);
  beatTimer = setInterval(() => { if (state.playing && !active.value) sendBeat(player.time()); }, 5000);
}

async function sendBeat(pos) {
  try { await api.post(`/videos/${id}/heartbeat`, { position: pos }); } catch {}
}

function updateQuizTime() {
  if (!quiz.expiresAt || quiz.result) return;

  const remaining = Math.max(
    0,
    quiz.expiresAt - Date.now()
  );

  quiz.left = Math.ceil(remaining / 1000);

  if (remaining <= 0) {
    stopQuizTimer();
    submitAnswer(true);
  }
}

function stopQuizTimer() {
  clearInterval(quizTimer);
  quizTimer = null;
}

function startQuizTimer(expiresAt) {
  stopQuizTimer();

  quiz.expiresAt = new Date(expiresAt).getTime();

  const update = () => {
    const remaining = Math.max(
      0,
      quiz.expiresAt - Date.now()
    );

    quiz.left = Math.ceil(remaining / 1000);

    if (remaining <= 0) {
      stopQuizTimer();

      if (!quiz.result && !quiz.busy) {
        submitAnswer(true);
      }
    }
  };

  update();

  quizTimer = setInterval(update, 200);
}

async function openQuiz(cp) {
  if (active.value) return;

  player.pause();
  player.seek(cp.at);

  await sendBeat(cp.at);

  active.value = cp;

  quiz.choice = null;
  quiz.result = null;
  quiz.feedback = '';
  quiz.attemptsUsed = 0;

  try {
    const { data: r } = await api.post(
      `/videos/${id}/checkpoints/${cp.id}/open`
    );

    if (r.alreadyCorrect) {
      answered.value = new Set([
        ...answered.value,
        cp.id
      ]);

      active.value = null;
      player.play();
      return;
    }

    quiz.attemptsUsed = r.attemptsUsed || 0;

    startQuizTimer(r.expiresAt);

  } catch (e) {
    error.value = errText(errCode(e));
    active.value = null;
    player.pause();
  }
}

function onTick() {
  if (!player || active.value) return;
  const t = player.time();
  state.time = t;
  const gate = nextPending();
  if (gate && t >= gate.at) { openQuiz(gate); return; }
  if (state.playing) state.maxPos = Math.max(state.maxPos, t);
  if (!gate && !state.completed && !state.finishing && !state.finishFailed && t >= state.duration - 1.5) finish();
}

async function submitAnswer(timedOut = false) {
  if (quiz.busy || quiz.result || !active.value) return;

  if (!timedOut && quiz.choice === null) return;

  quiz.busy = true;

  try {
    const { data: r } = await api.post(
      `/videos/${id}/checkpoints/${active.value.id}/answer`,
      {
        choice: timedOut ? null : quiz.choice,
        timedOut
      }
    );

    quiz.attemptsUsed = r.attemptsUsed ??
      quiz.attemptsUsed;

    if (r.correct) {
      stopQuizTimer();
      quiz.result = r;

      answered.value = new Set([
        ...answered.value,
        active.value.id
      ]);

      return;
    }

    if (r.final) {
      stopQuizTimer();
      quiz.result = r;
      return;
    }

    quiz.feedback = L(
      'الإجابة غير صحيحة. لديك محاولة أخيرة.',
      'Incorrect answer. You have one attempt remaining.'
    );

    quiz.choice = null;

  } catch (e) {
    error.value = errText(errCode(e));
  } finally {
    quiz.busy = false;
  }
}

function afterQuiz() {
  if (!quiz.result) return;

  const cp = active.value;
  const result = quiz.result;

  if (result.permanentlyFailed) {
    error.value = L(
      'لم يتم اجتياز السؤال بعد إعادة المحاولة. تواصلي مع الدعم.',
      'This checkpoint was not passed after the permitted retry. Contact support.'
    );
    return;
  }

  active.value = null;

  quiz.result = null;
  quiz.choice = null;
  quiz.feedback = '';

  if (result.correct) {
    player.seek(cp.at);
  } else {
    player.seek(result.rewindTo);
  }

  player.play();
}

async function finish() {
  state.finishing = true;
  player.pause();
  await sendBeat(state.duration);
  try { await api.post(`/videos/${id}/complete`); state.completed = true; }
  catch (e) { state.finishFailed = true; error.value = errText(errCode(e)); }
  finally { state.finishing = false; }
}

async function start() {
  starting.value = true; error.value = '';
  try { applyView((await api.post(`/videos/${id}/start`)).data); await initPlayer(); }
  catch (e) { error.value = errText(errCode(e)); }
  finally { starting.value = false; }
}

const toggle = () => { if (!player || active.value) return; state.playing ? player.pause() : player.play(); };
const onHidden = () => { if (document.hidden && state.playing) player?.pause(); };

onMounted(async () => {
  document.addEventListener('visibilitychange', onHidden);
  try {
    applyView((await api.get(`/videos/${id}`)).data);
    if (unlocked.value) await initPlayer();
  } catch (e) { error.value = errText(errCode(e)); }
});
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onHidden);
  clearInterval(tickTimer); clearInterval(beatTimer);
  try { player?.destroy(); } catch {}
  stopQuizTimer();
});
</script>

<template>
  <section class="page-wrap">
    <div v-if="error" class="alert error">{{ error }} <RouterLink v-if="error.includes('credits') || error.includes('رصيدك')" to="/wallet">{{ L('المحفظة', 'Wallet') }}</RouterLink></div>

    <div v-if="data" class="watch-layout">
      <div class="card-panel">
        <span class="eyebrow">{{ L('التعلّم / مشغّل الدرس', 'MY LEARNING / LESSON PLAYER') }}</span>
        <h1 style="margin: 6px 0 4px">{{ data.video.title }}</h1>
        <p class="muted"><RouterLink v-if="data.video.creatorId" :to="`/creators/${data.video.creatorId}`">{{ data.video.creatorName }}</RouterLink><template v-else>{{ data.video.creatorName }}</template> · {{ fmt(data.video.durationSec) }}</p>

        <div v-if="!unlocked" class="soft-note">
          <b>{{ L(`المشاهدة بتكلّف ${data.video.cost} نقطة`, `Watching costs ${data.video.cost} credit(s)`) }}</b>
          <p>{{ L('هتظهر لك أسئلة قصيرة في أوقات عشوائية أثناء الفيديو للتأكد إنك فاهم.', 'Short questions will pop up at random moments to check you are following.') }}</p>
          <button class="btn block" :disabled="starting" @click="start">{{ L('ابدأ المشاهدة', 'Start watching') }}</button>
        </div>

        <template v-else>
          <div class="player-frame">
            <div ref="mount" class="player-mount"></div>
            <div class="shield" @click="toggle"></div>

            <div v-if="active" class="quiz-overlay">
              <div
                class="quiz-card no-copy"
                @copy.prevent
                @cut.prevent
                @contextmenu.prevent
                @dragstart.prevent
                @selectstart.prevent
              >
                <span class="eyebrow">
                  {{ L('سؤال سريع', 'QUICK CHECK') }}
                </span>

                <div class="quiz-status">
                  <span class="badge">
                    ⏱ {{ quiz.left }}s
                  </span>

                  <span class="muted">
                    {{ L('المحاولات', 'Attempts') }}:
                    {{ quiz.attemptsUsed }}/2
                  </span>
                </div>

                <h3>{{ active.question }}</h3>

                <label
                  v-for="(o, i) in active.options"
                  :key="i"
                  class="quiz-opt"
                  :class="{ chosen: quiz.choice === i }"
                >
                  <input
                    v-model="quiz.choice"
                    type="radio"
                    :value="i"
                    :disabled="!!quiz.result || quiz.busy"
                  />
                  {{ o }}
                </label>

                <div v-if="quiz.feedback" class="alert error">
                  {{ quiz.feedback }}
                </div>

                <button
                  v-if="!quiz.result"
                  class="btn block"
                  :disabled="quiz.choice === null || quiz.busy"
                  @click="submitAnswer()"
                >
                  {{
                    quiz.busy
                      ? L('جارٍ التحقق...', 'Checking...')
                      : L('تأكيد الإجابة', 'Submit answer')
                  }}
                </button>

                <template v-if="quiz.result">
                  <div
                    class="alert"
                    :class="quiz.result.correct ? 'ok' : 'error'"
                  >
                    <template v-if="quiz.result.correct">
                      ✓ {{ L('إجابة صحيحة.', 'Correct.') }}
                      {{ quiz.result.explanation }}
                    </template>

                    <template v-else-if="quiz.result.retrySegment">
                      {{
                        L(
                          'انتهت المحاولتان. أعيدي مشاهدة آخر 30 ثانية مرة واحدة.',
                          'Attempts ended. Rewatch the previous 30 seconds once.'
                        )
                      }}
                    </template>

                    <template v-else>
                      {{
                        L(
                          'لم يتم اجتياز السؤال بعد إعادة المحاولة.',
                          'The checkpoint was not passed after the retry.'
                        )
                      }}
                    </template>
                  </div>

                  <button
                    v-if="!quiz.result.permanentlyFailed"
                    class="btn block"
                    @click="afterQuiz"
                  >
                    {{
                      quiz.result.correct
                        ? L('كمّلي الفيديو', 'Continue')
                        : L('إعادة مشاهدة الجزء', 'Rewatch segment')
                    }}
                  </button>
                </template>
              </div>
            </div>
          </div>

          <div class="controls">
            <button class="btn ghost sm" @click="toggle">{{ state.playing ? '⏸' : '▶' }}</button>
            <div class="bar"><div class="fill" :style="{ width: pct + '%' }"></div></div>
            <span class="muted">{{ fmt(state.time) }} / {{ fmt(state.duration) }}</span>
          </div>

          <div v-if="state.completed" class="alert ok">🎉 {{ L('خلّصت الدرس وجاوبت على كل الأسئلة!', 'Lesson complete — every question answered!') }}</div>
          <p class="muted tiny">{{ L('الفيديو بيقف لو سبت التاب. مينفعش تقدّم أو ترجّع الفيديو ولا تتخطى سؤال. الأسئلة بتظهر في أوقات عشوائية مختلفة لكل طالب.', 'Playback pauses if you leave the tab. You cannot skip ahead, rewind or skip a question. Questions appear at random moments that differ for every student.') }}</p>
        </template>
      </div>

      <aside class="card-panel">
        <h2>{{ L('تقدّمك', 'Your progress') }}</h2>
        <p v-if="unlocked">{{ L('أسئلة اتجاوبت', 'Questions answered') }}: <b>{{ answered.size }} / {{ checkpoints.length }}</b></p>
        <p class="muted">{{ data.video.description }}</p>
        <VideoRating :key="String(state.completed)" :video-id="String(id)" @status="rated = $event"/>
        <RouterLink to="/videos" class="btn ghost block">{{ L('كل الفيديوهات', 'All videos') }}</RouterLink>
      </aside>
    </div>
  </section>

  <section class="card-panel ai-lesson-panel">
    <span class="eyebrow">
      SKILLSWAP AI INTELLIGENCE
    </span>

      <h2>
    {{ L('رفيق التعلّم بالذكاء الاصطناعي', 'AI Learning Companion') }}
  </h2>

  <p v-if="!aiUnlocked" class="muted tiny">
    {{ L('ملخص الدرس وبطاقات المذاكرة بتتفتح بعد ما تخلّص مشاهدة الفيديو كاملة وتقيّمه (تقييم المبدع).', 'The lesson summary and flashcards unlock after you finish watching the whole video and rate it (rate the creator).') }}
  </p>

    <button
      class="btn"
      @click="generateSummary"
      :disabled="aiLoading || !aiUnlocked"
    >
      {{ L('إنشاء ملخص الدرس', 'Generate lesson summary') }}
    </button>

    <button
      class="btn ghost"
      @click="generateFlashcards"
      :disabled="aiLoading || !aiUnlocked"
    >
      {{ L('إنشاء بطاقات المذاكرة', 'Generate flashcards') }}
    </button>

    <div v-if="aiResult" class="soft-note">
      <h3>{{ aiResult.title || 'AI Learning Result' }}</h3>
      <p>{{ aiResult.overview }}</p>
      <div
        v-for="(point, i) in aiResult.key_points || []"
        :key="i"
      >
        {{ point }}
      </div>
    </div>
  </section>
</template>

<style scoped>
.watch-layout { display: grid; gap: 16px; grid-template-columns: minmax(0, 2fr) minmax(240px, 1fr); }
@media (max-width: 860px) { .watch-layout { grid-template-columns: 1fr; } }
.player-frame { position: relative; aspect-ratio: 16 / 9; background: #0f1330; border-radius: 14px; overflow: hidden; margin-top: 12px; }
.player-mount, .player-mount :deep(iframe), .player-mount :deep(video) { position: absolute; inset: 0; width: 100%; height: 100%; }
.shield { position: absolute; inset: 0; z-index: 2; cursor: pointer; }

.no-copy {
  user-select: none;
  -webkit-user-select: none;
}

.quiz-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 14px 0;
}

.quiz-card {
  max-height: 95%;
  overflow-y: auto;
}

.quiz-opt {
  user-select: none;
  -webkit-user-select: none;
}

.quiz-overlay { position: absolute; inset: 0; z-index: 3; background: rgba(15, 19, 48, .88); display: grid; place-items: center; padding: 14px; overflow: auto; }
.quiz-card { background: #fff; border-radius: 14px; padding: 18px; width: min(560px, 100%); }
.quiz-opt { display: flex; gap: 10px; align-items: center; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; margin-top: 8px; cursor: pointer; font-weight: 500; }
.quiz-opt.chosen { border-color: var(--primary); background: var(--soft); }
.quiz-opt input { width: auto; }
.controls { display: flex; gap: 12px; align-items: center; margin-top: 12px; }
.bar { flex: 1; height: 10px; background: var(--soft); border-radius: 999px; overflow: hidden; cursor: default; }
.fill { height: 100%; background: var(--primary); }
[dir='rtl'] .fill { margin-inline-start: auto; }
</style>