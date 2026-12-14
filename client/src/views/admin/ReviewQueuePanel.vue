<script setup>
import { ref, onMounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);

const STATUSES = [
  ['pending', 'في الانتظار', 'Waiting'],
  ['under_review', 'تحت المراجعة', 'Under review'],
  ['accepted', 'منشور', 'Published'],
  ['rejected', 'مرفوض', 'Rejected'],
];
const status = ref('pending');
const videos = ref([]);
const notes = ref({});
const busy = ref('');
const error = ref('');

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const pct = (x) => `${Math.round(Number(x) * 100)}%`;
const link = (v) => (v.provider === 'youtube' ? `https://www.youtube.com/watch?v=${v.youtubeId}` : v.url);

const FLAGS = {
  LOW_RESOLUTION: (v) => [`دقة الصورة منخفضة (${v}p)`, `Low resolution (${v}p)`],
  LOW_FPS: (v) => [`عدد الإطارات قليل (${v} fps)`, `Low frame rate (${v} fps)`],
  NO_AUDIO: () => ['الفيديو بدون صوت', 'The video has no audio track'],
  AUDIO_TOO_QUIET: (v) => [`الصوت منخفض جداً (${v} dB)`, `Audio is too quiet (${v} dB)`],
  AUDIO_CLIPPING: () => ['الصوت عالي لدرجة التشويش', 'Audio is loud enough to clip'],
  MUCH_SILENCE: (v) => [`صمت كثير (${pct(v)} من العينات)`, `Lots of silence (${pct(v)} of samples)`],
  PICTURE_DARK: () => ['الصورة مظلمة', 'The picture is dark'],
  PICTURE_BRIGHT: () => ['الصورة شديدة السطوع', 'The picture is overexposed'],
  LOW_CONTRAST: () => ['التباين ضعيف', 'Low contrast'],
  PICTURE_BLURRY: () => ['الصورة غير واضحة (Blur)', 'The picture looks blurry'],
  DURATION_MISMATCH: (v) => [`المدة الفعلية (${fmt(v)}) مختلفة عن المكتوبة`, `Real length (${fmt(v)}) differs from the declared one`],
  TRANSCRIPT_TOO_SHORT: (v) => [`النص قصير جداً بالنسبة للمدة (${v} كلمة/دقيقة)`, `Transcript is short for this length (${v} words/min)`],
  TRANSCRIPT_TOO_LONG: (v) => [`النص طويل جداً بالنسبة للمدة (${v} كلمة/دقيقة)`, `Transcript is long for this length (${v} words/min)`],
  LANGUAGE_MISMATCH: () => ['لغة النص لا تطابق لغة الفيديو المحددة', 'Transcript language does not match the chosen language'],
  YOUTUBE_NOT_ANALYZABLE: () => ['فيديو يوتيوب: لا يمكن قياس جودة الصوت والصورة آلياً', 'YouTube video: audio/picture quality cannot be measured automatically'],
  YOUTUBE_UNAVAILABLE: () => ['فيديو يوتيوب غير متاح أو محذوف', 'The YouTube video is unavailable'],
  YOUTUBE_EMBED_BLOCKED: () => ['فيديو يوتيوب خاص أو التضمين ممنوع', 'The YouTube video is private or embedding is blocked'],
  MEDIA_TIMEOUT: () => ['انتهت مهلة قراءة الفيديو', 'Reading the video timed out'],
  MEDIA_UNREADABLE: () => ['تعذّر قراءة ملف الفيديو من الرابط', 'Could not read the video from the link'],
};
const flagText = (f) => L(...(FLAGS[f.code]?.(f.value) || [f.code, f.code]));
const flagClass = (f) => (f.level === 'bad' ? 'rejected' : f.level === 'warn' ? 'pending' : '');
const verdictText = (v) => ({ ok: L('تبدو جيدة', 'Looks fine'), check: L('راجعي بعناية', 'Review carefully'), poor: L('مشاكل محتملة', 'Likely problems') }[v]);
const verdictClass = (v) => ({ ok: 'approved', check: 'pending', poor: 'rejected' }[v]);
const ERR = {
  NO_QUIZ: ['لا يمكن القبول قبل وجود سؤالين على الأقل. أعيدي توليد الأسئلة أو راجعي النص.', 'Cannot accept before at least 2 questions exist.'],
};

async function load() {
  error.value = '';
  try { videos.value = (await api.get('/admin/videos', { params: { status: status.value } })).data.videos; }
  catch (e) { error.value = errCode(e); }
}
async function decide(v, next) {
  busy.value = v._id; error.value = '';
  try { await api.patch(`/admin/videos/${v._id}`, { status: next, note: notes.value[v._id] || '' }); await load(); }
  catch (e) { const c = errCode(e); error.value = ERR[c] ? L(...ERR[c]) : c; }
  finally { busy.value = ''; }
}
async function reanalyze(v) {
  busy.value = v._id; error.value = '';
  try { v.analysis = (await api.post(`/admin/videos/${v._id}/analyze`, null, { timeout: 15 * 60 * 1000 })).data.analysis; }
  catch (e) { error.value = errCode(e); }
  finally { busy.value = ''; }
}
watch(status, load);
onMounted(load);
</script>

