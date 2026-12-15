<script setup>
import { ref, computed, markRaw, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api, { errCode } from '../services/api';
import StreamVideo from '../components/StreamVideo.vue';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);
const id = useRoute().params.id;
const router = useRouter();

const session = ref(null);
const role = ref('');
const me = ref(null);
const error = ref('');
const joined = ref(false);
const ended = ref(false);
const busy = ref(false);
const localStream = ref(null);
const tiles = ref([]);
const recState = ref('idle');
const uploadedParts = ref(0);

const isObserver = computed(() => role.value === 'admin' || role.value === 'guardian');
const isParticipant = computed(() => role.value === 'student' || role.value === 'creator');

const ERR = {
  NOT_APPROVED: ['الجلسة لسه ما اتوافقش عليها بالكامل.', 'The session is not fully approved yet.'],
  OUTSIDE_WINDOW: ['الغرفة مش مفتوحة دلوقتي (بتفتح قبل الميعاد بـ 10 دقايق).', 'The room is not open right now (it opens 10 minutes before the start).'],
  FORBIDDEN: ['مش مسموحلك تدخل الجلسة دي.', 'You are not allowed in this session.'],
  MEDIA: ['لازم تسمح بالكاميرا والميكروفون عشان تدخل. الجلسة بتتسجل.', 'Allow camera and microphone to join. The session is recorded.'],
  UNSUPPORTED: ['المتصفح مش بيدعم تسجيل الجلسة. استخدم Chrome أو Edge أو Firefox حديث.', 'This browser cannot record the session. Use a recent Chrome, Edge or Firefox.']
};
const errText = (c) => (ERR[c] ? L(...ERR[c]) : c);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---------------------------------------------------------------- WebRTC
let iceServers = [];
let running = false;
let lastSeq = 0;
const pcs = new Map();
const missing = new Map();

const send = (to, kind, payload) =>
  api.post(`/live/${id}/room/signal`, { to, kind, payload }).catch(() => {});

function removeTile(peerId) {
  tiles.value = tiles.value.filter((t) => t.id !== peerId);
}

function teardown(peerId) {
  const e = pcs.get(peerId);
  if (e) { try { e.pc.close(); } catch { /* closed */ } }
  pcs.delete(peerId);
  removeTile(peerId);
}

function createPc(peerId, peerRole, peerName) {
  teardown(peerId);
  const pc = new RTCPeerConnection({ iceServers });
  const entry = { pc, role: peerRole, name: peerName, pendingIce: [], remoteSet: false };
  pcs.set(peerId, entry);

  pc.onicecandidate = (ev) => { if (ev.candidate) send(peerId, 'ice', ev.candidate.toJSON()); };
  pc.ontrack = (ev) => {
    if (peerRole === 'admin' || peerRole === 'guardian') return;
    const stream = ev.streams[0] || new MediaStream([ev.track]);
    const t = tiles.value.find((x) => x.id === peerId);
    if (t) t.stream = markRaw(stream);
    else tiles.value.push({ id: peerId, role: peerRole, name: peerName, stream: markRaw(stream) });
  };
  let dropTimer = null;
  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    clearTimeout(dropTimer);
    if (s === 'failed' || s === 'closed') { if (pcs.get(peerId)?.pc === pc) teardown(peerId); }
    else if (s === 'disconnected') {
      dropTimer = setTimeout(() => { if (pcs.get(peerId)?.pc === pc && pc.connectionState !== 'connected') teardown(peerId); }, 6000);
    }
  };

  if (isParticipant.value && localStream.value) {
    localStream.value.getTracks().forEach((t) => pc.addTrack(t, localStream.value));
  }
  return entry;
}

async function flushIce(entry) {
  entry.remoteSet = true;
  for (const c of entry.pendingIce.splice(0)) { try { await entry.pc.addIceCandidate(c); } catch { /* stale */ } }
}

async function startOffer(peer) {
  const entry = createPc(peer.id, peer.role, peer.name);
  if (isObserver.value) {
    entry.pc.addTransceiver('video', { direction: 'recvonly' });
    entry.pc.addTransceiver('audio', { direction: 'recvonly' });
  }
  const offer = await entry.pc.createOffer();
  await entry.pc.setLocalDescription(offer);
  await send(peer.id, 'offer', entry.pc.localDescription.toJSON());
}

let lastPeers = [];

async function handleMessage(m) {
  try {
    if (m.kind === 'offer') {
      const peer = lastPeers.find((p) => p.id === m.from) || { id: m.from, role: m.fromRole, name: '' };
      const entry = createPc(peer.id, peer.role, peer.name);
      await entry.pc.setRemoteDescription(m.payload);
      await flushIce(entry);
      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      await send(peer.id, 'answer', entry.pc.localDescription.toJSON());
    } else if (m.kind === 'answer') {
      const entry = pcs.get(m.from);
      if (entry && entry.pc.signalingState === 'have-local-offer') {
        await entry.pc.setRemoteDescription(m.payload);
        await flushIce(entry);
      }
    } else if (m.kind === 'ice') {
      const entry = pcs.get(m.from);
      if (!entry) return;
      if (entry.remoteSet) { try { await entry.pc.addIceCandidate(m.payload); } catch { /* stale */ } }
      else entry.pendingIce.push(m.payload);
    }
  } catch (e) {
    console.warn('signal error', m.kind, e);
  }
}

