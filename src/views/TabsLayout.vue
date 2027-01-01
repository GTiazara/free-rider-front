<script setup lang="ts">
import { onMounted } from 'vue';
import {
  IonPage,
  IonRouterOutlet,
  IonTabBar,
  IonTabButton,
  IonTabs,
} from '@ionic/vue';
import { Compass, Map, Route, UserRound, Users } from 'lucide-vue-next';
import MiniMusicPlayer from '@/components/music/MiniMusicPlayer.vue';
import MusicPlayerSheet from '@/components/music/MusicPlayerSheet.vue';
import { useMusicPlayer } from '@/composables/useMusicPlayer';
import { fr } from '@/i18n/fr';

const player = useMusicPlayer();
const { currentTrack } = player;

onMounted(() => {
  void player.init();
});
</script>

<template>
  <IonPage>
    <IonTabs>
      <IonRouterOutlet />

      <MiniMusicPlayer
        v-if="currentTrack"
        slot="bottom"
        @open="player.openFullPlayer()"
      />

      <MusicPlayerSheet />

      <IonTabBar slot="bottom" class="fr-tab-bar">
        <IonTabButton tab="carte" href="/tabs/carte">
          <Map :size="20" aria-hidden="true" />
          <span>{{ fr.tabs.map }}</span>
        </IonTabButton>

        <IonTabButton tab="explorer" href="/tabs/explorer">
          <Compass :size="20" aria-hidden="true" />
          <span>{{ fr.tabs.explore }}</span>
        </IonTabButton>

        <IonTabButton tab="communaute" href="/tabs/communaute">
          <Users :size="20" aria-hidden="true" />
          <span>{{ fr.tabs.community }}</span>
        </IonTabButton>

        <IonTabButton tab="trajets" href="/tabs/trajets">
          <Route :size="20" aria-hidden="true" />
          <span>{{ fr.tabs.trips }}</span>
        </IonTabButton>

        <IonTabButton tab="profil" href="/tabs/profil">
          <UserRound :size="20" aria-hidden="true" />
          <span>{{ fr.tabs.profile }}</span>
        </IonTabButton>
      </IonTabBar>
    </IonTabs>
  </IonPage>
</template>

<style scoped>
.fr-tab-bar {
  height: calc(var(--tab-bar-h) + env(safe-area-inset-bottom));
  padding-bottom: env(safe-area-inset-bottom);
  padding-inline: 6px;
  border-top: 1px solid var(--border);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}

ion-tab-button {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11px;
  font-weight: 600;
  --padding-top: 6px;
  --padding-bottom: 6px;
  --color: var(--muted);
  --color-selected: var(--primary-strong);
  border-radius: 12px;
  margin: 4px 2px;
  transition: background 0.15s ease, color 0.15s ease;
}

ion-tab-button.tab-selected {
  background: var(--primary-soft);
}

@media (min-width: 768px) {
  .fr-tab-bar {
    --border: 1px solid var(--border);
    justify-content: center;
  }

  ion-tab-button {
    max-width: 140px;
  }
}
</style>
