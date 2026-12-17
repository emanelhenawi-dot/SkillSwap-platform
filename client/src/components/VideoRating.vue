<script setup>
import { ref, reactive, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../services/api';

const props = defineProps({ videoId: { type: String, required: true } });
const emit = defineEmits(['status']);
const { locale, t, te } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);

const info = ref(null);
const form = reactive({ stars: 0, clarity: 0, accuracy: 0, usefulness: 0, comment: '' });
const busy = ref(false);
const error = ref('');
const done = ref(false);

const criteria = [
  { key: 'clarity', ar: 'وضوح الشرح', en: 'Clarity of explanation' },
  { key: 'accuracy', ar: 'دقة المعلومات', en: 'Accuracy of information' },
  { key: 'usefulness', ar: 'فائدة المحتوى', en: 'Usefulness of the content' }
];

async function load() {
  try { info.value = (await api.get(`/ratings/videos/${props.videoId}`)).data; }
  catch { info.value = null; }
    emit('status', !!info.value?.mine);
}

async function submit() {
  error.value = '';
  if (!form.stars || !form.clarity || !form.accuracy || !form.usefulness) {
    error.value = L('اختر التقييم لكل البنود.', 'Please rate every item.');
    return;
  }
  busy.value = true;
  try {
    await api.post(`/ratings/videos/${props.videoId}`, { ...form });
    done.value = true;
    await load();
  } catch (e) {
    const c = errCode(e);
    error.value = te('errors.' + c) ? t('errors.' + c) : L('حصلت مشكلة. حاول تاني.', 'Something went wrong. Please try again.');
  } finally { busy.value = false; }
}

onMounted(load);
defineExpose({ reload: load });
</script>

<template>
  <div v-if="info" class="video-rating">
    <h2>{{ L('تقييمات الفيديو', 'Video ratings') }}</h2>
    <p v-if="!info.count" class="muted">{{ L('لا توجد تقييمات بعد.', 'No ratings yet.') }}</p>
    <template v-else>
      <p><b style="font-size: 20px">★ {{ info.avg }}</b> <span class="muted">({{ info.count }} {{ L('تقييم', 'ratings') }})</span></p>
      <p class="muted tiny">
        {{ L('الوضوح', 'Clarity') }}: {{ info.criteria.clarity }} ·
        {{ L('الدقة', 'Accuracy') }}: {{ info.criteria.accuracy }} ·
        {{ L('الفائدة', 'Usefulness') }}: {{ info.criteria.usefulness }}
      </p>
      <p v-for="c in info.comments" :key="c.at" class="muted tiny">★ {{ c.stars }} — {{ c.comment }}</p>
    </template>

    <div v-if="done || info.mine" class="alert ok">{{ L('شكرًا! تم حفظ تقييمك.', 'Thanks! Your rating was saved.') }}</div>

    <form v-else-if="info.canRate" @submit.prevent="submit">
      <h3>{{ L('قيّم الفيديو', 'Rate this video') }}</h3>
      <label>{{ L('التقييم العام', 'Overall rating') }}</label>
      <div>
        <span v-for="n in 5" :key="n" role="button" style="cursor: pointer; font-size: 24px" :style="{ color: n <= form.stars ? '#f5b301' : '#9aa0a6' }" @click="form.stars = n">★</span>
      </div>
      <template v-for="c in criteria" :key="c.key">
        <label>{{ L(c.ar, c.en) }}</label>
        <div>
          <span v-for="n in 5" :key="n" role="button" style="cursor: pointer; font-size: 20px" :style="{ color: n <= form[c.key] ? '#f5b301' : '#9aa0a6' }" @click="form[c.key] = n">★</span>
        </div>
      </template>
      <label>{{ L('تعليق (اختياري)', 'Comment (optional)') }}</label>
      <textarea v-model="form.comment" maxlength="300" rows="2"></textarea>
      <div v-if="error" class="alert error">{{ error }}</div>
      <button class="btn block" :disabled="busy">{{ L('إرسال التقييم', 'Submit rating') }}</button>
    </form>
  </div>
</template>