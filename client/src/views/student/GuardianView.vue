
<script setup>
import { ref, onMounted } from 'vue';
import api from '../../services/api';
import { useI18n } from 'vue-i18n';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);
const guardians = ref([]);
const requests = ref([]);
const email = ref('');
const message = ref('');

async function loadData() {
  try {
    const [linked, incoming] = await Promise.all([
      api.get('/parent-links/my-guardians'),
      api.get('/parent-links/incoming')
    ]);

    guardians.value = linked.data.guardians;
    requests.value = incoming.data.requests;
  } catch {
    message.value =L('تعذر تحميل بيانات ولي الأمر.', 'Could not load guardian data.');
  }
}

async function requestGuardian() {
  try {
    await api.post('/parent-links/request', {
      email: email.value
    });

    email.value = '';
    message.value = L('تم إرسال طلب الربط.', 'Link request sent.');
    await loadData();
  } catch (error) {
    message.value =
      error.response?.data?.code ||
    L('تعذر قبول الطلب.', 'Could not accept the request.');
  }
}

async function approveGuardian(id) {
  try {
    await api.post(
      `/parent-links/${id}/approve-student`
    );

    await loadData();
  } catch {
    message.value =L('تعذر قبول الطلب.', 'Could not accept the request.');
  }
}

async function rejectGuardian(id) {
  try {
    await api.post(
      `/parent-links/${id}/reject-student`
    );

    await loadData();
  } catch {
    message.value = L('تعذر رفض الطلب.', 'Could not decline the request.');
  }
}

onMounted(loadData);
</script>

<template>
  <main class="guardian-page">
    <header>
      <span class="eyebrow">FAMILY CONNECTION</span>
      <h1>{{ L('ولي الأمر', 'Guardian') }}</h1>
      <p>
     {{L ('إدارة ارتباط حسابك بحساب الأم أو الأب أو ولي أمرك.', 'Manage the link between your account and your parent or guardian.') }}
      </p>
    </header>

    <section class="panel">
      <h2>{{ L('إرسال طلب ربط', 'Send a link request') }}</h2>

      <form @submit.prevent="requestGuardian">
        <input
          v-model="email"
          type="email"
          placeholder="L('بريد ولي الأمر الإلكتروني', 'Guardian email')"
          required
        />

        <button type="submit">
          {{ L('إرسال طلب', 'Send request') }}
        </button>
      </form>
    </section>

    <section class="panel">
      <h2>{{ L('طلبات الموافقة', 'Approval requests') }}</h2>

      <article
        v-for="request in requests"
        :key="request.id"
        class="guardian-card"
      >
        <div>
          <strong>{{ request.guardianName }}</strong>
          <p>{{ request.guardianEmail }}</p>
        </div>

        <button @click="approveGuardian(request.id)">
          {{ L('موافقة', 'Approve') }}
        </button>

        <button @click="rejectGuardian(request.id)">
     {{ L('رفض', 'Decline') }}
        </button>
      </article>

      <p v-if="requests.length === 0">
        {{ L('لا توجد طلبات معلقة.', 'No pending requests.') }}
      </p>
    </section>

    <section class="panel">
      <h2>{{ L('ولي الأمر المرتبط بحسابي', 'My linked guardian') }}</h2>

      <article
        v-for="guardian in guardians"
        :key="guardian.id"
        class="guardian-card"
      >
        <div>
          <strong>{{ guardian.name }}</strong>
          <p>{{ guardian.email }}</p>
          <span class="connected">{{ L('مرتبط بحسابك', 'Linked to your account') }} ✓</span>
        </div>
      </article>

      <p v-if="guardians.length === 0">
        {{  L('لم يتم ربط حساب ولي أمر حتى الآن.', 'No guardian account is linked yet.') }}
      </p>
    </section>

    <p v-if="message">{{ message }}</p>
  </main>
</template>

<style scoped>
.guardian-page {
  max-width: 1000px;
  margin: auto;
  padding: 40px 24px;
}

.eyebrow {
  color: #4826c8;
  font-size: 12px;
  font-weight: 700;
}

.panel {
  background: white;
  padding: 24px;
  border: 1px solid #eceaf5;
  border-radius: 16px;
  margin: 22px 0;
}

form {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}

input {
  flex: 1;
  padding: 14px;
  border: 1px solid #ddd9ef;
  border-radius: 10px;
}

button {
  background: #3820bd;
  color: white;
  border: none;
  padding: 12px 18px;
  border-radius: 9px;
  cursor: pointer;
}

.guardian-card {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  background: #f7f6ff;
  padding: 18px;
  border-radius: 12px;
  margin: 12px 0;
}

.connected {
  color: #16846b;
  font-size: 12px;
}
</style>
