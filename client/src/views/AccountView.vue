<script setup>
import { ref, reactive, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../services/api';
import { useAuthStore } from '../stores/auth';
const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);
const auth = useAuthStore();
const profileMessage = ref('');
const data = ref(null);
const profile = reactive({ name: '', phone: '' });
const pw = reactive({ current: '', next: '', confirm: '' });
const msg = reactive({ profile: '', pw: '', error: '' });
const avatar = ref('');
const avatarFile = ref(null);
const avatarBusy = ref(false);
const learningProfile = reactive({
  goals: '',
  interests: '',
  skillsOffered: '',
  skillsWanted: '',
  currentLevel: 'beginner'
});

async function saveLearningProfile() {

  try {

    const split = value =>
      value.split(',')
        .map(x => x.trim())
        .filter(Boolean);

    await api.patch('/account/learning-profile', {

      goals: split(learningProfile.goals),

      interests: split(learningProfile.interests),

      skillsOffered: split(learningProfile.skillsOffered),

      skillsWanted: split(learningProfile.skillsWanted),

      currentLevel: learningProfile.currentLevel

    });

    profileMessage.value =
      'تم حفظ ملفك التعليمي بنجاح.';

  } catch {

    profileMessage.value =
      'تعذر حفظ البيانات.';

  }

}
async function loadAvatar() {
  try {
    const response = await api.get('/account/avatar', {
      responseType: 'blob'
    });

    if (avatar.value) {
      URL.revokeObjectURL(avatar.value);
    }

    avatar.value = URL.createObjectURL(response.data);
  } catch {
    avatar.value = '';
  }
}

async function uploadAvatar() {
  if (!avatarFile.value) return;

  avatarBusy.value = true;
  msg.error = '';

  const fd = new FormData();
  fd.append('avatar', avatarFile.value);

  try {
    await api.post('/account/avatar', fd);

    await loadAvatar();

    avatarFile.value = null;

    msg.profile = L(
      'تم تحديث الصورة الشخصية.',
      'Profile picture updated.'
    );
  } catch (e) {
    msg.error = errText(e);
  } finally {
    avatarBusy.value = false;
  }
}

async function deleteAvatar() {
  try {
    await api.delete('/account/avatar');

    if (avatar.value) {
      URL.revokeObjectURL(avatar.value);
      avatar.value = '';
    }

    msg.profile = L(
      'تم حذف الصورة الشخصية.',
      'Profile picture removed.'
    );
  } catch (e) {
    msg.error = errText(e);
  }
}
const ERR = {
  INVALID_INPUT: ['راجعي الاسم (حرفين على الأقل) ورقم الهاتف.', 'Check your name (min 2 characters) and phone number.'],
  WRONG_PASSWORD: ['كلمة المرور الحالية غير صحيحة.', 'Current password is incorrect.'],
  PASSWORD_RULES: ['كلمة المرور الجديدة: 8 أحرف على الأقل وفيها حروف وأرقام، ومختلفة عن القديمة.', 'New password: at least 8 characters with letters and numbers, different from the old one.'],
  NO_PASSWORD_SET: ['حسابك مرتبط بجوجل وليس له كلمة مرور.', 'Your account uses Google sign-in and has no password.'],
  TOO_MANY_REQUESTS: ['محاولات كثيرة، حاولي بعد قليل.', 'Too many attempts, try again later.'],
};
const errText = (e) => { const c = errCode(e); return ERR[c] ? L(...ERR[c]) : L('حصلت مشكلة. حاولي تاني.', 'Something went wrong. Please try again.'); };

onMounted(async () => {
  try {
    data.value = (await api.get('/account')).data;
    profile.name = data.value.profile.name;
    profile.phone = data.value.profile.phone || '';
    if (data.value.profile.avatarAvailable) {
        await loadAvatar();
        }

  } catch (e) { msg.error = errText(e); }
});

