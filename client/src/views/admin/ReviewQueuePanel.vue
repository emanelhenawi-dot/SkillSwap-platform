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
const preview = ref({});

const fmt = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, '0')}`;
const pct = (x) => `${Math.round(Number(x) * 100)}%`;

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
  MEDIA_TIMEOUT: () => ['انتهت مهلة قراءة الفيديو', 'Reading the video timed out'],
  MEDIA_UNREADABLE: () => ['تعذّر قراءة ملف الفيديو', 'Could not read the video file'],
  EMPTY_VIDEO: () => ['الفيديو فاضي تقريباً (بيضيّع وقت الطلاب)', 'The video is practically empty (wastes students\' time)'],
  LOW_VALUE_VIDEO: () => ['محتوى الفيديو ضعيف القيمة', 'Low-value content'],
};
const flagObj = (f) => (typeof f === 'string' ? { code: f, level: FLAGS[f] ? 'warn' : 'info' } : f);
const flagText = (f) => { const o = flagObj(f); return L(...(FLAGS[o.code]?.(o.value) || [o.code, o.code])); };
const flagClass = (f) => { const l = flagObj(f).level; return l === 'bad' ? 'rejected' : l === 'warn' ? 'pending' : ''; };

const verdictText = (v) => ({ ok: L('تبدو جيدة', 'Looks fine'), check: L('راجع بعناية', 'Review carefully'), poor: L('مشاكل محتملة', 'Likely problems') }[v] || '');
const verdictClass = (v) => ({ ok: 'approved', check: 'pending', poor: 'rejected' }[v] || '');
const emptyText = (v) => ({ ok: L('فيديو مفيد', 'Useful video'), low_value: L('قيمة ضعيفة', 'Low value'), empty: L('فاضي / بيضيّع وقت', 'Empty / wastes time') }[v] || '');
const emptyClass = (v) => ({ ok: 'approved', low_value: 'pending', empty: 'rejected' }[v] || '');
const ERR = {
    NO_QUIZ: ['الـ AI ماقدرش يولّد أسئلة للفيديو ده (راجعي aiNotes أو لوج خدمة الـ AI). ممكن المبدع يضيف أسئلته بنفسه.', 'The AI could not generate questions for this video (check aiNotes / the AI service log). The creator can add their own.'],
};

async function load() {
  error.value = '';
  try { videos.value = (await api.get('/admin/videos', { params: { status: status.value } })).data.videos; }
  catch (e) { error.value = errCode(e); }
}
async function decide(v, next) {
  busy.value = v._id; error.value = '';
  try { await api.patch(`/admin/videos/${v._id}`, { status: next, note: notes.value[v._id] || '' }, { timeout: 15 * 60_000 }); await load(); }
  catch (e) { const c = errCode(e); error.value = ERR[c] ? L(...ERR[c]) : c; }
  finally { busy.value = ''; }
}
async function reanalyze(v) {
  busy.value = v._id; error.value = '';
  try {
    await api.post(`/admin/videos/${v._id}/analyze`, null, { timeout: 20 * 60 * 1000 });
    await load();
  } catch (e) { error.value = errCode(e); }
  finally { busy.value = ''; }
}
async function togglePreview(v) {
  if (preview.value[v._id]) { delete preview.value[v._id]; preview.value = { ...preview.value }; return; }
  try { preview.value = { ...preview.value, [v._id]: (await api.get(`/admin/videos/${v._id}/media`)).data }; }
  catch (e) { error.value = errCode(e); }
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
          <span class="muted">{{ v.creator?.name }} · {{ v.creator?.email }} · {{ fmt(v.durationSec) }}</span>
        </div>
        <button class="btn ghost sm" style="flex: 0; white-space: nowrap" @click="togglePreview(v)">
          {{ preview[v._id] ? L('إخفاء المعاينة', 'Hide preview') : L('معاينة الفيديو', 'Preview video') }}
        </button>
      </div>

      <div v-if="preview[v._id]" style="margin-top: 10px">
        <video v-if="preview[v._id].video" :src="preview[v._id].video" controls preload="metadata"
               style="width: 100%; max-height: 420px; background: #0f1330; border-radius: 12px"></video>
        <a v-if="preview[v._id].slides" :href="preview[v._id].slides" target="_blank" rel="noopener noreferrer">
          {{ L('فتح السلايدز', 'Open slides') }} {{ preview[v._id].slidesName }}
        </a>
      </div>

      <h3 style="margin-top: 16px">{{ L('تحليل الذكاء الاصطناعي', 'AI pre-analysis') }}</h3>
      <div v-if="!v.analysis || v.analysis.status === 'queued' || v.analysis.status === 'running'" class="alert info">
        {{ L('التحليل قيد التنفيذ... حدّث الصفحة بعد لحظات.', 'Analysis is still running... refresh in a moment.') }}
      </div>
      <div v-else-if="v.analysis.status === 'failed'" class="alert error">{{ L('فشل التحليل:', 'Analysis failed:') }} {{ v.analysis.error }}</div>
      <template v-else>
        <div class="soft-note" style="margin-bottom: 10px">
          <span class="badge" :class="emptyClass(v.analysis.emptyVerdict)">{{ emptyText(v.analysis.emptyVerdict) }}</span>
          <span v-if="v.analysis.substanceScore != null" class="muted tiny"> {{ L('قيمة المحتوى', 'content value') }} {{ v.analysis.substanceScore }}/100</span>
          <ul v-if="v.analysis.emptyReasons?.length" class="tiny" style="margin: 6px 0 0">
            <li v-for="(r, i) in v.analysis.emptyReasons" :key="i">{{ r }}</li>
          </ul>
        </div>

        <div class="grid" style="gap: 10px">
          <div class="soft-note" style="margin: 0">
            <b>{{ L('جودة الصوت', 'Audio quality') }}</b>
            <p>
              <span v-if="v.analysis.audioOk != null" class="badge" :class="v.analysis.audioOk ? 'approved' : 'rejected'">{{ v.analysis.audioOk ? L('جيدة', 'Good') : L('ضعيفة', 'Poor') }}</span>
              <span v-if="v.analysis.audioScore != null"> {{ Math.round(v.analysis.audioScore * 100) }}%</span>
              <span v-if="v.analysis.media?.audio"> · {{ v.analysis.media.audio.mean_db }} dB · {{ L('صمت', 'silence') }} {{ pct(v.analysis.media.audio.silence_ratio) }}</span>
            </p>
            <p v-for="(i, k) in v.analysis.audioIssues" :key="k" class="tiny">• {{ i }}</p>
            <p v-if="v.analysis.media?.height" class="muted tiny">{{ v.analysis.media.width }}×{{ v.analysis.media.height }} · {{ v.analysis.media.fps }} fps</p>
          </div>
          <div class="soft-note" style="margin: 0">
            <b>{{ L('دقة اللغة', 'Language accuracy') }}</b>
            <p>
              {{ L('المعلنة', 'Declared') }}: {{ v.language }} · {{ L('المكتشفة', 'Detected') }}: {{ v.analysis.detectedLanguage || '—' }}
              <span v-if="v.analysis.languageMatch != null" class="badge" :class="v.analysis.languageMatch ? 'approved' : 'rejected'">{{ v.analysis.languageMatch ? L('متطابقة', 'Match') : L('غير متطابقة', 'Mismatch') }}</span>
            </p>
            <p v-if="v.analysis.languageScore != null">{{ L('وضوح وسلامة اللغة', 'Language clarity') }}: <b>{{ v.analysis.languageScore }}/100</b></p>
            <p v-for="(i, k) in v.analysis.languageIssues" :key="k" class="tiny">• {{ i }}</p>
          </div>
        </div>

        <div v-if="v.analysis.summary" class="soft-note">
          <b>{{ v.analysis.subject }}</b> · {{ v.analysis.level }}
          <p>{{ v.analysis.summary }}</p>
          <p v-if="v.analysis.keyTopics?.length" class="tiny">{{ v.analysis.keyTopics.join(' · ') }}</p>
        </div>

        <span v-if="v.analysis.mediaVerdict" class="badge" :class="verdictClass(v.analysis.mediaVerdict)">{{ v.analysis.mediaScore }}/100 · {{ verdictText(v.analysis.mediaVerdict) }}</span>
        <p v-if="!v.analysis.flags?.length" class="muted">{{ L('لا توجد ملاحظات.', 'No issues found.') }}</p>
        <div v-for="(f, i) in v.analysis.flags" :key="i" style="margin: 4px 0">
          <span class="badge" :class="flagClass(f)">{{ flagObj(f).level }}</span> {{ flagText(f) }}
        </div>
        <div v-for="(s, i) in v.analysis.similar || []" :key="'s' + i" class="muted tiny">
          {{ L('محتوى مشابه', 'Similar content') }}: {{ s.title }} ({{ Math.round(s.score * 100) }}%)
        </div>
        <p v-for="(w, i) in v.analysis.warnings || []" :key="'w' + i" class="muted tiny">⚠ {{ w }}</p>
        <p class="muted tiny">{{ L('تم تحليل عينات من الصوت والصورة (3 مقاطع صوت و5 لقطات) وليس الفيديو كله.', 'Samples were analysed (3 audio windows and 5 frames), not the whole video.') }}</p>
      </template>
      <button class="btn ghost sm" :disabled="busy === v._id" @click="reanalyze(v)">{{ L('إعادة التحليل', 'Re-run analysis') }}</button>

      <h3 style="margin-top: 16px">{{ L('بنك الأسئلة', 'Question bank') }} ({{ v.checkpoints.length }}) <span class="muted tiny">{{ v.aiNotes }}</span></h3>
      <p class="muted tiny">{{ L('كل طالب بياخد مجموعة وأوقات مختلفة من البنك. أسئلة المبدع ليها الأولوية.', 'Every student gets a different selection and timing from the bank. Creator questions take priority.') }}</p>
      <details v-for="(q, i) in v.checkpoints" :key="q._id" style="margin: 6px 0">
        <summary>
          {{ i + 1 }}. {{ q.question }}
          <span class="badge" :class="q.source === 'creator' ? 'approved' : ''">{{ q.source === 'creator' ? L('مبدع', 'Creator') : 'AI' }}</span>
          <span class="muted tiny">{{ fmt(q.from) }} → {{ fmt(q.to ?? q.at) }}</span>
        </summary>
        <div v-for="(o, k) in q.options" :key="k" style="margin-inline-start: 18px">{{ k === q.correctIndex ? '✓' : '•' }} {{ o }}</div>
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