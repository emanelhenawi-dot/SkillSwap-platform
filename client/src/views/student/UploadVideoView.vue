<script setup>
import { reactive, ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';
import { fmtDuration } from '../../composables/useMediaDuration';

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

const MAX_VIDEO = 5 * 1024 * 1024*1024;
const MAX_SLIDES = 50 * 1024 * 1024;
const ready = computed(() => form.title.trim().length >= 3 && videoFile.value && slidesFile.value && form.ownership);

function pickVideo(e) {
  const f = e.target.files[0] || null;
  videoFile.value = f; duration.value = null; error.value = '';
  if (!f) return;
  if (!/\.(mp4|webm)$/i.test(f.name)) { error.value = L('الفيديو لازم يكون mp4 أو webm.', 'The video must be mp4 or webm.'); videoFile.value = null; return; }
  if (f.size > MAX_VIDEO) { error.value = L('حجم الفيديو أكبر من 500MB.', 'Video is larger than 500MB.'); videoFile.value = null; return; }
  // نقرأ المدة من الملف نفسه (مفيش إدخال يدوي)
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
  FILE_TOO_LARGE: ['الملف أكبر من الحد المسموح (500MB للفيديو).', 'The file is larger than allowed (500MB for video).'],
  SLIDES_REQUIRED: ['ملف السلايدز إجباري.', 'The slides file is required.'],
  OWNERSHIP_REQUIRED: ['لازم تؤكدي إن المحتوى ملكك.', 'You must confirm you own this content.'],
  INVALID_INPUT: ['العنوان لازم يكون 3 حروف على الأقل.', 'The title must be at least 3 characters.'],
DURATION_OUT_OF_RANGE: ['مدة الفيديو لازم تكون ساعة على الأقل.', 'Video length must be at least 1 hour.'],

};

async function submit() {
  if (!ready.value) return;
  busy.value = true; error.value = ''; progress.value = 0;
  try {
    const file = videoFile.value;
    const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    const CHUNK_SIZE = 5 * 1024 * 1024; // 5MB لكل جزء
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    let uploadId = '';
    let uploadedVideoFilename = '';

    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, file.size);
      const chunkBlob = file.slice(start, end);

      const cfd = new FormData();
      if (uploadId) cfd.append('uploadId', uploadId);
      cfd.append('index', String(i));
      cfd.append('total', String(totalChunks));
      cfd.append('ext', ext);
      cfd.append('chunk', chunkBlob, `part_${i}${ext}`);

      const { data } = await api.post('/videos/chunk', cfd, { timeout: 0 });
      uploadId = data.uploadId;
      uploadedVideoFilename = data.filename;
      progress.value = Math.min(95, Math.round(((i + 1) / totalChunks) * 95));
    }

    const fd = new FormData();
    fd.append('title', form.title);
    fd.append('description', form.description);
    fd.append('language', form.language);
    fd.append('ownership', 'true');
    if (duration.value) fd.append('durationSec', String(duration.value));
    fd.append('uploadedVideoFilename', uploadedVideoFilename);
    fd.append('videoSize', String(file.size));
    fd.append('slides', slidesFile.value);

    await api.post('/videos', fd, { timeout: 0 });
    progress.value = 100;
    router.push('/videos');
  } catch (e) {
    const c = errCode(e);
    const status = e?.response?.status || '';
    const msg = e?.response?.data?.message || e?.message || '';
    error.value = ERR[c] ? L(...ERR[c]) : `فشل الرفع: [${c || status}] ${msg}`;
  } finally { busy.value = false; }
}


</script>

<template>
  <section class="page-wrap">
    <div class="card-panel" style="max-width: 720px">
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

        <label>{{ L('ملف السلايدز بتاعك (PDF أو PPTX) — إجباري', 'Your slides (PDF or PPTX) — required') }}</label>
        <input type="file" accept=".pdf,.pptx" @change="pickSlides" required />

        <label>{{ L('لغة الفيديو', 'Language') }}</label>
        <select v-model="form.language"><option value="ar">العربية</option><option value="en">English</option></select>

        <label style="display: flex; gap: 8px; align-items: flex-start; margin-top: 14px">
          <input type="checkbox" v-model="form.ownership" style="width: auto; margin-top: 4px" />
          <span>{{ L('أقرّ إني صاحب/ة المحتوى العلمي في الفيديو والسلايدز، أو عندي إذن كتابي من صاحبه، وإنه غير منسوخ من مصدر آخر.', 'I confirm that I own the scientific content of this video and slides, or have written permission from the owner, and that it is not copied from another source.') }}</span>
        </label>

        <div v-if="busy" class="muted tiny">{{ L('جاري الرفع', 'Uploading') }}: {{ progress }}%</div>
        <div v-if="error" class="alert error">{{ error }}</div>
        <button class="btn block" :disabled="busy || !ready">{{ busy ? L('جاري الرفع…', 'Uploading…') : L('رفع', 'Upload') }}</button>
      </form>
    </div>
  </section>
</template>