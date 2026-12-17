<script setup>
import { ref, reactive, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);
const id = useRoute().params.id;

const data = ref(null);
const error = ref('');
const ok = ref('');
const busy = ref(false);
const asRole = ref('student'); // student = بطلب لايف من مبدع، creator = بدعو طالب للايف
const form = reactive({ topic: '', scheduledAt: '', durationMin: 60 });
const COMP = {
  substance: ['قيمة المحتوى', 'Content value'],
  language: ['وضوح اللغة', 'Language clarity'],
  production: ['جودة الصوت والصورة', 'Audio & video quality'],
  originality: ['الأصالة (عدم التكرار)', 'Originality'],
  learning: ['نتيجة تعلّم الطلاب', 'Student learning outcome'],
  audience: ['رأي الطلاب', 'Student ratings']
};
const VERDICT = {
  outstanding: ['متميز', 'Outstanding'],
  solid: ['جيد', 'Solid'],
  average: ['متوسط', 'Average'],
  weak: ['ضعيف', 'Weak'],
  insufficient_data: ['بيانات غير كافية للحكم', 'Not enough data to judge']
};
const CONF = { high: ['عالية', 'High'], medium: ['متوسطة', 'Medium'], low: ['منخفضة', 'Low'] };
const barColor = (n) => (n >= 70 ? '#2e9e5b' : n >= 50 ? '#e0a526' : '#d64545');
const fmt = (s) => `${Math.floor((s || 0) / 60)} ${L('د', 'min')}`;
const ERR = {
  NO_LINKED_PARENT: ['حسابك قاصر ولازم يكون مربوط بولي أمر قبل طلب لايف.', 'Your account is a minor account; link a guardian before requesting a live session.'],
  OTHER_PARTY_NO_GUARDIAN: ['الطرف الآخر قاصر وغير مربوط بولي أمر.', 'The other participant is a minor without a linked guardian.'],
  INVALID_TIME: ['اختار موعد صحيح في المستقبل.', 'Pick a valid future time.'],
  INVALID_INPUT: ['اكتب موضوع الجلسة (3 حروف على الأقل).', 'Write the session topic (3+ characters).'],
  CREATOR_NOT_ELIGIBLE: ['المبدع ده لسه معندوش فيديو منشور.', 'This creator has no published video yet.'],
  TOO_MANY_REQUESTS: ['عندك طلبات كتير معلّقة.', 'You have too many open requests.'],
  INSUFFICIENT_CREDITS: ['رصيدك مش كفاية: طلب اللايف بيحجز 3 نقاط.', 'Not enough points: a live request holds 3 points.']
};

async function request() {
  error.value = ok.value = '';
  busy.value = true;
  try {
    const { data: r } = await api.post('/live/requests', {
      as: asRole.value, withUser: id, topic: form.topic,
      scheduledAt: new Date(form.scheduledAt).toISOString(), durationMin: form.durationMin
    });
        ok.value = r.needsGuardian
      ? L('اتبعت الطلب وتم حجز 3 نقاط. محتاج موافقة المبدع ثم الأدمن وولي الأمر.', 'Request sent and 3 points held. It needs the creator, then admin and guardian approval.')
      : L('اتبعت الطلب وتم حجز 3 نقاط. بانتظار موافقة المبدع ثم الأدمن.', 'Request sent and 3 points held. Waiting for the creator, then admin approval.');
    form.topic = '';
  } catch (e) {
    const c = errCode(e);
    error.value = ERR[c] ? L(...ERR[c]) : c;
  } finally { busy.value = false; }
}

onMounted(async () => {
  try { data.value = (await api.get(`/creators/${id}`)).data;
    asRole.value = data.value.liveEligible ? 'student' : 'creator';
   }
  catch (e) { error.value = L('صفحة المبدع غير موجودة.', 'Creator not found.'); }
});
</script>

