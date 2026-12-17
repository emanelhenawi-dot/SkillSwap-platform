<script setup>
import { ref, onMounted, watch, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import CreatorQuestionsEditor from '../../components/CreatorQuestionsEditor.vue';
import api from '../../services/api';

const { locale } = useI18n();
const L = (ar, en) => (locale.value === 'ar' ? ar : en);
const tab = ref('browse');
const videos = ref([]);
const mine = ref([]);
const creators = ref([]);
const editing = ref(null);
const msg = ref('');
const searchQuery = ref('');
const searchResults = ref([]);
const searching = ref(false);
const searchMessage = ref('');

async function smartSearch() {
  if (!searchQuery.value.trim()) return;
  searching.value = true;
  searchMessage.value = '';
  try {
    const { data } = await api.post('/ai/search', {
      query: searchQuery.value,
      language: locale.value
    });
    searchResults.value = data.videos;
    searchMessage.value = data.interpretation.topic;
  } catch (error) {
    searchResults.value = [];
    searchMessage.value = L(
      'تعذر تنفيذ البحث.',
      'Search is currently unavailable.'
    );
  } finally {
    searching.value = false;
  }
}

const fmt = (s) => `${Math.floor(s / 60)} ${L('د', 'min')}`;
const statusLabel = computed(() => ({
  pending: L('قيد المراجعة', 'Pending review'),
  accepted: L('منشور', 'Published'),
  rejected: L('مرفوض', 'Rejected'),
  under_review: L('تحت المراجعة', 'Under review'),
}));

async function load() {
  if (tab.value === 'browse') {
    const { data } = await api.get('/videos');
    videos.value = data.videos;
  } else if (tab.value === 'creators') {
    creators.value = (await api.get('/creators')).data.creators;
  } else {
  }
}

async function regenerate(v) {
  msg.value = L('جاري توليد الأسئلة...', 'Generating questions...');
  try {
    const { data } = await api.post(`/videos/${v.id}/checkpoints/generate`, null, { timeout: 10 * 60 * 1000 });
    msg.value = L(`تم توليد ${data.questions} سؤال.`, `${data.questions} questions generated.`);
  } catch {
    msg.value = L('فشل التوليد. جرّب تاني.', 'Generation failed. Try again.');
  }
  load();
}

watch(tab, load);
onMounted(load);
</script>

<template>
  <section class="page-wrap">
    <div class="page-heading">
      <span class="eyebrow">{{ L('التعلّم', 'MY LEARNING') }}</span>
      <h1>{{ L('الفيديوهات', 'Videos') }}</h1>
    </div>

    <div class="tabs">
      <button :class="{ active: tab === 'browse' }" @click="tab = 'browse'">{{ L('تصفّح', 'Browse') }}</button>
      <button :class="{ active: tab === 'mine' }" @click="tab = 'mine'">{{ L('فيديوهاتي', 'My videos') }}</button>
      <button :class="{ active: tab === 'creators' }" @click="tab = 'creators'">{{ L('الأعضاء والمبدعون', 'Members & creators') }}</button>
      <RouterLink to="/videos/new" class="btn sm">+ {{ L('رفع فيديو', 'Upload a video') }}</RouterLink>
    </div>

    <div v-if="tab === 'browse'" class="card-panel smart-search">
      <span class="eyebrow">AI POWERED SEARCH</span>
      <h2>{{ L('ابحث عن الشرح الذي تحتاجه', 'Find exactly what you need') }}</h2>
      <p class="muted">{{ L('اكتب الموضوع واللغة والمستوى الذي يناسبك.', 'Describe your topic, preferred language and learning level.') }}</p>

      <form class="row" @submit.prevent="smartSearch">
        <input
          v-model="searchQuery"
          :placeholder="L('مثال: عايزة شرح TCP بالعربي للمبتدئين', 'Example: Explain TCP in Arabic for beginners')"
        />
        <button class="btn" :disabled="searching">
          {{ searching ? L('جاري البحث...', 'Searching...') : L('بحث ذكي', 'Smart Search') }}
        </button>
      </form>

      <p v-if="searchMessage" class="alert info">
        {{ searchMessage }}
      </p>

      <div v-for="v in searchResults" :key="v.id" class="list-item">
        <div>
          <b>{{ v.title }}</b>
          <p class="muted">{{ v.creatorName }}</p>
        </div>
        <RouterLink :to="`/videos/${v.id}`" class="btn ghost sm">
          {{ L('مشاهدة', 'Watch') }}
        </RouterLink>
      </div>
    </div>

    <div v-if="tab === 'browse'" class="grid">
      <p v-if="!videos.length" class="muted">{{ L('مفيش فيديوهات منشورة لسه.', 'No published videos yet.') }}</p>
      <RouterLink v-for="v in videos" :key="v.id" :to="`/videos/${v.id}`" class="card-panel" style="text-decoration: none; color: inherit">
        <img v-if="v.thumbUrl" :src="v.thumbUrl" alt="" loading="lazy" style="width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: 10px; margin-bottom: 10px" />
        <h2>{{ v.title }}</h2>
        <p class="muted">{{ v.creatorName }} · {{ fmt(v.durationSec) }}<template v-if="v.ratingCount"> · ★ {{ v.ratingAvg }} ({{ v.ratingCount }})</template></p>
        <p>{{ v.description }}</p>
        <span class="badge">{{ v.cost }} {{ L('نقطة', 'credits') }}</span>
      </RouterLink>
    </div>

    <div v-else-if="tab === 'creators'" class="grid">
      <p v-if="!creators.length" class="muted">{{ L('لا يوجد أعضاء بعد.', 'No members yet.') }}</p>
      <RouterLink v-for="c in creators" :key="c.id" :to="`/creators/${c.id}`" class="card-panel" style="text-decoration: none; color: inherit">
        <h2>{{ c.name }}</h2>
        <span class="badge">{{ c.videos }} {{ L('فيديو', 'videos') }}</span>
      </RouterLink>
    </div>

    <div v-else class="card-panel">
      <div v-if="msg" class="alert info">{{ msg }}</div>
      <p v-if="!mine.length" class="muted">{{ L('لسه ما رفعتش فيديوهات.', 'You have not uploaded any videos yet.') }}</p>
      <CreatorQuestionsEditor v-if="editing" :key="editing" :video-id="editing" />
      <div v-for="v in mine" :key="v.id" class="list-item">
        <div>
          <b>{{ v.title }}</b>
          <span class="badge" :class="v.status === 'accepted' ? 'accepted' : v.status === 'rejected' ? 'rejected' : 'pending'">{{ statusLabel[v.status] }}</span><br />
          <span class="muted">{{ L('الأسئلة', 'Questions') }}: {{ v.questions }} · {{ v.aiNotes }}<template v-if="v.reviewNote"> · {{ v.reviewNote }}</template></span>
        </div>
        <div class="row" style="flex: 0">
          <RouterLink v-if="v.status === 'accepted'" :to="`/videos/${v.id}`" class="btn ghost sm">{{ L('فتح', 'Open') }}</RouterLink>
          <template v-else>
            <button class="btn ghost sm" @click="editing = editing === v.id ? null : v.id">{{ L('أسئلتي', 'My questions') }}</button>
            <button class="btn ghost sm" @click="regenerate(v)">{{ L('إعادة توليد الأسئلة', 'Regenerate questions') }}</button>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.smart-search {
  margin-bottom: 22px;
}

.smart-search form {
  margin-top: 18px;
}

.smart-search form button {
  flex: 0 0 auto;
}

@media (max-width: 600px) {
  .smart-search form {
    flex-direction: column;
  }

  .smart-search form button {
    width: 100%;
  }
}
</style>