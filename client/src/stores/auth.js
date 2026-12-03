import { defineStore } from 'pinia';

import api from '../services/api';


export const homeFor = (role) => {

  if (role === 'admin') return '/admin';

  if (role === 'parent') return '/parent';

  return '/app';

};


export const useAuthStore = defineStore('auth', {

  state: () => ({

    token: localStorage.getItem('token'),

    user: null,

    pendingGoogle: null

  }),


  actions: {

    setSession(token, user) {

      this.token = token;

      this.user = user;

      localStorage.setItem(
        'token',
        token
      );

    },


    async fetchMe() {

      try {

        const { data } = await api.get(
          '/auth/me'
        );

        this.user = data.user;

      } catch {

        this.logout();

      }

    },


    async refreshUser() {

      const { data } = await api.get(
        '/auth/me'
      );

      this.user = data.user;

      return data.user;

    },


    logout() {

      this.token = null;

      this.user = null;

      this.pendingGoogle = null;

      localStorage.removeItem('token');

    }

  }

});