<template>
  <section class="page-wrap">
    <div v-if="error && !data" class="alert error">{{ error }}</div>
    <template v-if="data">
      <div class="card-panel">
        <span class="eyebrow">{{ L('صفحة المبدع', 'CREATOR') }}</span>
        <h1 style="margin: 6px 0">{{ data.creator.name }}</h1>
        <p class="muted">{{ data.videos.length }} {{ L('فيديو منشور', 'published videos') }}</p>
        <RouterLink to="/live" class="btn ghost sm">{{ L('جلسات اللايف الخاصة بي', 'My live sessions') }}</RouterLink>
      </div>

      <div v-if="!data.creator.isMe && (data.liveEligible || data.iAmEligible)" class="card-panel" style="margin-top: 16px">
                <div v-if="data.liveEligible && data.iAmEligible" class="row" style="margin-bottom: 10px; gap: 14px">
                          <label><input v-model="asRole" type="radio" value="student" /> {{ L('أطلب لايف منه', 'Request a live from them') }}</label>
                                    <label><input v-model="asRole" type="radio" value="creator" /> {{ L('أدعوه للايف', 'Invite them to a live') }}</label>
                                            </div>
        <h2>{{ L('اطلب جلسة لايف', 'Request a live session') }}</h2>
        <div class="alert info" style="margin-top: 0">
          {{ L('هيتم حجز منك 3 نقاط (بترجع لو الطلب اترفض أو الجلسة ما انعقدتش). الجلسة بتتم بعد موافقة المبدع ثم الأدمن (وولي الأمر لو أحد الطرفين قاصر)، وهتكون مسجلة ومراقبة', '3  points are held from you (refunded if the request is declined or the session does not take place). The session happens after the creator, then admin approval (and a guardian if either party is a minor). It is recorded.') }}
        </div>
        <form @submit.prevent="request">
          <label>{{ L('موضوع الجلسة', 'Topic') }}</label>
          <input v-model="form.topic" maxlength="200" required />
          <label>{{ L('الموعد المقترح', 'Proposed time') }}</label>
          <input v-model="form.scheduledAt" type="datetime-local" required />
          <label>{{ L('المدة', 'Duration') }}</label>
          <select v-model.number="form.durationMin">
            <option v-for="m in [60]" :key="m" :value="m">{{ m }} {{ L('دقيقة', 'min') }}</option>
          </select>
          <div v-if="error" class="alert error">{{ error }}</div>
          <div v-if="ok" class="alert ok">{{ ok }} <RouterLink to="/live">{{ L('متابعة', 'Track it') }}</RouterLink></div>
          <button class="btn block" :disabled="busy">{{ L('إرسال الطلب', 'Send request') }}</button>
        </form>
      </div>
      <div v-if="data.evaluation" class="card-panel" style="margin-top: 16px">
        <h2>{{ L('التقييم الشامل للمبدع', 'Overall creator evaluation') }}</h2>
        <p>
          <b v-if="data.evaluation.overall !== null" style="font-size: 22px">{{ data.evaluation.overall }}/100</b>
          <span class="badge" style="margin-inline-start: 8px">{{ L(...VERDICT[data.evaluation.verdict]) }}</span>
          <span class="muted tiny" style="margin-inline-start: 8px">{{ L('درجة الثقة', 'Confidence') }}: {{ L(...CONF[data.evaluation.confidence]) }}</span>
        </p>
        <template v-for="(label, key) in COMP" :key="key">
          <div v-if="data.evaluation.components[key] !== null" style="margin: 6px 0">
            <div class="tiny">{{ L(...label) }}: <b>{{ data.evaluation.components[key] }}/100</b></div>
            <div style="background: rgba(128, 128, 128, 0.2); border-radius: 6px; height: 8px; overflow: hidden">
              <div :style="{ width: data.evaluation.components[key] + '%', background: barColor(data.evaluation.components[key]), height: '8px' }"></div>
            </div>
          </div>
        </template>
        <p v-if="data.evaluation.weaknesses.length" class="tiny">{{ L('نقاط تحتاج تحسين', 'Needs improvement') }}: {{ data.evaluation.weaknesses.map((k) => L(...COMP[k])).join('، ') }}</p>
        <p v-if="data.evaluation.strengths.length" class="tiny">{{ L('نقاط القوة', 'Strengths') }}: {{ data.evaluation.strengths.map((k) => L(...COMP[k])).join('، ') }}</p>
        <p class="muted tiny">
          {{ L(`مبني على ${data.evaluation.sample.analysedVideos} فيديو محلَّل، ${data.evaluation.sample.watches} مشاهدة، ${data.evaluation.sample.ratings} تقييم. تقدير آلي بيساعد في الاختيار وليس حكمًا نهائيًا، والقرارات الإدارية بيتخذها مشرف بشري.`, `Based on ${data.evaluation.sample.analysedVideos} analysed videos, ${data.evaluation.sample.watches} watches and ${data.evaluation.sample.ratings} ratings. An automated estimate to help you choose, not a final judgement; administrative decisions are made by a human admin.`) }}
        </p>
      </div>
      <div class="grid" style="margin-top: 16px">
        <p v-if="!data.videos.length" class="muted">{{ L('مفيش فيديوهات منشورة.', 'No published videos.') }}</p>
        <RouterLink v-for="v in data.videos" :key="v.id" :to="`/videos/${v.id}`" class="card-panel" style="text-decoration: none; color: inherit">
          <img v-if="v.thumbUrl" :src="v.thumbUrl" alt="" loading="lazy" style="width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: 10px; margin-bottom: 10px" />
          <h2>{{ v.title }}</h2>
          <p class="muted">{{ fmt(v.durationSec) }}</p>
          <p>{{ v.description }}</p>
          <span class="badge">{{ v.cost }} {{ L('نقطة', 'credits') }}</span>
        </RouterLink>
      </div>
    </template>
  </section>
</template>