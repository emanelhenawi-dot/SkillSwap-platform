<script setup>
import { reactive, ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';
import { fmtDuration } from '../../composables/useMediaDuration';
import CreatorQuestionsEditor from '../../components/CreatorQuestionsEditor.vue';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);
const router = useRouter();

const form = reactive({ title: '', description: '', language: 'ar', ownership: false });
const videoFile = ref(null);
const slidesFile = ref(null);
const duration = ref(null);
const progress = ref(0);
const error = ref('');
const busy = ref(false);
const newVideoId = ref(null);
const speed = ref(0);
const sentMB = ref(0);
let resume = null;
const MAX_VIDEO = 60 * 1024 * 1024 * 1024; // مفيش حد لعدد الساعات؛ الحد على حجم الملف بس (نفس MAX_VIDEO_GB في السيرفر)
const feePerHour = ref(1);
const estFee = computed(() => (duration.value ? Math.round(Math.max(1, Math.floor(duration.value / 3600)) * feePerHour.value * 100) / 100 : null));
onMounted(async () => { try { feePerHour.value = (await api.get('/videos/upload-fee')).data.perHour; } catch { /* افتراضي */ } });
const MAX_SLIDES = 50 * 1024 * 1024;
const ready = computed(() => form.title.trim().length >= 3 && videoFile.value && slidesFile.value && form.ownership);

function pickVideo(e) {
  const f = e.target.files[0] || null;
  videoFile.value = f; duration.value = null; error.value = '';
  if (!f) return;
  if (!/\.(mp4|webm)$/i.test(f.name)) { error.value = L('الفيديو لازم يكون mp4 أو webm.', 'The video must be mp4 or webm.'); videoFile.value = null; return; }
  if (f.size > MAX_VIDEO) { error.value = L('حجم الفيديو أكبر من 60GB.', 'Video is larger than 60GB.'); videoFile.value = null; return; }
  const url = URL.createObjectURL(f);
  const v = document.createElement('video');
  v.preload = 'metadata';
  v.onloadedmetadata = () => { duration.value = Number.isFinite(v.duration) ? Math.round(v.duration) : null; URL.revokeObjectURL(url); };
  v.onerror = () => URL.revokeObjectURL(url);
  v.src = url;
}

function pickSlides(e) {
  const f = e.target.files[0] || null;
  slidesFile.value = f; error.value = '';
  if (!f) return;
  if (!/\.(pdf|pptx)$/i.test(f.name)) { error.value = L('السلايدز لازم تكون PDF أو PPTX.', 'Slides must be PDF or PPTX.'); slidesFile.value = null; return; }
  if (f.size > MAX_SLIDES) { error.value = L('حجم السلايدز أكبر من 50MB.', 'Slides are larger than 50MB.'); slidesFile.value = null; }
}

const ERR = {
  INVALID_FILE: ['ملف غير صالح. ارفعي mp4/webm للفيديو و PDF/PPTX للسلايدز.', 'Invalid file. Use mp4/webm for video and PDF/PPTX for slides.'],
      FILE_TOO_LARGE: ['الملف أكبر من الحد المسموح (60GB للفيديو).', 'The file is larger than allowed (60GB for video).'],
  INSUFFICIENT_CREDITS: ['رصيدك مش كفاية لرسوم الرفع (نقطة لكل ساعة فيديو).', 'Not enough points for the upload fee (1 point per video hour).'],
  DURATION_UNKNOWN: ['تعذّر قراءة مدة الفيديو. تأكد إن الملف سليم.', 'Could not read the video duration. Check that the file is valid.'],
  UPLOAD_INCOMPLETE: ['الرفع ما اكتملش. اضغطي رفع تاني.', 'The upload did not complete. Press upload again.'],
  SLIDES_REQUIRED: ['ملف السلايدز إجباري.', 'The slides file is required.'],
  OWNERSHIP_REQUIRED: ['لازم تؤكدي إن المحتوى ملكك.', 'You must confirm you own this content.'],
  INVALID_INPUT: ['العنوان لازم يكون 3 حروف على الأقل.', 'The title must be at least 3 characters.'],
  DURATION_OUT_OF_RANGE: ['مدة الفيديو لازم تكون ساعة على الأقل.', 'Video length must be at least 1 hour.'],
};
const CHUNK_SIZE = 16 * 1024 * 1024;
const PARALLEL = 4;
const RETRIES = 5;

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const newUploadId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

