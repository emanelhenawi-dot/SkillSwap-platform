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
const form = reactive({ topic: '', scheduledAt: '', durationMin: 30 });

const fmt = (s) => `${Math.floor((s || 0) / 60)} ${L('د', 'min')}`;
const ERR = {
  NO_LINKED_PARENT: ['حسابك قاصر ولازم يكون مربوط بولي أمر قبل طلب لايف.', 'Your account is a minor account; link a guardian before requesting a live session.'],
  OTHER_PARTY_NO_GUARDIAN: ['الطرف الآخر قاصر وغير مربوط بولي أمر.', 'The other participant is a minor without a linked guardian.'],
  INVALID_TIME: ['اختار موعد صحيح في المستقبل.', 'Pick a valid future time.'],
  INVALID_INPUT: ['اكتب موضوع الجلسة (3 حروف على الأقل).', 'Write the session topic (3+ characters).'],
  CREATOR_NOT_ELIGIBLE: ['المبدع ده لسه معندوش فيديو منشور.', 'This creator has no published video yet.'],
  TOO_MANY_REQUESTS: ['عندك طلبات كتير معلّقة.', 'You have too many open requests.']
};

async function request() {
  error.value = ok.value = '';
  busy.value = true;
  try {
    const { data: r } = await api.post('/live/requests', {
      as: 'student', withUser: id, topic: form.topic,
      scheduledAt: new Date(form.scheduledAt).toISOString(), durationMin: form.durationMin
    });
    ok.value = r.needsGuardian
      ? L('اتبعت الطلب. محتاج موافقة الأدمن وولي الأمر.', 'Request sent. It needs admin and guardian approval.')
      : L('اتبعت الطلب. بانتظار موافقة الأدمن.', 'Request sent. Waiting for admin approval.');
    form.topic = '';
  } catch (e) {
    const c = errCode(e);
    error.value = ERR[c] ? L(...ERR[c]) : c;
  } finally { busy.value = false; }
}

onMounted(async () => {
  try { data.value = (await api.get(`/creators/${id}`)).data; }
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

      <div v-if="!data.creator.isMe && data.liveEligible" class="card-panel" style="margin-top: 16px">
        <h2>{{ L('اطلب جلسة لايف', 'Request a live session') }}</h2>
        <div class="alert info" style="margin-top: 0">
          {{ L('الجلسة بتتم بعد موافقة الأدمن (وولي الأمر لو أحد الطرفين قاصر). وهتكون مسجلة ومراقبة، وبيتعمل لها تحليل بالذكاء الاصطناعي.', 'The session happens after admin approval (and a guardian if either party is a minor). It is recorded, monitored and analysed by AI.') }}
        </div>
        <form @submit.prevent="request">
          <label>{{ L('موضوع الجلسة', 'Topic') }}</label>
          <input v-model="form.topic" maxlength="200" required />
          <label>{{ L('الموعد المقترح', 'Proposed time') }}</label>
          <input v-model="form.scheduledAt" type="datetime-local" required />
          <label>{{ L('المدة', 'Duration') }}</label>
          <select v-model.number="form.durationMin">
            <option v-for="m in [15, 30, 45, 60, 90]" :key="m" :value="m">{{ m }} {{ L('دقيقة', 'min') }}</option>
          </select>
          <div v-if="error" class="alert error">{{ error }}</div>
          <div v-if="ok" class="alert ok">{{ ok }} <RouterLink to="/live">{{ L('متابعة', 'Track it') }}</RouterLink></div>
          <button class="btn block" :disabled="busy">{{ L('إرسال الطلب', 'Send request') }}</button>
        </form>
      </div>

      <div class="grid" style="margin-top: 16px">
        <p v-if="!data.videos.length" class="muted">{{ L('مفيش فيديوهات منشورة.', 'No published videos.') }}</p>
        <RouterLink v-for="v in data.videos" :key="v.id" :to="`/videos/${v.id}`" class="card-panel" style="text-decoration: none; color: inherit">
          <h2>{{ v.title }}</h2>
          <p class="muted">{{ fmt(v.durationSec) }}</p>
          <p>{{ v.description }}</p>
          <span class="badge">{{ v.cost }} {{ L('نقطة', 'credits') }}</span>
        </RouterLink>
      </div>
    </template>
  </section>
</template>