async function saveProfile() {
  msg.profile = msg.error = '';
  try {
    const r = await api.patch('/account', { name: profile.name, phone: profile.phone });
    auth.user = r.data.user;
    msg.profile = L('تم حفظ بياناتك.', 'Your details were saved.');
  } catch (e) { msg.error = errText(e); }
}

async function changePassword() {
  msg.pw = msg.error = '';
  if (pw.next !== pw.confirm) { msg.error = L('كلمتا المرور غير متطابقتين.', 'Passwords do not match.'); return; }
  try {
    const r = await api.post('/account/change-password', { currentPassword: pw.current, newPassword: pw.next });
    auth.setSession(r.data.token, auth.user);
    pw.current = pw.next = pw.confirm = '';
    msg.pw = L('تم تغيير كلمة المرور.', 'Password changed.');
  } catch (e) { msg.error = errText(e); }
}
</script>

<template>
  <section class="page-wrap">
    <div class="page-heading">
      <span class="eyebrow">{{ L('حسابي', 'MY ACCOUNT') }}</span>
      <h1>{{ L('بياناتي الشخصية', 'My details') }}</h1>
      <p>{{ L('عدّلي اسمك ورقم هاتفك وكلمة المرور.', 'Update your name, phone number and password.') }}</p>
    </div>
    <div v-if="msg.error" class="alert error">{{ msg.error }}</div>

    <div v-if="data" class="grid" style="margin-top: 16px">
      <div class="card-panel">
        <h2>{{ L('البيانات الأساسية', 'Profile') }}</h2>
        <form @submit.prevent="saveProfile">

        <div class="profile-avatar-section">
          <div class="profile-avatar">
              <img
                    v-if="avatar"
                          :src="avatar"
                                alt="Profile picture"
                                    />

                                        <span v-else>
                                              {{ profile.name.charAt(0).toUpperCase() || 'U' }}
                                                  </span>
                                                    </div>

                                                      <div class="avatar-actions">
                                                          <label class="btn ghost">
                                                                {{ L('اختيار صورة', 'Choose picture') }}

                                                                      <input
                                                                              type="file"
                                                                                      accept="image/jpeg,image/png,image/webp"
                                                                                              hidden
                                                                                                      @change="avatarFile = $event.target.files[0] || null"
                                                                                                            />
                                                          </label>
                                                                                                                                                {{ L('حفظ الصورة', 'Save picture') }}
                               <button
  type="button"
  class="btn"
  :disabled="!avatarFile || avatarBusy"
  @click="uploadAvatar"
