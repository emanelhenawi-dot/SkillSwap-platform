<script setup>
import { ref, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../../services/api';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);

const students = ref([]);
const requests = ref([]);
const email = ref('');
const loading = ref(false);
const message = ref('');

async function loadData() {
  loading.value = true;

  try {
    const [studentsResponse, requestsResponse] =
      await Promise.all([
        api.get('/parent-links/my-students'),
        api.get('/parent-links/pending')
      ]);

    students.value = studentsResponse.data.students;
    requests.value = requestsResponse.data.requests;
  } catch {
    message.value = L('تعذر تحميل بيانات الأبناء.', 'Could not load your children data.');
  } finally {
    loading.value = false;
  }
}

async function inviteStudent() {
  if (!email.value.trim()) return;

  try {
    await api.post('/parent-links/invite-student', {
      email: email.value
    });

    email.value = '';
    message.value = L('تم إرسال طلب الربط للطالب.', 'Link request sent to the student.');
    await loadData();
  } catch (error) {
    message.value =
      error.response?.data?.code ||
      'تعذر إرسال الطلب.';
  }
}

async function approveRequest(id) {
  try {
    await api.post(
      `/parent-links/${id}/approve-guardian`
    );

    await loadData();
  } catch {
    message.value = L('تعذر تأكيد الربط.', 'Could not confirm the link.');
  }
}

async function rejectRequest(id) {
  try {
    await api.post(
      `/parent-links/${id}/reject`
    );

    await loadData();
  } catch {
    message.value = L('تعذر رفض الطلب.', 'Could not decline the request.');
  }
}

onMounted(loadData);
</script>

<template>
  <main class="parent-page">
    <header class="page-heading">
      <span class="eyebrow">FAMILY & SAFEGUARDING</span>

      <h1>{{ L('حسابات الأبناء', 'My Children') }}</h1>

      <p>
        {{ L('تابع حالة ارتباط حسابات أبنائك وموافقات جلسات التعلم الخاصة بهم.', 'Follow the link status of your children\'s accounts and approve their learning sessions.') }}
      </p>
    </header>

    <section class="panel">
      <h2>{{ L('إضافة حساب ابن', 'Add a child account') }}</h2>

      <form @submit.prevent="inviteStudent">
        <input
          v-model="email"
          type="email"
          :placeholder="L('البريد الإلكتروني للطالب', 'Student email')"
          required
        />

        <button class="primary-btn">
          {{ L('إرسال طلب الربط', 'Send link request') }}
        </button>
      </form>

      <p v-if="message">{{ message }}</p>
    </section>

    <section class="panel">
      <h2>{{ L('طلبات الربط الواردة', 'Incoming link requests') }}</h2>

      <div
        v-for="request in requests"
        :key="request._id"
        class="student-card"
      >
        <div>
          <strong>{{ request.student?.name }}</strong>
          <p>{{ request.student?.email }}</p>
        </div>

        <button @click="approveRequest(request._id)">
          {{ L('موافقة', 'Approve') }}
        </button>

        <button @click="rejectRequest(request._id)">
          {{ L('رفض', 'Decline') }}
        </button>
      </div>

      <p v-if="!requests.length">
        {{ L('لا توجد طلبات جديدة.', 'No new requests.') }}
      </p>
    </section>

    <section class="panel">
      <h2>{{ L('الأبناء المرتبطون بحسابك', 'Children linked to your account') }}</h2>

      <div
        v-for="student in students"
        :key="student.id"
        class="student-card"
      >
        <div class="avatar">
          {{ student.name?.charAt(0) }}
        </div>

        <div class="student-info">
          <strong>{{ student.name }}</strong>
          <p>{{ student.email }}</p>
          <span class="status">{{ L('حساب مرتبط', 'Linked account') }} ✓</span>
        </div>
      </div>

      <p v-if="!students.length && !loading">
        {{ L('لم يتم ربط أي حساب حتى الآن.', 'No account is linked yet.') }}
      </p>
    </section>
  </main>
</template>

<style scoped>
.parent-page {
  max-width: 1100px;
  margin: auto;
  padding: 40px 24px;
  color: #17172b;
}

.page-heading {
  margin-bottom: 30px;
}

.eyebrow {
  color: #4826c8;
  font-size: 12px;
  font-weight: 700;
}

.panel {
  background: white;
  border: 1px solid #eceaf5;
  border-radius: 18px;
  padding: 24px;
  margin-bottom: 20px;
}

.panel h2 {
  font-size: 20px;
  margin-bottom: 20px;
}

form {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}

input {
  flex: 1;
  min-width: 200px;
  padding: 14px;
  border: 1px solid #ddd9ef;
  border-radius: 10px;
}

button {
  border: 0;
  border-radius: 9px;
  padding: 12px 18px;
  cursor: pointer;
}

.primary-btn,
.student-card button:first-of-type {
  background: #3820bd;
  color: white;
}

.student-card {
  display: flex;
  align-items: center;
  gap: 15px;
  padding: 16px;
  margin-bottom: 12px;
  background: #f7f6ff;
  border-radius: 12px;
  flex-wrap: wrap;
}

.avatar {
  width: 48px;
  height: 48px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: #e7e1ff;
  color: #3820bd;
}

.student-info {
  flex: 1;
}

.student-info p {
  color: #777;
  margin: 5px 0;
}

.status {
  color: #16846b;
  font-size: 12px;
}
</style>