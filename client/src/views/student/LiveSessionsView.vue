<script setup>
import { ref, reactive, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';
import { useAuthStore } from '../../stores/auth';
import LiveAnalysisBlock from '../../components/LiveAnalysisBlock.vue';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);
const auth = useAuthStore();

const sessions = ref([]);
const creators = ref([]);
const tab = ref('sessions');
const error = ref('');
const ok = ref('');
const open = ref(null);
const busy = ref(false);
const invite = reactive({ withEmail: '', topic: '', scheduledAt: '', durationMin: 60 });
let timer;

const when = (d) => new Date(d).toLocaleString(locale.value === 'ar' ? 'ar-EG' : 'en-GB');
const STATUS = {
  pending: ['بانتظار الموافقة', 'Awaiting approval', 'pending'],
  approved: ['تمت الموافقة', 'Approved', 'approved'],
  declined: ['مرفوضة', 'Declined', 'rejected'],
  cancelled: ['ملغاة', 'Cancelled', 'rejected'],
  live: ['مباشرة الآن', 'Live now', 'approved'],
  ended: ['انتهت', 'Ended', '']
};
const st = (s) => STATUS[s.status] || [s.status, s.status, ''];
const iAm = (s) => (String(s.student.id) === String(auth.user?.id) ? 'student' : 'creator');
const other = (s) => (iAm(s) === 'student' ? s.creator : s.student);
const gStatus = (s) => (s.guardians.length ? s.guardians.map((g) => g.status).join(' / ') : '—');

const ERR = {
  USER_NOT_FOUND: ['ما لقيناش طالب بالإيميل ده.', 'No student found with that email.'],
  CREATOR_NOT_ELIGIBLE: ['لازم يكون عندك فيديو منشور عشان تعمل جلسة كمبدع.', 'You need a published video to host a session.'],
  NO_LINKED_PARENT: ['حسابك قاصر ولازم يكون مربوط بولي أمر.', 'Your account is a minor account and needs a linked guardian.'],
  OTHER_PARTY_NO_GUARDIAN: ['الطالب قاصر وغير مربوط بولي أمر.', 'The student is a minor without a linked guardian.'],
  INVALID_TIME: ['اختار موعد صحيح في المستقبل.', 'Pick a valid future time.'],
  INVALID_INPUT: ['اكتب موضوع الجلسة.', 'Write the session topic.'],
  INSUFFICIENT_CREDITS: ['رصيدك مش كفاية: اللايف بيحجز 3 نقاط.', 'Not enough points: a live request holds 3 points.'],
  AWAITING_PEER: ['بانتظار موافقة الطرف التاني.', 'Waiting for the other party to accept.']
};

async function load() {
  try { sessions.value = (await api.get('/live/mine')).data.sessions; } catch { /* keep */ }
}
async function loadCreators() {
  creators.value = (await api.get('/creators')).data.creators;
}
async function cancel(s) {
  try { await api.post(`/live/${s.id}/cancel`); await load(); }
  catch (e) { error.value = errCode(e); }
}
async function peerDecide(s, decision) {
  error.value = '';
  try { await api.post(`/live/${s.id}/peer-decision`, { decision }); await load(); }
  catch (e) { error.value = errCode(e); }
}
async function sendInvite() {
  error.value = ok.value = '';
  busy.value = true;
  try {
    await api.post('/live/requests', {
      as: 'creator', withEmail: invite.withEmail, topic: invite.topic,
      scheduledAt: new Date(invite.scheduledAt).toISOString(), durationMin: invite.durationMin
    });
    ok.value = L('اتبعت الطلب وتم حجز 3 نقاط. بانتظار موافقة الطالب ثم الأدمن (وولي الأمر للقاصر).', 'Request sent and 3 points held. Waiting for the student, then admin (and guardian for minors) approval.');
    invite.withEmail = invite.topic = '';
    await load();
  } catch (e) {
    const c = errCode(e);
    error.value = ERR[c] ? L(...ERR[c]) : c;
  } finally { busy.value = false; }
}
const hasAnalysis = (s) => s.status === 'ended' && s.analysis && s.analysis.status === 'done';