<template>
  <div>
    <div class="tabs">
      <button v-for="s in STATUSES" :key="s[0]" :class="{ active: status === s[0] }" @click="status = s[0]">{{ L(s[1], s[2]) }}</button>
    </div>
    <div class="alert info" style="margin-top: 0">
      {{ L('التحليل الآلي للمساعدة فقط. القرار النهائي دائماً للأدمن.', 'The automatic analysis is decision support only. The final decision is always the admin\'s.') }}
    </div>
    <div v-if="error" class="alert error">{{ error }}</div>
    <p v-if="!videos.length" class="muted">{{ L('لا يوجد شيء هنا.', 'Nothing here.') }}</p>

    <div v-for="v in videos" :key="v._id" class="card">
      <div class="list-item" style="margin-top: 0">
        <div>
          <b>{{ v.title }}</b>
          <span class="badge" style="margin-inline-start: 8px">{{ v.language }}</span><br />
          <span class="muted">{{ v.creator?.name }} · {{ v.creator?.email }} · {{ fmt(v.durationSec) }}</span><br />
          <a :href="link(v)" target="_blank" rel="noopener noreferrer">{{ L('فتح الفيديو للمعاينة', 'Open video to preview') }}</a>
        </div>
        <span v-if="v.analysis && !v.analysis.failed" class="badge" :class="verdictClass(v.analysis.verdict)">
          {{ v.analysis.score }}/100 · {{ verdictText(v.analysis.verdict) }}
        </span>
      </div>

      <h3 style="margin-top: 16px">{{ L('تحليل الذكاء الاصطناعي', 'AI pre-analysis') }}</h3>
      <div v-if="!v.analysis" class="alert info">{{ L('التحليل قيد التنفيذ... اضغطي تحديث بعد لحظات.', 'Analysis is still running... refresh in a moment.') }}</div>
      <div v-else-if="v.analysis.failed" class="alert error">{{ L('فشل التحليل:', 'Analysis failed:') }} {{ v.analysis.error }}</div>
      <template v-else>
        <div v-if="v.analysis.content" class="soft-note" style="margin-bottom: 10px">
          <b>{{ v.analysis.content.topic }}</b> · {{ v.analysis.content.level }}
          <p>{{ v.analysis.content.summary }}</p>
        </div>
        <p v-if="!v.analysis.flags.length" class="muted">{{ L('لا توجد ملاحظات.', 'No issues found.') }}</p>
        <div v-for="(f, i) in v.analysis.flags" :key="i" style="margin: 4px 0">
          <span class="badge" :class="flagClass(f)">{{ f.level }}</span> {{ flagText(f) }}
        </div>
        <p v-if="v.analysis.media" class="muted tiny" style="margin-top: 10px">
          {{ v.analysis.media.width }}×{{ v.analysis.media.height }} · {{ v.analysis.media.fps }} fps ·
          <template v-if="v.analysis.media.audio">
            {{ L('صوت', 'audio') }} {{ v.analysis.media.audio.mean_db }} dB · {{ L('صمت', 'silence') }} {{ pct(v.analysis.media.audio.silence_ratio) }} ·
          </template>
          <template v-if="v.analysis.media.picture">
            {{ L('سطوع', 'brightness') }} {{ v.analysis.media.picture.brightness }} · {{ L('حدّة', 'sharpness') }} {{ v.analysis.media.picture.sharpness }}
          </template>
        </p>
        <p class="muted tiny">{{ L('تم تحليل عينات من الفيديو (3 مقاطع صوت و5 لقطات) وليس كله.', 'Samples were analysed (3 audio windows and 5 frames), not the whole video.') }}</p>
      </template>
      <button class="btn ghost sm" :disabled="busy === v._id" @click="reanalyze(v)">{{ L('إعادة التحليل', 'Re-run analysis') }}</button>

      <h3 style="margin-top: 16px">{{ L('الأسئلة', 'Questions') }} ({{ v.checkpoints.length }}) <span class="muted tiny">{{ v.aiNotes }}</span></h3>
      <details v-for="(q, i) in v.checkpoints" :key="q._id" style="margin: 6px 0">
        <summary>{{ i + 1 }}. {{ q.question }} <span class="muted tiny">@ {{ fmt(q.at) }}</span></summary>
        <div v-for="(o, k) in q.options" :key="k" style="margin-inline-start: 18px">
          {{ k === q.correctIndex ? '✓' : '•' }} {{ o }}
        </div>
        <p class="muted tiny" style="margin-inline-start: 18px">{{ q.explanation }}</p>
      </details>

      <div v-if="status === 'pending' || status === 'under_review'" style="margin-top: 14px">
        <input v-model="notes[v._id]" maxlength="300" :placeholder="L('ملاحظة للمبدع (اختياري، مهمة عند الرفض)', 'Note to the creator (optional, useful when rejecting)')" />
        <div class="row" style="margin-top: 10px">
          <button class="btn ok sm" :disabled="busy === v._id" @click="decide(v, 'accepted')">{{ L('قبول ونشر', 'Accept & publish') }}</button>
          <button class="btn danger sm" :disabled="busy === v._id" @click="decide(v, 'rejected')">{{ L('رفض', 'Reject') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>