<script setup>
import { ref, reactive, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../services/api';

const props = defineProps({ videoId: { type: String, required: true } });

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);

const info = ref({ status: '', durationSec: 0, questions: [] });
const error = ref('');
const busy = ref(false);
const form = reactive({ question: '', options: ['', '', '', ''], correctIndex: 0, explanation: '', from: '', to: '' });

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function toSec(v) {
  const t = String(v || '').trim();
  if (!t) return NaN;
  if (t.includes(':')) {
    const [m, s] = t.split(':').map(Number);
    return m * 60 + (s || 0);
  }
  return Number(t);
}

const ERR = {
  INVALID_INPUT: ['السؤال والاختيارات الأربعة لازم تتكتب كاملة وبدون تكرار.', 'Write the question and four different options.'],
  INVALID_RANGE: ['الجزء اللي بيغطيه السؤال لازم يكون جوه الفيديو ومدته 20 ثانية على الأقل.', 'The covered range must be inside the video and at least 20 seconds.'],
  DURATION_UNKNOWN: ['مدة الفيديو لسه ما اتحسبتش. استني التحليل يخلص.', 'The video duration is not known yet. Wait for the analysis.'],
  ALREADY_DECIDED: ['الفيديو اتنشر، مينفعش تعدّل الأسئلة.', 'The video is published; questions can no longer change.'],
  TOO_MANY_QUESTIONS: ['وصلت للحد الأقصى من الأسئلة.', 'Question limit reached.']
};

async function load() {
  try { info.value = (await api.get(`/videos/${props.videoId}/questions`)).data; }
  catch (e) { error.value = errCode(e); }
}

async function add() {
  error.value = '';
  busy.value = true;
  try {
    await api.post(`/videos/${props.videoId}/questions`, {
      question: form.question, options: form.options, correctIndex: form.correctIndex,
      explanation: form.explanation, from: toSec(form.from), to: toSec(form.to)
    });
    Object.assign(form, { question: '', options: ['', '', '', ''], correctIndex: 0, explanation: '', from: '', to: '' });
    await load();
  } catch (e) {
    const c = errCode(e);
    error.value = ERR[c] ? L(...ERR[c]) : c;
  } finally { busy.value = false; }
}

async function remove(q) {
  try { await api.delete(`/videos/${props.videoId}/questions/${q.id}`); await load(); }
  catch (e) { const c = errCode(e); error.value = ERR[c] ? L(...ERR[c]) : c; }
}

onMounted(load);
</script>

<template>
  <div class="soft-note">
    <b>{{ L('أسئلة الفيديو', 'Video questions') }}</b>
    <p>{{ L('أسئلتك ليها الأولوية: بتظهر للطالب قبل أسئلة الذكاء الاصطناعي، في وقت عشوائي بعد ما الجزء اللي بتغطيه يتشرح.', 'Your questions take priority over the AI ones and appear at a random moment after the part they cover has been explained.') }}</p>
    <div v-if="error" class="alert error">{{ ERR[error] ? L(...ERR[error]) : error }}</div>

    <div v-for="q in info.questions" :key="q.id" class="list-item" style="background: #fff">
      <div>
        <span class="badge" :class="q.source === 'creator' ? 'approved' : ''">{{ q.source === 'creator' ? L('مبدع', 'Creator') : 'AI' }}</span>
        <b style="margin-inline-start: 6px">{{ q.question }}</b>
        <div class="muted tiny">{{ fmt(q.from) }} → {{ q.to != null ? fmt(q.to) : '…' }}</div>
        <div v-for="(o, i) in q.options" :key="i" class="tiny" style="margin-inline-start: 12px">{{ i === q.correctIndex ? '✓' : '•' }} {{ o }}</div>
      </div>
      <button v-if="info.status !== 'accepted'" class="btn danger sm" style="flex: 0" @click="remove(q)">{{ L('حذف', 'Delete') }}</button>
    </div>

    <form v-if="info.status !== 'accepted'" style="margin-top: 14px" @submit.prevent="add">
      <label>{{ L('نص السؤال', 'Question') }}</label>
      <input v-model="form.question" maxlength="300" required />
      <label>{{ L('الاختيارات (حدد الصح)', 'Options (select the correct one)') }}</label>
      <div v-for="(_, i) in form.options" :key="i" class="row" style="align-items: center; margin-top: 6px">
        <input v-model="form.correctIndex" type="radio" :value="i" style="width: auto; flex: 0" />
        <input v-model="form.options[i]" maxlength="200" required :placeholder="L('اختيار', 'Option') + ' ' + (i + 1)" />
      </div>
      <label>{{ L('الجزء اللي بيغطيه السؤال (من - إلى) مثال 10:00 و 14:30', 'Range the question covers (from - to), e.g. 10:00 and 14:30') }}</label>
      <div class="row">
        <input v-model="form.from" required placeholder="mm:ss" />
        <input v-model="form.to" required placeholder="mm:ss" />
      </div>
      <p v-if="info.durationSec" class="muted tiny">{{ L('مدة الفيديو', 'Video length') }}: {{ fmt(info.durationSec) }}</p>
      <label>{{ L('شرح الإجابة (اختياري)', 'Explanation (optional)') }}</label>
      <input v-model="form.explanation" maxlength="400" />
      <button class="btn block" :disabled="busy">{{ L('إضافة السؤال', 'Add question') }}</button>
    </form>
  </div>
</template>