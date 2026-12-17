<script setup>
import { ref, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';

const { locale, t, te } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);

const data = ref(null);
const error = ref('');

const mmss = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, '0')}`;
const fmtDur = (s) => `${Math.floor((s || 0) / 60)} ${L('د', 'min')}`;
const statusText = (s) => ({
  pending: L('قيد الانتظار', 'Pending'), accepted: L('مقبول', 'Accepted'),
  rejected: L('مرفوض', 'Rejected'), under_review: L('قيد المراجعة', 'Under review')
}[s] || s);
const pctText = (n) => (n === null || n === undefined ? '—' : `${n}%`);
const barColor = (n) => (n === null ? '#9aa0a6' : n >= 70 ? '#2e9e5b' : n >= 50 ? '#e0a526' : '#d64545');

onMounted(async () => {
  try { data.value = (await api.get('/creator-stats')).data; }
  catch (e) {
    const c = errCode(e);
    error.value = te('errors.' + c) ? t('errors.' + c) : L('حصلت مشكلة. حاول تاني.', 'Something went wrong. Please try again.');
  }
});
</script>

<template>
  <div class="container">
    <h1>{{ L('لوحة المبدع', 'Creator Dashboard') }}</h1>
    <div v-if="error" class="alert error">{{ error }}</div>

    <template v-if="data">
      <div v-if="data.summary.uploadSuspended" class="alert error">
        {{ L('رفع الفيديوهات موقوف عندك بسبب تقييمات سلبية مؤكدة. جلسة لايف 1-1 مؤهِّلة بترجعه.', 'Your video uploads are suspended because of confirmed negative ratings. A qualifying 1-on-1 live session restores them.') }}
      </div>
      <div v-if="data.summary.heldPoints > 0" class="alert info">
        {{ L(`رصيد مجمّد مؤقتًا بانتظار مراجعة الأدمن: ${data.summary.heldPoints} نقطة`, `Balance temporarily frozen pending admin review: ${data.summary.heldPoints} points`) }}
      </div>

      <div class="stats">
        <div class="stat"><b>{{ data.summary.videos }}</b>{{ L('فيديوهاتي', 'My videos') }}</div>
        <div class="stat"><b>{{ data.summary.accepted }}</b>{{ L('منشورة', 'Published') }}</div>
        <div class="stat"><b>{{ data.summary.totalViews }}</b>{{ L('مشاهدات موثّقة', 'Verified watches') }}</div>
        <div class="stat"><b>{{ data.summary.totalEarned }}</b>{{ L('إجمالي الأرباح (نقطة)', 'Total earnings (points)') }}</div>
      </div>

      <div v-if="data.daily.length" class="card-panel" style="margin-top: 16px">
        <h2>{{ L('الأرباح آخر 14 يوم', 'Earnings, last 14 days') }}</h2>
        <p class="muted tiny">
          <span v-for="d in data.daily" :key="d.day" style="margin-inline-end: 12px">{{ d.day.slice(5) }}: <b>{{ d.amount }}</b></span>
        </p>
      </div>

      <p v-if="!data.videos.length" class="muted" style="margin-top: 16px">{{ L('لسه ما رفعتش فيديوهات.', 'You have not uploaded any videos yet.') }}</p>

      <div v-for="v in data.videos" :key="v.id" class="card-panel" style="margin-top: 16px">
        <h2>{{ v.title }}</h2>
        <p class="muted tiny">
          {{ statusText(v.status) }} · {{ fmtDur(v.durationSec) }} ·
          {{ L('بدأ المشاهدة', 'Started') }}: {{ v.started }} ·
          {{ L('أكمل', 'Completed') }}: {{ v.completed }} ({{ pctText(v.completionPct) }}) ·
          {{ L('متوسط الدرجة', 'Avg score') }}: {{ pctText(v.avgScorePct) }} ·
          <template v-if="v.ratingCount">★ {{ v.ratingAvg }} ({{ v.ratingCount }})</template><template v-else>{{ L('بدون تقييمات', 'No ratings') }}</template> ·
          {{ L('أرباح تقديرية', 'Estimated earnings') }}: {{ v.estimatedEarnings }}
          <template v-if="v.frozenPoints"> · {{ L('مجمّد', 'Frozen') }}: {{ v.frozenPoints }}</template>
        </p>

        <h3>{{ L('نسبة فهم الطلاب لكل جزء', 'Student understanding per part') }}</h3>
        <p v-if="!v.parts.length" class="muted tiny">{{ L('لا توجد أسئلة لهذا الفيديو.', 'This video has no questions.') }}</p>
        <div v-for="p in v.parts" :key="p.n" style="margin: 8px 0">
          <div class="muted tiny">
            {{ L('الجزء', 'Part') }} {{ p.n }} · {{ mmss(p.at) }} · {{ p.source === 'creator' ? L('سؤالك', 'your question') : L('سؤال AI', 'AI question') }} — {{ p.question }}
          </div>
          <div style="background: rgba(128, 128, 128, 0.2); border-radius: 6px; height: 10px; overflow: hidden">
            <div :style="{ width: (p.understoodPct || 0) + '%', background: barColor(p.understoodPct), height: '10px' }"></div>
          </div>
          <div class="tiny">
            {{ L('فهموا', 'Understood') }}: <b>{{ pctText(p.understoodPct) }}</b> ·
            {{ L('من أول محاولة', 'First try') }}: {{ pctText(p.firstTryPct) }} ·
            {{ L('عدد الإجابات', 'Answers') }}: {{ p.answered }}
          </div>
        </div>
      </div>
    </template>
  </div>
</template>