// المراقب دايماً بيبدأ مع المشاركين، والمشاركين بيبدأ منهم صاحب الـ id الأصغر
function shouldInitiate(peer) {
  const peerObs = peer.role === 'admin' || peer.role === 'guardian';
  if (isObserver.value) return !peerObs;
  if (peerObs) return false;
  return String(me.value.id) < String(peer.id);
}

async function pollOnce() {
  const { data } = await api.get(`/live/${id}/room/poll`, { params: { after: lastSeq }, timeout: 10000 });
  if (data.closed) { await finish(); return; }
  lastPeers = data.peers;

  for (const m of data.messages) { lastSeq = Math.max(lastSeq, m.seq); await handleMessage(m); }

  const present = new Set(data.peers.map((p) => p.id));
  for (const p of data.peers) {
    missing.delete(p.id);
    if (!pcs.has(p.id) && shouldInitiate(p)) await startOffer(p);
  }
  for (const k of [...pcs.keys()]) {
    if (present.has(k)) continue;
    const n = (missing.get(k) || 0) + 1;
    missing.set(k, n);
    if (n >= 3) { teardown(k); missing.delete(k); }
  }
}

async function loop() {
  while (running) {
    try { await pollOnce(); }
    catch (e) {
      const c = e?.response?.status;
      if (c === 403 || c === 404) { running = false; error.value = errText(errCode(e)); break; }
    }
    await sleep(1000);
  }
}

// ---------------------------------------------------------------- التسجيل
let recorder = null;
let recId = '';
let seq = 0;
let queue = [];
let uploading = false;
let recExt = 'webm';

async function pump() {
  if (uploading) return;
  uploading = true;
  while (queue.length) {
    try {
      const { data } = await api.put(`/live/${id}/recording`, queue[0], {
        params: { rec: recId, seq, ext: recExt },
        headers: { 'Content-Type': 'application/octet-stream' },
        timeout: 60000
      });
      queue.shift();
      seq = data.next ?? seq + 1;
      uploadedParts.value = seq;
    } catch (e) {
      const r = e?.response;
      if (r?.status === 409 && r.data?.code === 'OUT_OF_ORDER') { seq = r.data.expected; continue; }
      if (r?.status === 409 || r?.status === 403 || r?.status === 404) { queue = []; break; }
      await sleep(2000);
    }
  }
  uploading = false;
}

function startRecording() {
  if (typeof MediaRecorder === 'undefined') { recState.value = 'unsupported'; return false; }
  const mime = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) { recState.value = 'unsupported'; return false; }
  recExt = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
  recId = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  recorder = new MediaRecorder(localStream.value, { mimeType: mime, videoBitsPerSecond: 600_000, audioBitsPerSecond: 64_000 });
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) { queue.push(e.data); pump(); } };
  recorder.onerror = () => { recState.value = 'error'; };
  recorder.start(5000);
  recState.value = 'recording';
  return true;
}

async function stopRecordingAndFlush() {
  if (recorder && recorder.state !== 'inactive') {
    await new Promise((ok) => { recorder.addEventListener('stop', ok, { once: true }); recorder.stop(); });
  }
  recorder = null;
  const t0 = Date.now();
  while ((queue.length || uploading) && Date.now() - t0 < 20000) { pump(); await sleep(300); }
}

// ---------------------------------------------------------------- دورة الحياة
async function loadSession() {
  try {
    const { data } = await api.get(`/live/${id}`);
    session.value = data.session;
    role.value = data.role;
  } catch (e) { error.value = errText(errCode(e)); }
}

async function join() {
  error.value = '';
  busy.value = true;
  try {
    if (isParticipant.value) {
      try {
        localStream.value = markRaw(await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } },
          audio: { echoCancellation: true, noiseSuppression: true }
        }));
      } catch { error.value = errText('MEDIA'); return; }
      if (!startRecording()) { error.value = errText('UNSUPPORTED'); stopLocal(); return; }
    }
    const { data } = await api.post(`/live/${id}/room/join`);
    me.value = data.me;
    iceServers = data.iceServers;
    joined.value = true;
    running = true;
    loop();
  } catch (e) {
    error.value = errText(errCode(e));
    await stopRecordingAndFlush();
    stopLocal();
  } finally { busy.value = false; }
}

function stopLocal() {
  localStream.value?.getTracks().forEach((t) => t.stop());
  localStream.value = null;
}

async function cleanup() {
  running = false;
  for (const k of [...pcs.keys()]) teardown(k);
  await stopRecordingAndFlush();
  stopLocal();
  api.post(`/live/${id}/room/leave`).catch(() => {});
}

async function finish() {
  if (ended.value) return;
  ended.value = true;
  await cleanup();
}

