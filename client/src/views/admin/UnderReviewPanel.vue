<script setup>
import { ref, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);

const items = ref([]);
const notes = ref({});
const error = ref('');
const busy = ref('');

async function load() {
  error.value = '';
  try { items.value = (await api.get('/admin/moderation/under-review')).data.videos; }
  catch (e) { error.value = errCode(e); }
}

async function decide(v, action) {
  busy.value = v.id;
  error.value = '';
  try {
    await api.post(`/admin/moderation/${v.id}/decision`, { action, note: notes.value[v.id] || '' });
    await load();
  } catch (e) { error.value = errCode(e); }
  finally { busy.value = ''; }
}

const when = (d) => (d ? new Date(d).toLocaleString(locale.value === 'ar' ? 'ar-EG' : 'en-GB') : '—');
onMounted(load);
</script>

<template>
  <div class="card">
    <p class="muted tiny">{{ L('فيديوهات وصلها 3 تقييمات سلبية متتالية. التنبيه آلي، والقرار النهائي ليك. راجع بيانات المشاهدة والإجابات قبل ما تقرر.', 'Videos that received 3 consecutive negative ratings. The alert is automatic; the final decision is yours. Review watch data and answers first.') }}</p>
    <div v-if="error" class="alert error">{{ error }}</div>
    <p v-if="!items.length" class="muted">{{ L('لا توجد حالات قيد المراجعة.', 'No cases under review.') }}</p>

    <div v-for="v in items" :key="v.id" class="list-item" style="display: block">
      <b>{{ v.title }}</b>
      <div class="muted tiny">
        {{ L('المبدع', 'Creator') }}: {{ v.creator?.name }} ({{ v.creator?.email }}) ·
        ★ {{ v.ratingAvg }} ({{ v.ratingCount }}) ·
        {{ L('رصيد مجمّد', 'Frozen balance') }}: {{ v.frozenPoints }} ·
        {{ L('منذ', 'Since') }}: {{ when(v.since) }}
        <template v-if="v.creator?.uploadSuspended"> · {{ L('الرفع موقوف', 'Uploads suspended') }}</template>
      </div>

      <div v-for="e in v.evidence" :key="e.ratingId" class="muted tiny" style="margin-top: 6px">
        ★ {{ e.stars }} ({{ L('وضوح', 'clarity') }} {{ e.clarity }} / {{ L('دقة', 'accuracy') }} {{ e.accuracy }} / {{ L('فائدة', 'usefulness') }} {{ e.usefulness }})
        — {{ e.student?.name }}
        <template v-if="e.watch"> · {{ L('الدرجة', 'score') }}: {{ Math.round((e.watch.score || 0) * 100) }}% · {{ L('أسئلة صحيحة', 'correct') }}: {{ e.watch.correct }}/{{ e.watch.answered }}</template>
        <template v-if="e.comment"> · “{{ e.comment }}”</template>
        <template v-if="e.flagged"> · ⚠ {{ e.flagReason }}</template>
      </div>

      <input v-model="notes[v.id]" maxlength="500" :placeholder="L('ملاحظة (اختياري)', 'Note (optional)')" style="margin-top: 8px" />
      <div class="row" style="margin-top: 8px">
        <button class="btn ok sm" :disabled="busy === v.id" @click="decide(v, 'restore')">{{ L('التقييمات ظالمة: رجّع الفيديو والرصيد', 'Ratings unfair: restore video & balance') }}</button>
        <button class="btn danger sm" :disabled="busy === v.id" @click="decide(v, 'confirm')">{{ L('التقييمات صحيحة: ارفض الفيديو', 'Ratings valid: reject video') }}</button>
      </div>
    </div>
  </div>
</template>