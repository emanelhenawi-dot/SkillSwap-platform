<script setup>
import { useRouter } from 'vue-router';
import AppLogo from './AppLogo.vue';
import LanguageSwitcher from './LanguageSwitcher.vue';
import { useAuthStore } from '../stores/auth';
import { useI18n } from 'vue-i18n';
const { locale } = useI18n();
const auth = useAuthStore();
const router = useRouter();
const logout = () => {
  auth.logout();
  router.push('/login');
};
</script>

<template>
  <header class="header">
    <div class="container">
      <RouterLink to="/" style="text-decoration: none"><AppLogo /></RouterLink>
      
<nav
  v-if="auth.user?.role === 'user'"
  class="header-nav"
>
  <RouterLink to="/videos">
    {{ locale === 'ar' ? 'استكشاف المهارات' : 'Explore Skills' }}
  </RouterLink>  <RouterLink to="/live">
    {{ locale === 'ar' ? 'لايف' : 'Live' }}
  </RouterLink>
<RouterLink to="/ai-studio">
  {{ locale === 'ar' ? 'مركز AI' : 'AI Studio' }}
</RouterLink>

  <RouterLink to="/skill-requests">
    {{ $t('requests.nav') }}
  </RouterLink>

  <RouterLink to="/app">
    {{ locale === 'ar' ? 'لوحة حسابي' : 'Dashboard' }}
  </RouterLink>
 <RouterLink to="/creator-dashboard">
    {{ locale === 'ar' ? 'لوحة المبدع' : 'Creator Dashboard' }}
  </RouterLink>
  <RouterLink to="/wallet">
    {{ $t('wallet.nav') }}
  </RouterLink>

  <RouterLink to="/account">
    {{ locale === 'ar' ? 'ملفي الشخصي' : 'My Profile' }}
  </RouterLink>
</nav>


      <div class="actions">
        <span class="badge">🛡 {{ $t('common.ssl') }}</span>
        <LanguageSwitcher />
        <RouterLink v-if="auth.user && auth.user.role !== 'admin'" to="/account" class="btn ghost sm">{{ locale === 'ar' ? 'حسابي' : 'My account' }}</RouterLink>
        <button v-if="auth.user" class="btn ghost sm" @click="logout">{{ $t('common.logout') }}</button>
      </div>
    </div>
  </header>
</template>