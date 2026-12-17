<script setup>
import { ref, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);

const metrics = ref(null);
const samples = ref([]);
const results = ref({});
const busy = ref('');
const error = ref('');

const pct = (v) => (Number(v) * 100).toFixed(1) + '%';

async function load() {
  error.value = '';
  try {
    metrics.value = (await api.get('/admin/fraud-lab/metrics')).data;
    samples.value = (await api.get('/admin/fraud-lab/samples')).data.samples;
  } catch (e) { error.value = errCode(e); }
}

async function run(s) {
  busy.value = s.id; error.value = '';
  try {
    const { data } = await api.post('/admin/fraud-lab/predict', { transaction: s.features });
    results.value = { ...results.value, [s.id]: data };
  } catch (e) { error.value = errCode(e); }
  finally { busy.value = ''; }
}

onMounted(load);
</script>

<template>
  <div class="card">
    <div class="alert info" style="margin-top: 0">
      {{ L('مختبر تجريبي لدعم القرار فقط. لا يجمّد حسابات ولا يؤثر على المدفوعات، والقرار النهائي للأدمن.',
           'Decision-support lab only. It never freezes accounts or affects payments; the final decision stays with the admin.') }}
    </div>

    <div v-if="error === 'FRAUD_MODEL_NOT_TRAINED'" class="alert info">
      {{ L('الموديل لم يُدرَّب بعد. شغّلي أمر التدريب في Ai_service.', 'The model is not trained yet. Run the training command in Ai_service.') }}
    </div>
    <div v-else-if="error" class="alert error">{{ error }}</div>

    <template v-if="metrics">
      <h3 style="margin-top: 20px">{{ L('مقاييس الموديل', 'Model metrics') }}</h3>
      <div class="stats">
        <div class="stat"><b>{{ pct(metrics.precision) }}</b>{{ L('الدقة (Precision)', 'Precision') }}</div>
        <div class="stat"><b>{{ pct(metrics.recall) }}</b>{{ L('الاستدعاء (Recall)', 'Recall') }}</div>
        <div class="stat"><b>{{ pct(metrics.f1) }}</b>{{ L('مقياس F1', 'F1-score') }}</div>
        <div class="stat"><b>{{ pct(metrics.roc_auc) }}</b>{{ L('منحنى ROC-AUC', 'ROC-AUC') }}</div>
        <div class="stat"><b>{{ pct(metrics.accuracy) }}</b>{{ L('الصحة الكلية (Accuracy)', 'Accuracy') }}</div>
      </div>
      <table class="table" style="margin-top: 14px">
        <tr><th></th><th>{{ L('توقع: سليم', 'Predicted legit') }}</th><th>{{ L('توقع: احتيال', 'Predicted fraud') }}</th></tr>
        <tr><th>{{ L('فعلياً سليم', 'Actually legit') }}</th><td>{{ metrics.confusion_matrix.tn }}</td><td>{{ metrics.confusion_matrix.fp }}</td></tr>
        <tr><th>{{ L('فعلياً احتيال', 'Actually fraud') }}</th><td>{{ metrics.confusion_matrix.fn }}</td><td>{{ metrics.confusion_matrix.tp }}</td></tr>
      </table>
      <p class="muted tiny">
        {{ L('نموذج KNN', 'KNN model') }} (k={{ metrics.n_neighbors }}, {{ metrics.weights }}) ·
        {{ L('تدريب', 'train') }} {{ metrics.train_rows }} · {{ L('اختبار', 'test') }} {{ metrics.test_rows }}
      </p>
    </template>

    <template v-if="samples.length">
      <h3 style="margin-top: 20px">{{ L('جرّبي معاملات حقيقية من بيانات الاختبار', 'Try real transactions from the test set') }}</h3>
      <div v-for="s in samples" :key="s.id" class="list-item">
        <div>
          <b>{{ s.id }}</b> · {{ L('المبلغ', 'Amount') }} {{ s.features.Amount.toFixed(2) }}<br />
          <span class="muted">{{ L('التصنيف الحقيقي:', 'Actual label:') }} {{ s.actual_class === 1 ? 'fraud' : 'legitimate' }}</span>
          <template v-if="results[s.id]">
            <br />
            <span class="badge" :class="results[s.id].prediction === 1 ? 'rejected' : 'approved'">{{ results[s.id].status }}</span>
            <span class="muted"> {{ L('احتمال الاحتيال', 'fraud probability') }} {{ pct(results[s.id].fraud_probability) }}</span>
          </template>
        </div>
        <button class="btn sm" :disabled="busy === s.id" @click="run(s)">{{ L('تشغيل الموديل', 'Run model') }}</button>
      </div>
    </template>
  </div>
</template>