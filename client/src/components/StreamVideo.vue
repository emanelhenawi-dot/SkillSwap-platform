<script setup>
import { ref, watchEffect } from 'vue';

const props = defineProps({
  stream: { type: Object, default: null },
  muted: { type: Boolean, default: false }
});
const el = ref(null);

watchEffect(() => {
  const v = el.value;
  if (!v) return;
  v.muted = props.muted;
  if (v.srcObject !== props.stream) v.srcObject = props.stream || null;
});
</script>

<template>
  <video ref="el" autoplay playsinline></video>
</template>