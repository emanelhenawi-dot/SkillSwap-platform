<script setup>
import { ref, onMounted, onUnmounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';
import LiveAnalysisBlock from '../../components/LiveAnalysisBlock.vue';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);

const TABS = [
  ['pending', 'طلبات جديدة', 'Requests'],
  ['approved', 'موافق عليها', 'Approved'],
  ['live', 'مباشرة الآن', 'Live now'],
  ['ended', 'انتهت + تحليل', 'Ended + analysis'],
  ['declined', 'مرفوضة', 'Declined']
];
const status = ref('pending');
const sessions = ref([]);
const notes = ref({});
const details = ref({});
const error = ref('');
let timer;

const when = (d) => new Date(d).toLocaleString(locale.value === 'ar' ? 'ar-EG' : 'en-GB');
const gs = (s) => (s.guardians.length ? s.guardians.map((g) => g.status).join(' / ') : L('لا يلزم', 'not required'));

async function load() {
  try { sessions.value = (await api.get('/live/admin', { params: { status: status.value } })).data.sessions; error.value = ''; }
  catch (e) { error.value = errCode(e); }
}
async function decide(s, decision) {
  try { await api.post(`/live/${s.id}/admin-decision`, { decision, note: notes.value[s.id] || '' }); await load(); }
  catch (e) { error.value = errCode(e); }
}
async function endNow(s) {
  if (!confirm(L('إنهاء الجلسة فوراً؟', 'End this session now?'))) return;
  try { await api.post(`/live/${s.id}/end`); await load(); } catch (e) { error.value = errCode(e); }
}
async function showDetails(s) {
  if (details.value[s.id]) { delete details.value[s.id]; details.value = { ...details.value }; return; }
  try { details.value = { ...details.value, [s.id]: (await api.get(`/live/${s.id}/recordings`)).data }; }
  catch (e) { error.value = errCode(e); }
}
async function reanalyze(s) {
  try { await api.post(`/live/${s.id}/analyze`); error.value = ''; await load(); }
  catch (e) { error.value = errCode(e); }
}

watch(status, load);
onMounted(() => { load(); timer = setInterval(load, 8000); });
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <div>
    <div class="tabs">
      <button v-for="t in TABS" :key="t[0]" :class="{ active: status === t[0] }" @click="status = t[0]">{{ L(t[1], t[2]) }}</button>
    </div>
    <div v-if="error" class="alert error">{{ error }}</div>
    <p v-if="!sessions.length" class="muted">{{ L('لا يوجد شيء هنا.', 'Nothing here.') }}</p>

    <div v-for="s in sessions" :key="s.id" class="card">
      <div class="list-item" style="margin-top: 0">
        <div>
          <b>{{ s.topic }}</b>
          <span v-if="s.student.isMinor || s.creator.isMinor" class="badge pending" style="margin-inline-start: 8px">{{ L('قاصر', 'Minor') }}</span><br />
          <span class="muted">{{ L('الطالب', 'Student') }}: {{ s.student.name }} · {{ L('المبدع', 'Creator') }}: {{ s.creator.name }}</span><br />
          <span class="muted tiny">{{ when(s.scheduledAt) }} · {{ s.durationMin }} {{ L('د', 'min') }} · {{ L('ولي الأمر', 'Guardian') }}: {{ gs(s) }} · {{ L('بدأها', 'Initiated by') }}: {{ s.initiatedBy }} · {{ L('الطرف التاني', 'Other party') }}: {{ s.peer }} · {{ L('نقاط محجوزة', 'Held points') }}: {{ s.hold?.points || 0 }} ({{ s.hold?.status }})</span>
        </div>
        <div class="row" style="flex: 0; white-space: nowrap">
          <RouterLink v-if="s.status === 'live' || (s.status === 'approved' && s.canJoin)" :to="`/live/${s.id}`" class="btn sm">{{ L('مراقبة مباشرة', 'Watch live') }}</RouterLink>
          <button v-if="s.status === 'live'" class="btn danger sm" @click="endNow(s)">{{ L('إنهاء', 'End') }}</button>
          <button v-if="s.status === 'ended'" class="btn ghost sm" @click="showDetails(s)">{{ L('التسجيل والتحليل', 'Recording & analysis') }}</button>
        </div>
      </div>

      <div v-if="s.status === 'pending' || s.status === 'approved'" style="margin-top: 10px">
        <p class="muted tiny">{{ L('قرار الأدمن', 'Admin decision') }}: {{ s.admin.status }}</p>
        <input v-model="notes[s.id]" maxlength="300" :placeholder="L('ملاحظة (اختياري)', 'Note (optional)')" />
        <div class="row" style="margin-top: 8px">
          <button v-if="s.admin.status !== 'approved'" class="btn ok sm" @click="decide(s, 'approved')">{{ L('موافقة', 'Approve') }}</button>
          <button class="btn danger sm" @click="decide(s, 'declined')">{{ L('رفض', 'Decline') }}</button>
        </div>
        <p v-if="s.guardians.length" class="muted tiny">{{ L('الجلسة ما تبدأش إلا بعد موافقة ولي الأمر كمان.', 'The session only starts after the guardian approves too.') }}</p>
      </div>

      <div v-if="details[s.id]" style="margin-top: 10px">
        <LiveAnalysisBlock :analysis="details[s.id].analysis" :recordings="details[s.id].recordings" />
        <button class="btn ghost sm" @click="reanalyze(s)">{{ L('إعادة التحليل', 'Re-run analysis') }}</button>
      </div>
    </div>
  </div>
</template>