
<script setup>
import { ref, onMounted } from 'vue';
import api from '../../services/api';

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
    message.value = 'تعذر تحميل بيانات الأبناء.';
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
    message.value = 'تم إرسال طلب الربط للطالب.';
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
    message.value = 'تعذر تأكيد الربط.';
  }
}

async function rejectRequest(id) {
  try {
    await api.post(
      `/parent-links/${id}/reject`
    );

    await loadData();
  } catch {
    message.value = 'تعذر رفض الطلب.';
  }
}

onMounted(loadData);
</script>

<template>
  <main class="parent-page">
    <header class="page-heading">
      <span class="eyebrow">FAMILY & SAFEGUARDING</span>

      <h1>حسابات الأبناء</h1>

      <p>
        تابعي حالة ارتباط حسابات أبنائك وموافقات
        جلسات التعلم الخاصة بهم.
      </p>
    </header>

    <section class="panel">
      <h2>إضافة حساب ابن</h2>

      <form @submit.prevent="inviteStudent">
        <input
          v-model="email"
          type="email"
          placeholder="البريد الإلكتروني للطالب"
          required
        />

        <button class="primary-btn">
          إرسال طلب الربط
        </button>
      </form>

      <p v-if="message">{{ message }}</p>
    </section>

    <section class="panel">
      <h2>طلبات الربط الواردة</h2>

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
          موافقة
        </button>

        <button @click="rejectRequest(request._id)">
          رفض
        </button>
      </div>

      <p v-if="!requests.length">
        لا توجد طلبات جديدة.
      </p>
    </section>

    <section class="panel">
      <h2>الأبناء المرتبطون بحسابك</h2>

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
          <span class="status">حساب مرتبط ✓</span>
        </div>
      </div>

      <p v-if="!students.length && !loading">
        لم يتم ربط أي حساب حتى الآن.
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
