import {
  createRouter,
  createWebHistory
} from 'vue-router';

import {
  useAuthStore,
  homeFor
} from '../stores/auth';


const routes = [

  {
    path: '/',
    redirect: '/register'
  },
  {
  path: '/ai-studio',
  component: () => import(
    '../views/student/AIStudioView.vue'
  ),
  meta: {
    roles: ['user']
  }
},

  {
    path: '/register',
    component: () => import('../views/RegisterView.vue'),
    meta: { guest: true }
  },

  {
    path: '/login',
    component: () => import('../views/LoginView.vue'),
    meta: { guest: true }
  },

  {
    path: '/verify-email',
    component: () => import('../views/VerifyEmailView.vue'),
    meta: { requiresAuth: true, allowUnverified: true }
  },

  {

  path: '/account',
  component: () => import('../views/AccountView.vue'),
  meta: {
    requiresAuth: true,
    roles: ['user', 'parent']
  }
},
  {
    path: '/forgot-password',
    component: () => import('../views/ForgotPasswordView.vue'),
    meta: { guest: true }
  },
  {
      path: '/parent/students',
        component: () => import(
            '../views/parent/ParentStudentsView.vue'
              ),
                meta: {
                    requiresAuth: true,
                        roles: ['parent']
                          }
                          },

                          {
                            path: '/student/guardian',
                              component: () => import(
                                  '../views/student/GuardianView.vue'
                                    ),
                                      meta: {
                                          requiresAuth: true,
                                              roles: ['user']
                                                }
                                                },


  {
    path: '/reset-password',
    component: () => import('../views/ResetPasswordView.vue'),
    meta: { guest: true }
  },

  {
    path: '/app',
    component: () => import('../views/student/StudentHome.vue'),
    meta: { roles: ['user'] }
  },

  {
    path: '/wallet',
    component: () => import('../views/student/WalletView.vue'),
    meta: { roles: ['user'] }
  },

  {
    path: '/wallet/orders/:id',
    component: () => import('../views/student/PaymentOrderView.vue'),
    meta: { roles: ['user'] }
  },

  {
    path: '/videos',
    component: () => import('../views/student/VideosView.vue'),
    meta: { roles: ['user'] }
  },

  {
    path: '/videos/new',
    component: () => import('../views/student/UploadVideoView.vue'),
    meta: { roles: ['user'] }
  },

  {
    path: '/videos/:id',
    component: () => import('../views/student/WatchView.vue'),
    meta: { roles: ['user'] }
  },
  {
    path: '/creator-dashboard',
    component: () => import('../views/student/CreatorDashboardView.vue'),
    meta: { roles: ['user'] }
  },
  {
    path: '/creators/:id',
    component: () => import('../views/student/CreatorProfileView.vue'),
    meta: { roles: ['user'] }
  },

  {
    path: '/live',
    component: () => import('../views/student/LiveSessionsView.vue'),
    meta: { roles: ['user'] }
  },

  {
    path: '/live/:id',
    component: () => import('../views/LiveRoomView.vue'),
    meta: { requiresAuth: true, roles: ['user', 'parent', 'admin'] }
  },
  {
    path: '/skill-requests',
    component: () => import('../views/student/SkillRequestsView.vue'),
    meta: { roles: ['user'] }
  },

  {
    path: '/parent',
    component: () => import('../views/parent/ParentDashboard.vue'),
    meta: { roles: ['parent'] }
  },

  {
    path: '/admin',
    component: () => import('../views/admin/AdminDashboard.vue'),
    meta: { roles: ['admin'] }
  },

  {
    path: '/:pathMatch(.*)*',
    redirect: '/'
  }

];


const router = createRouter({

  history: createWebHistory(),

  routes

});


router.beforeEach(async (to) => {

  const auth = useAuthStore();


  if (auth.token && !auth.user) {

    await auth.fetchMe();

  }


  if (to.meta.guest && auth.user) {

    if (auth.user.emailVerified === false) {
      return '/verify-email';
    }

    return homeFor(auth.user.role);

  }


  if (to.meta.requiresAuth && !auth.user) {

    return '/login';

  }


  if (
    auth.user &&
    auth.user.emailVerified === false &&
    !to.meta.allowUnverified
  ) {

    return '/verify-email';

  }


  if (to.meta.roles) {

    if (!auth.user) {
      return '/login';
    }

    if (!to.meta.roles.includes(auth.user.role)) {
      return homeFor(auth.user.role);
    }

  }

});


export default router;