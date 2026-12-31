import { createRouter, createWebHashHistory, createWebHistory } from '@ionic/vue-router';
import type { RouteRecordRaw } from 'vue-router';
import TabsLayout from '@/views/TabsLayout.vue';
import MapView from '@/views/MapView.vue';
import { resolveRouterMode } from './routerMode';

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    redirect: '/tabs/carte',
  },
  {
    path: '/tabs/',
    component: TabsLayout,
    children: [
      {
        path: '',
        redirect: '/tabs/carte',
      },
      {
        path: 'carte',
        name: 'carte',
        component: MapView,
      },
      {
        path: 'explorer',
        name: 'explorer',
        component: () => import('@/views/ExploreView.vue'),
      },
      {
        path: 'communaute',
        name: 'communaute',
        component: () => import('@/views/CommunityView.vue'),
      },
      {
        path: 'trajets',
        name: 'trajets',
        component: () => import('@/views/TripsView.vue'),
      },
      {
        path: 'profil',
        name: 'profil',
        component: () => import('@/views/ProfileView.vue'),
      },
    ],
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/tabs/carte',
  },
];

const routerMode = resolveRouterMode(import.meta.env.VITE_ROUTER_MODE);
const history = routerMode === 'hash'
  ? createWebHashHistory(import.meta.env.BASE_URL)
  : createWebHistory(import.meta.env.BASE_URL);

const router = createRouter({
  history,
  routes,
});

export default router;
