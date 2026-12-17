<script setup>
import { ref, onMounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../../services/api';

const { locale, t, te } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);

const status = ref('pending');
const orders = ref([]);
const err = ref('');

const STATUS = {
  pending: ['قيد الانتظار', 'Pending'],
  paid: ['مدفوع', 'Paid'],
  failed: ['فشل', 'Failed'],
  expired: ['منتهي', 'Expired'],
  cancelled: ['ملغي', 'Cancelled']
};

async function load() {
  err.value = '';
  try { orders.value = (await api.get('/admin/payments', { params: { status: status.value } })).data.orders; }
  catch (e) {
    const c = errCode(e);
    err.value = te('errors.' + c) ? t('errors.' + c) : L('حصلت مشكلة. حاول تاني.', 'Something went wrong. Please try again.');
  }
}
watch(status, load);
onMounted(load);
</script>

<template>
  <div class="card">
    <div class="tabs">
      <button v-for="(label, s) in STATUS" :key="s" :class="{ active: status === s }" @click="status = s">{{ L(...label) }}</button>
    </div>
    <div v-if="err" class="alert error">{{ err }}</div>
    <p v-if="!orders.length" class="muted">{{ L('لا توجد طلبات شراء في هذه الحالة.', 'No orders in this status.') }}</p>
    <div v-for="o in orders" :key="o._id" class="list-item">
      <div>
        <b>{{ o.user?.name }}</b> <span class="muted">{{ o.user?.email }}</span><br />
        {{ o.credits }} {{ L('نقطة', 'points') }} · <b>{{ o.amountEGP }} {{ L('ج.م', 'EGP') }}</b> · {{ o.provider }}<br />
        <span class="muted">{{ L('طلب', 'Order') }} {{ o.reference }} · {{ L('مرجع مزوّد الدفع', 'Provider ref') }} {{ o.fawryReference || o.providerOrderId || '—' }}</span>
      </div>
      <span class="badge" :class="o.status === 'paid' ? 'approved' : 'rejected'">{{ STATUS[o.status] ? L(...STATUS[o.status]) : o.status }}</span>
    </div>
  </div>
</template>