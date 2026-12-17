<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';
import { useAuthStore } from '../../stores/auth';

const { t, locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);
const recent = ref([]);
const recommended = ref([]);
const fmtMin = (s) => `${Math.floor((s || 0) / 60)} ${L('د', 'min')}`;
const auth = useAuthStore();
const liveState = ref(''); // '' | pending | approved | declined | error
const error = ref('');
let timer;

async function requestLive() {
  error.value = '';
  try {
    const { data } = await api.post('/student/live/request');
    if (data.status === 'approved') return (liveState.value = 'approved');
    liveState.value = 'pending';
    timer = setInterval(async () => {
      const r = await api.get(`/student/live/request/${data.id}`);
      if (r.data.status !== 'pending') {
        liveState.value = r.data.status;
        clearInterval(timer);
      }
    }, 5000);
  } catch (e) {
    error.value = t('errors.' + errCode(e));
  }
}

const demo = (type) => api.post('/student/activity', { type, title: 'Intro to Calculus' });
onUnmounted(() => clearInterval(timer));

onMounted(async () => {
  // قسم "المضاف حديثًا" + الترشيحات الشخصية (FR18/FR19)
  try { recent.value = (await api.get('/videos')).data.videos.slice(0, 6); } catch { /* اختياري */ }
  try { recommended.value = (await api.get('/ai/recommendations')).data.recommendations.slice(0, 6); } catch { /* اختياري */ }
});
</script>

<template>
  <div class="card">
    <h1>{{ t('student.welcome', { name: auth.user.name }) }}</h1>
    <p class="muted">{{ t('student.roleNote') }}</p>
    <p><span class="badge">{{ t('student.points') }}: {{ auth.user.points }}</span></p>

    <RouterLink to="/live" class="btn">{{ t('student.requestLive') }}</RouterLink>
    <div v-if="liveState === 'pending'" class="alert info">{{ t('student.waiting') }}</div>
    <div v-if="liveState === 'approved'" class="alert ok">{{ t('student.approved') }}</div>
    <div v-if="liveState === 'declined'" class="alert error">{{ t('student.declined') }}</div>
    <div v-if="error" class="alert error">{{ error }}</div>
  </div>

  <div v-if="recommended.length" class="card">
    <h2>{{ L('مقترح لك', 'Recommended for you') }}</h2>
    <div class="grid">
      <RouterLink v-for="v in recommended" :key="v.id" :to="`/videos/${v.id}`" class="card-panel" style="text-decoration: none; color: inherit">
        <h2>{{ v.title }}</h2>
        <p class="muted">{{ v.creatorName }} · {{ fmtMin(v.durationSec) }}</p>
        <span class="badge">{{ v.cost }} {{ L('نقطة', 'credits') }}</span>
      </RouterLink>
    </div>
  </div>

  <div class="card">
    <h2>{{ L('المضاف حديثًا', 'Recently added') }}</h2>
    <p v-if="!recent.length" class="muted">{{ L('لا توجد فيديوهات بعد.', 'No videos yet.') }}</p>
    <div class="grid">
      <RouterLink v-for="v in recent" :key="v.id" :to="`/videos/${v.id}`" class="card-panel" style="text-decoration: none; color: inherit">
        <img v-if="v.thumbUrl" :src="v.thumbUrl" alt="" loading="lazy" style="width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: 10px; margin-bottom: 10px" />
        <h2>{{ v.title }}</h2>
        <p class="muted">{{ v.creatorName }} · {{ fmtMin(v.durationSec) }}</p>
        <span class="badge">{{ v.cost }} {{ L('نقطة', 'credits') }}</span>
      </RouterLink>
    </div>
  </div>
</template>