async function uploadParts(file, uploadId, ext) {
  const total = Math.ceil(file.size / CHUNK_SIZE);
  const loaded = new Array(total).fill(0);
  const t0 = Date.now();
  let next = 0;
  let failed = null;

  const refresh = () => {
    const sum = loaded.reduce((a, b) => a + b, 0);
    sentMB.value = Math.round(sum / 1048576);
    progress.value = Math.min(99, Math.floor((sum / file.size) * 100));
    speed.value = +(sum / 1048576 / Math.max(1, (Date.now() - t0) / 1000)).toFixed(1);
  };

  async function sendPart(i) {
    const blob = file.slice(i * CHUNK_SIZE, Math.min((i + 1) * CHUNK_SIZE, file.size));
    for (let attempt = 0; ; attempt++) {
      try {
        await api.put('/videos/chunk', blob, {
          params: { uploadId, index: i, chunkSize: CHUNK_SIZE, ext },
          headers: { 'Content-Type': 'application/octet-stream' },
          timeout: 0,
          onUploadProgress: (e) => { loaded[i] = e.loaded; refresh(); },
        });
        loaded[i] = blob.size; refresh();
        return;
      } catch (e) {
        const st = e?.response?.status;
        if ((st && st >= 400 && st < 500 && st !== 408 && st !== 429) || attempt >= RETRIES) throw e;
        loaded[i] = 0;
        await sleep(Math.min(8000, 800 * 2 ** attempt));
      }
    }
  }

  async function worker() {
    while (!failed) {
      const i = next++;
      if (i >= total) return;
      try { await sendPart(i); } catch (e) { failed = failed || e; }
    }
  }

  await Promise.all(Array.from({ length: Math.min(PARALLEL, total) }, worker));
  if (failed) throw failed;
}

async function submit() {
  if (!ready.value) return;
  busy.value = true; error.value = ''; progress.value = 0; speed.value = 0; sentMB.value = 0;
  try {
    const file = videoFile.value;
    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    const key = `${file.name}:${file.size}:${file.lastModified}`;

    if (!resume || resume.key !== key) {
      resume = { key, uploadId: newUploadId(), ext, size: file.size, uploaded: false };
    }
    if (!resume.uploaded) {
      await uploadParts(file, resume.uploadId, ext);
      resume.uploaded = true;
    }
    progress.value = 99;

    const fd = new FormData();
    fd.append('title', form.title);
    fd.append('description', form.description);
    fd.append('language', form.language);
    fd.append('ownership', 'true');
    if (duration.value) fd.append('durationSec', String(duration.value));
    fd.append('uploadId', resume.uploadId);
    fd.append('ext', ext);
    fd.append('videoSize', String(file.size));
    fd.append('slides', slidesFile.value);

    const { data: created } = await api.post('/videos', fd, { timeout: 0 });
    progress.value = 100;
    resume = null;
    newVideoId.value = created.id;
  } catch (e) {
    const c = errCode(e);
    if (c === 'UPLOAD_INCOMPLETE') resume = null;
    const status = e?.response?.status || '';
    const msg = e?.response?.data?.message || e?.message || '';
    error.value = ERR[c] ? L(...ERR[c]) : `${L('فشل الرفع', 'Upload failed')}: [${c || status}] ${msg}`;
  } finally { busy.value = false; }
}

</script>