onMounted(() => { load(); loadCreators(); timer = setInterval(load, 10000); });
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <section class="page-wrap">
    <div class="page-heading">
      <span class="eyebrow">{{ L('التعلّم', 'MY LEARNING') }}</span>
      <h1>{{ L('جلسات اللايف', 'Live sessions') }}</h1>
    </div>
    <div class="tabs">
      <button :class="{ active: tab === 'sessions' }" @click="tab = 'sessions'">{{ L('جلساتي', 'My sessions') }}</button>
      <button :class="{ active: tab === 'creators' }" @click="tab = 'creators'">{{ L('المبدعون', 'Creators') }}</button>
      <button :class="{ active: tab === 'invite' }" @click="tab = 'invite'">{{ L('دعوة طالب (كمبدع)', 'Invite a student (as creator)') }}</button>
    </div>
    <div v-if="error" class="alert error">{{ ERR[error] ? L(...ERR[error]) : error }}</div>

    <div v-if="tab === 'sessions'" class="card-panel">
      <p v-if="!sessions.length" class="muted">{{ L('مفيش جلسات لسه. افتح صفحة مبدع واطلب لايف.', 'No sessions yet. Open a creator page and request one.') }}</p>
      <div v-for="s in sessions" :key="s.id" class="card" style="margin-top: 12px">
        <div class="list-item" style="margin-top: 0">
          <div>
            <b>{{ s.topic }}</b>
            <span class="badge" :class="st(s)[2]" style="margin-inline-start: 8px">{{ L(st(s)[0], st(s)[1]) }}</span><br />
            <span class="muted">{{ iAm(s) === 'student' ? L('مع المبدع', 'with creator') : L('مع الطالب', 'with student') }} {{ other(s).name }} · {{ when(s.scheduledAt) }} · {{ s.durationMin }} {{ L('د', 'min') }}</span><br />
            <span class="muted tiny">{{ L('الطرف التاني', 'Other party') }}: {{ s.peer }} · {{ L('الأدمن', 'Admin') }}: {{ s.admin.status }} · {{ L('ولي الأمر', 'Guardian') }}: {{ gStatus(s) }}</span>
            <div v-if="s.hold && s.hold.status !== 'none'" class="muted tiny">{{ L(`نقاط محجوزة: ${s.hold.points} (${s.hold.status})`, `Held points: ${s.hold.points} (${s.hold.status})`) }}</div>
            <div v-if="s.admin.note" class="muted tiny">{{ s.admin.note }}</div>
          </div>
          <div class="row" style="flex: 0; white-space: nowrap">
            <button v-if="s.awaitingMe" class="btn ok sm" @click="peerDecide(s, 'approved')">{{ L('قبول', 'Accept') }}</button>
            <button v-if="s.awaitingMe" class="btn danger sm" @click="peerDecide(s, 'declined')">{{ L('رفض', 'Decline') }}</button>
            <RouterLink v-if="s.canJoin" :to="`/live/${s.id}`" class="btn ok sm">{{ L('دخول الجلسة', 'Join') }}</RouterLink>
            <button v-if="['pending', 'approved'].includes(s.status)" class="btn danger sm" @click="cancel(s)">{{ L('إلغاء', 'Cancel') }}</button>
            <button v-if="hasAnalysis(s)" class="btn ghost sm" @click="open = open === s.id ? null : s.id">{{ L('التحليل', 'Analysis') }}</button>
          </div>
        </div>
        <p v-if="s.status === 'approved' && !s.canJoin" class="muted tiny">
          {{ L('الغرفة بتفتح قبل الميعاد بـ 10 دقايق.', 'The room opens 10 minutes before the start time.') }}
        </p>
        <LiveAnalysisBlock v-if="open === s.id" :analysis="s.analysis" :show-transcript="false" />
      </div>
    </div>

    <div v-if="tab === 'creators'" class="grid">
      <p v-if="!creators.length" class="muted">{{ L('لا يوجد مبدعون بعد.', 'No creators yet.') }}</p>
      <RouterLink v-for="c in creators" :key="c.id" :to="`/creators/${c.id}`" class="card-panel" style="text-decoration: none; color: inherit">
        <h2>{{ c.name }}</h2>
        <span class="badge">{{ c.videos }} {{ L('فيديو', 'videos') }}</span>
      </RouterLink>
    </div>

    <div v-if="tab === 'invite'" class="card-panel">
      <div class="alert info" style="margin-top: 0">
        {{ L('كمبدع تقدر تدعو طالب للايف بالإيميل. هيتحجز منك 3 نقاط، والجلسة محتاجة موافقة الطالب ثم الأدمن (وولي الأمر لو أحد الطرفين قاصر).', 'As a creator you can invite a student by email. 3 points are held from you, and the session needs the student, then admin approval (and a guardian if either side is a minor).') }}
      </div>
      <form @submit.prevent="sendInvite">
        <label>{{ L('إيميل الطالب', 'Student email') }}</label>
        <input v-model="invite.withEmail" type="email" required />
        <label>{{ L('موضوع الجلسة', 'Topic') }}</label>
        <input v-model="invite.topic" maxlength="200" required />
        <label>{{ L('الموعد', 'Time') }}</label>
        <input v-model="invite.scheduledAt" type="datetime-local" required />
        <label>{{ L('المدة', 'Duration') }}</label>
        <select v-model.number="invite.durationMin">
          <option v-for="m in [60]" :key="m" :value="m">{{ m }} {{ L('دقيقة', 'min') }}</option>
        </select>
        <div v-if="ok" class="alert ok">{{ ok }}</div>
        <button class="btn block" :disabled="busy">{{ L('إرسال الدعوة', 'Send invitation') }}</button>
      </form>
    </div>
  </section>
</template>