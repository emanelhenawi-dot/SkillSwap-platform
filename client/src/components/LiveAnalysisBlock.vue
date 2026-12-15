<script setup>
import { useI18n } from 'vue-i18n';

defineProps({
  analysis: { type: Object, default: null },
  recordings: { type: Array, default: () => [] },
  showTranscript: { type: Boolean, default: true }
});

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);
const pct = (x) => `${Math.round(Number(x || 0) * 100)}%`;
const level = (l) => ({
  safe: [L('آمنة', 'Safe'), 'approved'],
  review: [L('تحتاج مراجعة', 'Needs review'), 'pending'],
  risk: [L('خطر', 'Risk'), 'rejected']
}[l] || [l, '']);
const roleName = (r) => (r === 'student' ? L('الطالب', 'Student') : L('المبدع', 'Creator'));
const FLAG = {
  personal_info_request: ['طلب بيانات شخصية', 'Personal info request'],
  off_platform_contact: ['تواصل خارج المنصة', 'Off-platform contact'],
  payment_off_platform: ['دفع خارج المنصة', 'Payment outside the platform'],
  inappropriate_content: ['محتوى غير لائق', 'Inappropriate content'],
  bullying_or_abuse: ['تنمّر أو إساءة', 'Bullying or abuse'],
  grooming_signal: ['إشارة استدراج', 'Grooming signal'],
  violence_or_hate: ['عنف أو كراهية', 'Violence or hate'],
  other: ['أخرى', 'Other']
};
const flagName = (t) => L(...(FLAG[t] || FLAG.other));
</script>

<template>
  <div>
    <div v-if="recordings.length" style="margin-bottom: 12px">
      <h4 style="margin: 8px 0">{{ L('التسجيلات', 'Recordings') }}</h4>
      <div v-for="(r, i) in recordings" :key="i" style="margin-bottom: 10px">
        <span class="badge">{{ roleName(r.role) }}</span>
        <span class="muted tiny"> {{ (r.size / 1048576).toFixed(1) }} MB</span>
        <video :src="r.url" controls preload="metadata" style="width: 100%; max-height: 320px; background: #0f1330; border-radius: 10px; margin-top: 6px"></video>
      </div>
    </div>

    <div v-if="!analysis" class="alert info">{{ L('لسه ما فيش تحليل.', 'No analysis yet.') }}</div>
    <div v-else-if="analysis.status === 'queued' || analysis.status === 'running'" class="alert info">
      {{ L('الذكاء الاصطناعي بيحلل الجلسة... حدّث الصفحة بعد دقايق.', 'The AI is analysing the session... refresh in a few minutes.') }}
    </div>
    <div v-else-if="analysis.status === 'failed'" class="alert error">{{ L('فشل التحليل:', 'Analysis failed:') }} {{ analysis.error }}</div>
    <div v-else-if="analysis.status === 'skipped'" class="alert info">{{ L('ما فيش تسجيل صالح للتحليل.', 'No usable recording to analyse.') }}</div>

    <template v-else>
      <div class="soft-note">
        <span class="badge" :class="level(analysis.safetyLevel)[1]">{{ L('السلامة', 'Safety') }}: {{ level(analysis.safetyLevel)[0] }}</span>
        <span v-if="analysis.teachingQuality != null" class="badge" style="margin-inline-start: 6px">{{ L('جودة الشرح', 'Teaching') }} {{ analysis.teachingQuality }}/100</span>
        <span v-if="analysis.engagement != null" class="badge" style="margin-inline-start: 6px">{{ L('التفاعل', 'Engagement') }} {{ analysis.engagement }}/100</span>
        <p v-if="analysis.summary">{{ analysis.summary }}</p>
        <p v-if="analysis.topics?.length" class="muted tiny">{{ analysis.topics.join(' · ') }}</p>
        <p v-if="analysis.talkShare" class="muted tiny">
          {{ L('نسبة الكلام', 'Talk share') }}: {{ L('المبدع', 'creator') }} {{ pct(analysis.talkShare.creator) }} · {{ L('الطالب', 'student') }} {{ pct(analysis.talkShare.student) }}
        </p>
      </div>

      <div v-for="(f, i) in analysis.safetyFlags || []" :key="i" class="alert" :class="f.severity === 'high' ? 'error' : 'info'" style="margin-top: 8px">
        <b>{{ flagName(f.type) }}</b> ({{ f.severity }}) — {{ roleName(f.role) }}
        <div v-if="f.quote" class="muted tiny">“{{ f.quote }}”</div>
      </div>
      <p v-for="(n, i) in analysis.notes || []" :key="'n' + i" class="muted tiny">• {{ n }}</p>

      <details v-if="showTranscript && analysis.transcript?.length" style="margin-top: 8px">
        <summary>{{ L('النص المفرّغ', 'Transcript') }}</summary>
        <div v-for="(t, i) in analysis.transcript" :key="i" style="margin-top: 8px">
          <b>{{ roleName(t.role) }}</b> <span class="muted tiny">({{ t.words }} {{ L('كلمة', 'words') }})</span>
          <p style="white-space: pre-wrap; margin: 4px 0">{{ t.text }}</p>
        </div>
      </details>
      <p class="muted tiny">{{ L('التحليل صوتي فقط وهو للمساعدة؛ القرار النهائي للأدمن وولي الأمر.', 'The analysis is audio-only decision support; the final call is the admin\'s / guardian\'s.') }}</p>
    </template>
  </div>
</template>