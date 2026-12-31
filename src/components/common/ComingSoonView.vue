<script setup lang="ts">
import type { Component } from 'vue';
import { IonContent, IonPage } from '@ionic/vue';
import { ArrowLeft } from 'lucide-vue-next';
import { useRouter } from 'vue-router';
import { fr } from '@/i18n/fr';

defineProps<{
  icon: Component;
  title: string;
  description: string;
  version: string;
}>();

const router = useRouter();
</script>

<template>
  <IonPage>
    <IonContent :fullscreen="false">
      <div class="coming-wrap">
        <section class="surface coming-card">
          <div class="coming-icon" aria-hidden="true">
            <component :is="icon" :size="28" />
          </div>
          <span class="badge">{{ fr.comingSoon.badge }} · {{ version }}</span>
          <h1>{{ title }}</h1>
          <p>{{ description }}</p>
          <button
            type="button"
            class="btn btn-primary"
            @click="router.push('/tabs/carte')"
          >
            <ArrowLeft :size="16" />
            <span>{{ fr.comingSoon.backToMap }}</span>
          </button>
        </section>
      </div>
    </IonContent>
  </IonPage>
</template>

<style scoped>
.coming-wrap {
  min-height: 100%;
  display: grid;
  place-items: center;
  padding: 24px 16px;
  background: radial-gradient(ellipse at top, #eef7f4, var(--canvas));
}

.coming-card {
  width: min(440px, 100%);
  padding: 28px 22px;
  text-align: center;
  display: grid;
  justify-items: center;
  gap: 14px;
}

.coming-icon {
  width: 60px;
  height: 60px;
  border-radius: 18px;
  display: grid;
  place-items: center;
  background: var(--primary-soft);
  color: var(--primary-strong);
}

.coming-card h1 {
  margin: 0;
  font-size: 22px;
  letter-spacing: -0.4px;
  font-weight: 750;
  color: var(--ink);
}

.coming-card p {
  margin: 0;
  font-size: 14px;
  color: var(--muted);
  max-width: 360px;
}
</style>