async function endSession() {
  if (!confirm(L('إنهاء الجلسة للجميع؟', 'End the session for everyone?'))) return;
  busy.value = true;
  if (isParticipant.value) await stopRecordingAndFlush();
  try { await api.post(`/live/${id}/end`); } catch { /* already ended */ }
  await finish();
  busy.value = false;
}

async function leave() {
  await cleanup();
  router.push(role.value === 'admin' ? '/admin' : role.value === 'guardian' ? '/parent' : '/live');
}

onMounted(loadSession);
onBeforeUnmount(() => { if (!ended.value) cleanup(); });

const roleLabel = (r) => ({ student: L('الطالب', 'Student'), creator: L('المبدع', 'Creator'), admin: L('الأدمن', 'Admin'), guardian: L('ولي الأمر', 'Guardian') }[r] || r);
const when = (d) => new Date(d).toLocaleString(locale.value === 'ar' ? 'ar-EG' : 'en-GB');
</script>

<template>
  <section class="page-wrap">
    <div class="alert error" v-if="error">{{ error }}</div>

    <div v-if="session" class="card-panel">
      <span class="eyebrow">{{ L('جلسة لايف', 'LIVE SESSION') }}</span>
      <h1 style="margin: 6px 0">{{ session.topic }}</h1>
      <p class="muted">
        {{ session.student.name }} ⇄ {{ session.creator.name }} · {{ when(session.scheduledAt) }} · {{ session.durationMin }} {{ L('د', 'min') }}
        · {{ L('دورك', 'Your role') }}: <b>{{ roleLabel(role) }}</b>
      </p>
      <div class="alert error" style="margin-top: 8px">
        🔴 {{ L('هذه الجلسة مسجلة وتحت إشراف إدارة المنصة' + (session.student.isMinor || session.creator.isMinor ? ' وولي الأمر' : '') + '، ويتم تحليلها بالذكاء الاصطناعي.', 'This session is recorded and supervised by the platform admins' + (session.student.isMinor || session.creator.isMinor ? ' and a guardian' : '') + ', and analysed by AI.') }}
      </div>

      <div v-if="ended" class="alert ok">{{ L('انتهت الجلسة.', 'The session has ended.') }} <RouterLink :to="isObserver ? (role === 'admin' ? '/admin' : '/parent') : '/live'">{{ L('رجوع', 'Back') }}</RouterLink></div>

      <template v-else-if="!joined">
        <p v-if="isObserver" class="muted">{{ L('هتدخل كمراقب صامت: بتشوف وتسمع من غير ما يظهر بثك.', 'You will join as a silent observer: you see and hear, nothing of yours is sent.') }}</p>
        <button class="btn block" :disabled="busy || !session.canJoin" @click="join">
          {{ isObserver ? L('بدء المراقبة', 'Start monitoring') : L('دخول الجلسة (كاميرا + ميكروفون)', 'Join (camera + microphone)') }}
        </button>
        <p v-if="!session.canJoin" class="muted tiny">{{ L('الغرفة مش مفتوحة دلوقتي أو الجلسة مش موافق عليها.', 'The room is not open now or the session is not approved.') }}</p>
      </template>
    </div>

    <div v-if="joined && !ended" class="card-panel" style="margin-top: 16px">
      <div class="row" style="align-items: center; justify-content: space-between">
        <span v-if="isParticipant" class="badge" :class="recState === 'recording' ? 'rejected' : 'pending'">
          ● {{ recState === 'recording' ? L('جاري التسجيل', 'Recording') : recState }} · {{ uploadedParts }}
        </span>
        <span v-else class="badge">{{ L('مراقبة صامتة', 'Silent monitoring') }}</span>
        <div class="row" style="flex: 0; white-space: nowrap">
          <button v-if="role !== 'guardian'" class="btn danger sm" :disabled="busy" @click="endSession">{{ L('إنهاء الجلسة', 'End session') }}</button>
          <button class="btn ghost sm" @click="leave">{{ L('خروج', 'Leave') }}</button>
        </div>
      </div>

      <div class="room-grid">
        <div v-if="isParticipant && localStream" class="tile">
          <StreamVideo :stream="localStream" muted />
          <span class="tag">{{ L('أنت', 'You') }}</span>
        </div>
        <div v-for="t in tiles" :key="t.id" class="tile">
          <StreamVideo :stream="t.stream" />
          <span class="tag">{{ roleLabel(t.role) }} {{ t.name }}</span>
        </div>
        <p v-if="!tiles.length" class="muted">{{ L('بانتظار انضمام الطرف الآخر...', 'Waiting for the other participant...') }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.room-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); margin-top: 14px; }
.tile { position: relative; background: #0f1330; border-radius: 14px; overflow: hidden; aspect-ratio: 16 / 9; }
.tile :deep(video) { width: 100%; height: 100%; object-fit: cover; }
.tag { position: absolute; bottom: 8px; inset-inline-start: 8px; background: rgba(0, 0, 0, .6); color: #fff; padding: 2px 10px; border-radius: 999px; font-size: 12px; }
</style>