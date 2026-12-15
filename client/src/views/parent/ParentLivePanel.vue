<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';
import LiveAnalysisBlock from '../../components/LiveAnalysisBlock.vue';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);
const sessions = ref([]);
const details = ref({});
const error = ref('');
let timer;

const when = (d) => new Date(d).toLocaleString(locale.value === 'ar' ? 'ar-EG' : 'en-GB');
const label = (s) => ({ pending: L('بانتظار الموافقة', 'Pending'), approved: L('موافق عليها', 'Approved'), live: L('مباشرة الآن', 'Live now'), ended: L('انتهت', 'Ended'), declined: L('مرفوضة', 'Declined'), cancelled: L('ملغاة', 'Cancelled') }[s] || s);

async function load() {
  try { sessions.value = (await api.get('/live/guardian')).data.sessions; } catch (e) { error.value = errCode(e); }
}
async function decide(s, decision) {
  try { await api.post(`/live/${s.id}/guardian-decision`, { decision }); await load(); }
  catch (e) { error.value = errCode(e); }
}
async function showDetails(s) {
  if (details.value[s.id]) { delete details.value[s.id]; details.value = { ...details.value }; return; }
  try { details.value = { ...details.value, [s.id]: (await api.get(`/live/${s.id}/recordings`)).data }; }
  catch (e) { error.value = errCode(e); }
}

onMounted(() => { load(); timer = setInterval(load, 10000); });
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <div class="card">
    <h2>{{ L('جلسات اللايف لأبنائي', 'Live sessions of my children') }}</h2>
    <div v-if="error" class="alert error">{{ error }}</div>
    <p v-if="!sessions.length" class="muted">{{ L('لا توجد جلسات.', 'No sessions.') }}</p>
    <div v-for="s in sessions" :key="s.id" style="margin-top: 12px">
      <div class="list-item" style="margin-top: 0">
        <div>
          <b>{{ s.topic }}</b> <span class="badge">{{ label(s.status) }}</span><br />
          <span class="muted">{{ s.student.name }} ⇄ {{ s.creator.name }}</span><br />
          <span class="muted tiny">{{ when(s.scheduledAt) }} · {{ s.durationMin }} {{ L('د', 'min') }}</span>
        </div>
        <div class="row" style="flex: 0; white-space: nowrap">
          <template v-if="s.awaitingMe">
            <button class="btn ok sm" @click="decide(s, 'approved')">{{ L('موافقة', 'Approve') }}</button>
            <button class="btn danger sm" @click="decide(s, 'declined')">{{ L('رفض', 'Decline') }}</button>
          </template>
          <RouterLink v-if="s.status === 'live' || (s.status === 'approved' && s.canJoin)" :to="`/live/${s.id}`" class="btn sm">{{ L('مشاهدة مباشرة', 'Watch live') }}</RouterLink>
          <button v-if="s.status === 'ended'" class="btn ghost sm" @click="showDetails(s)">{{ L('التسجيل والتحليل', 'Recording & analysis') }}</button>
        </div>
      </div>
      <LiveAnalysisBlock v-if="details[s.id]" :analysis="details[s.id].analysis" :recordings="details[s.id].recordings" />
    </div>
  </div>
</template>