<template>
  <section class="page-wrap">
    <div v-if="newVideoId" class="card-panel" style="max-width: 720px">
      <h1>{{ L('تم رفع الفيديو', 'Video uploaded') }}</h1>
      <div class="alert ok" style="margin-top: 0">{{ L('الفيديو دخل قائمة المراجعة. تقدر دلوقتي تضيف أسئلتك الخاصة (اختياري): أسئلتك ليها الأولوية، والباقي بيتولّد بالذكاء الاصطناعي.', 'Your video entered the review queue. You can now add your own questions (optional): yours take priority and the rest are generated by AI.') }}</div>
      <CreatorQuestionsEditor :key="newVideoId" :video-id="newVideoId" />
      <button class="btn block" type="button" @click="router.push('/videos')">{{ L('تم، الذهاب لفيديوهاتي', 'Done, go to my videos') }}</button>
    </div>
    <div v-else class="card-panel" style="max-width: 720px">
      <h1>{{ L('رفع فيديو جديد', 'Upload a new video') }}</h1>
      <p class="muted">{{ L('ارفعي الفيديو والسلايدز الخاصة بيك. روابط يوتيوب غير مسموحة. الـ AI بيحلّل الفيديو والأدمن بيراجعه قبل النشر.', 'Upload your own video and slides. YouTube links are not allowed. AI analyses the video and an admin reviews it before publishing.') }}</p>
      <form @submit.prevent="submit">
        <label>{{ L('العنوان', 'Title') }}</label>
        <input v-model="form.title" required minlength="3" maxlength="120" />
        <label>{{ L('الوصف', 'Description') }}</label>
        <input v-model="form.description" maxlength="1000" />

        <label>{{ L('ملف الفيديو (mp4 أو webm)', 'Video file (mp4 or webm)') }}</label>
        <input type="file" accept=".mp4,.webm,video/mp4,video/webm" @change="pickVideo" required />
        <p v-if="videoFile" class="muted tiny">{{ videoFile.name }} · {{ (videoFile.size / 1048576).toFixed(1) }}MB · {{ L('المدة', 'Length') }}: <b>{{ fmtDuration(duration) }}</b></p>
        <p v-if="estFee !== null" class="muted tiny">{{ L(`رسوم الرفع: ${estFee} نقطة (نقطة عن كل ساعة كاملة من الفيديو). بتتردلك لو الفيديو اترفض قبل النشر.`, `Upload fee: ${estFee} points (1 point per full video hour). Refunded if the video is rejected before publishing.`) }}</p>
        <label>{{ L('ملف السلايدز بتاعك (PDF أو PPTX) — إجباري', 'Your slides (PDF or PPTX) — required') }}</label>
        <input type="file" accept=".pdf,.pptx" @change="pickSlides" required />

        <label>{{ L('لغة الفيديو', 'Language') }}</label>
        <select v-model="form.language"><option value="ar">العربية</option><option value="en">English</option></select>

        <label style="display: flex; gap: 8px; align-items: flex-start; margin-top: 14px">
          <input type="checkbox" v-model="form.ownership" style="width: auto; margin-top: 4px" />
          <span>{{ L('أقرّ إني صاحب/ة المحتوى العلمي في الفيديو والسلايدز، أو عندي إذن كتابي من صاحبه، وإنه غير منسوخ من مصدر آخر.', 'I confirm that I own the scientific content of this video and slides, or have written permission from the owner, and that it is not copied from another source.') }}</span>
        </label>

        <div v-if="busy" class="muted tiny">
          {{ L('جاري الرفع', 'Uploading') }}: {{ progress }}%
          <template v-if="speed"> · {{ sentMB }}MB / {{ (videoFile.size / 1048576).toFixed(0) }}MB · {{ speed }} MB/s</template>
        </div>
        <div v-if="error" class="alert error">{{ error }}</div>
        <button class="btn block" :disabled="busy || !ready">{{ busy ? L('جاري الرفع…', 'Uploading…') : L('رفع', 'Upload') }}</button>
      </form>
    </div>
  </section>
</template>