>                                                                                                                     </button>

                                                                                                                                                        <button
                                                                                                                                                              v-if="avatar"
                                                                                                                                                                    type="button"
                                                                                                                                                                          class="btn ghost"
                                                                                                                                                                                @click="deleteAvatar"
                                                                                                                                                                                    >
                                                                                                                                                                                          {{ L('حذف الصورة', 'Remove picture') }}
                                                                                                                                                                                              </button>
                                                                                                                                                                                                </div>
                                                                                                                                                                                                </div>

          <label>{{ L('الاسم', 'Name') }}</label>
          <input v-model="profile.name" required minlength="2" maxlength="80" />
          <label>{{ L('البريد الإلكتروني', 'Email') }}</label>
          <input :value="data.profile.email" readonly />
          <label>{{ L('رقم الهاتف', 'Phone') }}</label>
          <input v-model="profile.phone" required inputmode="tel" />
          <div class="alert info">{{ L('الرقم القومي مشفّر ولا يظهر ولا يمكن تعديله من هنا.', 'Your National ID is never shown and cannot be edited here.') }}</div>
          <div v-if="msg.profile" class="alert ok">{{ msg.profile }}</div>
          <button class="btn block" style="margin-top: 14px">{{ L('حفظ', 'Save') }}</button>
        </form>
      </div>

      <div>
        <div class="card-panel">
          <h2>{{ L('الأمان', 'Security') }}</h2>
          <div v-if="!data.profile.hasPassword" class="alert info">{{ L('حسابك مرتبط بجوجل، لذلك لا توجد كلمة مرور لتغييرها.', 'Your account uses Google sign-in, so there is no password to change.') }}</div>
          <form v-else @submit.prevent="changePassword">
            <label>{{ L('كلمة المرور الحالية', 'Current password') }}</label>
            <input v-model="pw.current" type="password" required autocomplete="current-password" />
            <label>{{ L('كلمة المرور الجديدة', 'New password') }}</label>
            <input v-model="pw.next" type="password" required autocomplete="new-password" />
            <p class="muted tiny">{{ L('8 أحرف على الأقل، وفيها حروف وأرقام.', 'At least 8 characters, with letters and numbers.') }}</p>
            <label>{{ L('تأكيد كلمة المرور', 'Confirm password') }}</label>
            <input v-model="pw.confirm" type="password" required autocomplete="new-password" />
            <div v-if="msg.pw" class="alert ok">{{ msg.pw }}</div>
            <button class="btn block" style="margin-top: 14px">{{ L('تغيير كلمة المرور', 'Change password') }}</button>
          </form>
        </div>

        <div v-if="data.profile.isMinor" class="card-panel" style="margin-top: 16px">
          <h2>{{ L('ولي الأمر', 'Guardian') }}</h2>
          <div v-for="g in data.guardians" :key="g.email" class="list-item">
            <div><b>{{ g.name }}</b><br /><span class="muted">{{ g.email }}</span></div>
            <span class="badge approved">{{ L('مرتبط', 'Linked') }}</span>
          </div>
          <div v-if="!data.guardians.length" class="list-item">
            <div><span class="muted">{{ data.pendingGuardianEmail }}</span></div>
            <span class="badge pending">{{ L('لم يرتبط بعد', 'Not linked yet') }}</span>
          </div>
        </div>
      </div>
    </div>
  </section>

<section class="card-panel">

  <span class="eyebrow">PERSONALIZED AI LEARNING</span>

  <h2>{{ L('ملفي التعليمي', 'My Learning Profile') }}</h2>

  <label>{{ L('أهدافي التعليمية', 'My learning goals') }}</label>
  <input v-model="learningProfile.goals"
    placeholder="Frontend, Python, AI" />

  <label>{{ L('اهتماماتي', 'My interests') }}</label>
  <input v-model="learningProfile.interests"
    placeholder="Web Development, Mathematics" />

  <label>{{ L('المهارات التي أستطيع تدريسها', 'Skills I can teach') }}</label>
  <input v-model="learningProfile.skillsOffered"
    placeholder="HTML, CSS, JavaScript" />

  <label>{{ L('المهارات التي أريد تعلمها', 'Skills I want to learn') }}</label>
  <input v-model="learningProfile.skillsWanted"
    placeholder="Python, Machine Learning" />

  <label>{{ L('مستواي الحالي', 'My current level') }}</label>

  <select v-model="learningProfile.currentLevel">
    <option value="beginner">{{ L('مبتدئ', 'Beginner') }}</option>
    <option value="intermediate">{{ L('متوسط', 'Intermediate') }}</option>
    <option value="advanced">{{ L('متقدم', 'Advanced') }}</option>
  </select>

  <button class="btn block"
    @click="saveLearningProfile">
    {{ L('حفظ ملفي التعليمي', 'Save my learning profile') }}
  </button>

  <p>{{ profileMessage }}</p>

</section>

</template>
<style scoped >.profile-avatar-section {
  display: flex;
  align-items: center;
  gap: 20px;
  flex-wrap: wrap;
  margin-bottom: 24px;
}

.profile-avatar {
  width: 104px;
  height: 104px;
  border-radius: 50%;
  overflow: hidden;
  display: grid;
  place-items: center;
  background: #eeeaff;
  color: #3820bd;
  font-size: 36px;
  font-weight: 700;
}

.profile-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.avatar-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}</style>