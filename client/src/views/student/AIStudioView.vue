
<script setup>
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '../../services/api';

const { locale } = useI18n();

const L = (ar, en) =>
  locale.value === 'ar' ? ar : en;

const tools = [
  {
    id: 'video_summary',
    ar: 'تلخيص الفيديو',
    en: 'Video Summary'
  },
  {
    id: 'flashcards',
    ar: 'بطاقات المذاكرة',
    en: 'Flashcards'
  },
  {
    id: 'learning_path',
    ar: 'خطة التعلم الشخصية',
    en: 'Learning Path'
  },
  {
    id: 'knowledge_gap',
    ar: 'تحليل نقاط الضعف',
    en: 'Knowledge Gap'
  },
  {
    id: 'adaptive_quiz',
    ar: 'اختبار تدريبي ذكي',
    en: 'Adaptive Assessment'
  },
  {
    id: 'instructor_copilot',
    ar: 'مساعد المدرس',
    en: 'Instructor Copilot'
  },
  {
    id: 'content_review',
    ar: 'تحليل جودة المحتوى',
    en: 'Content Review'
  },
  {
    id: 'skill_match',
    ar: 'مطابقة المهارات',
    en: 'Skill Matching'
  },
  {
    id: 'recommendations',
    ar: 'ترشيحات التعلم',
    en: 'Recommendations'
  },
  {
    id: 'moderation',
    ar: 'مراجعة سلامة المحتوى',
    en: 'Content Safety'
  }
];

const selectedTool = ref('video_summary');

const title = ref('');
const content = ref('');
const goal = ref('');
const level = ref('beginner');
const weakTopics = ref('');

const loading = ref(false);
const error = ref('');
const result = ref(null);

const tool = computed(() =>
  tools.find(x => x.id === selectedTool.value)
);

async function runAI() {

  error.value = '';
  result.value = null;

  loading.value = true;

  const payload = {
    title: title.value,
    transcript: content.value,
    goal: goal.value,
    current_level: level.value,
    weak_topics: weakTopics.value
      .split(',')
      .map(x => x.trim())
      .filter(Boolean)
  };

  try {

    const { data } = await api.post(
      '/ai/tools',
      {
        feature: selectedTool.value,
        language: locale.value === 'ar' ? 'ar' : 'en',
        payload
      },
      {
        timeout: 150000
      }
    );

    result.value = data.result;

  } catch (e) {

    error.value =
      e.response?.data?.code ||
      L(
        'تعذر تنفيذ طلب الذكاء الاصطناعي.',
        'AI request failed.'
      );

  } finally {

    loading.value = false;

  }

}
</script>

<template>
  <section class="page-wrap ai-page">

    <header class="page-heading">

      <span class="eyebrow">
        SKILLSWAP INTELLIGENCE
      </span>

      <h1>
        {{ L('مركز الذكاء الاصطناعي', 'AI Learning Studio') }}
      </h1>

      <p>
        {{
          L(
            'أدوات ذكية تساعدك على التعلم وتحليل المحتوى وتطوير مهاراتك.',
            'AI tools to help you learn, analyze content and develop your skills.'
          )
        }}
      </p>

    </header>

    <div class="ai-layout">

      <aside class="card-panel tools-panel">

        <h2>{{ L('أدوات AI', 'AI Tools') }}</h2>

        <button
          v-for="item in tools"
          :key="item.id"
          class="tool-option"
          :class="{ active: selectedTool === item.id }"
          @click="selectedTool = item.id; result = null"
        >
          {{ locale === 'ar' ? item.ar : item.en }}
        </button>

      </aside>

      <section class="card-panel workspace">

        <span class="eyebrow">AI WORKSPACE</span>

        <h2>
          {{ locale === 'ar' ? tool.ar : tool.en }}
        </h2>

        <label>
          {{ L('عنوان الموضوع أو الدرس', 'Topic or lesson title') }}
        </label>

        <input
          v-model="title"
          maxlength="200"
          :placeholder="L('اكتبي عنوان الدرس', 'Enter lesson title')"
        />

        <label>
          {{ L('المحتوى أو النص التعليمي', 'Educational content or transcript') }}
        </label>

        <textarea
          v-model="content"
          rows="8"
          maxlength="10000"
          :placeholder="L('أدخلي النص المطلوب تحليله...', 'Enter the content to analyze...')"
        />

        <label>
          {{ L('هدفك التعليمي', 'Your learning goal') }}
        </label>

        <input
          v-model="goal"
          maxlength="300"
          :placeholder="L('مثلاً تعلم Vue.js', 'e.g. Learn Vue.js')"
        />

        <label>
          {{ L('مستواك الحالي', 'Current level') }}
        </label>

        <select v-model="level">
          <option value="beginner">
            {{ L('مبتدئ', 'Beginner') }}
          </option>
          <option value="intermediate">
            {{ L('متوسط', 'Intermediate') }}
          </option>
          <option value="advanced">
            {{ L('متقدم', 'Advanced') }}
          </option>
        </select>

        <label>
          {{ L('الموضوعات التي تحتاج مراجعتها', 'Topics to review') }}
        </label>

        <input
          v-model="weakTopics"
          :placeholder="L('افصلي بين الموضوعات بفاصلة', 'Separate topics with commas')"
        />

        <button
          class="btn block"
          :disabled="loading"
          @click="runAI"
        >
          {{
            loading
              ? L('جاري التحليل...', 'Analyzing...')
              : L('تشغيل الذكاء الاصطناعي', 'Run AI')
          }}
        </button>

        <div v-if="error" class="alert error">
          {{ error }}
        </div>

        <section v-if="result" class="result-panel">

          <h3>
            {{ L('نتيجة التحليل', 'AI Result') }}
          </h3>

          <pre>{{ JSON.stringify(result, null, 2) }}</pre>

        </section>

      </section>

    </div>

  </section>
</template>

<style scoped>
.ai-page {
  padding-bottom: 50px;
}

.ai-layout {
  display: grid;
  grid-template-columns: 250px minmax(0, 1fr);
  gap: 22px;
}

.tools-panel,
.workspace {
  background: white;
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 22px;
}

.tools-panel {
  display: flex;
  flex-direction: column;
  gap: 9px;
  align-self: start;
}

.tool-option {
  padding: 12px;
  text-align: start;
  background: #f5f3ff;
  color: #25213d;
  border: 0;
  border-radius: 10px;
  cursor: pointer;
}

.tool-option.active {
  background: var(--primary);
  color: white;
}

.workspace {
  display: flex;
  flex-direction: column;
  gap: 13px;
  min-width: 0;
}

.workspace input,
.workspace textarea,
.workspace select {
  width: 100%;
  padding: 13px;
  border: 1px solid var(--border);
  border-radius: 10px;
  font: inherit;
}

.result-panel {
  background: #f5f3ff;
  border-radius: 14px;
  padding: 18px;
  overflow: auto;
}

.result-panel pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 13px;
  line-height: 1.8;
}

@media(max-width: 750px) {
  .ai-layout {
    grid-template-columns: 1fr;
  }

  .tools-panel {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
