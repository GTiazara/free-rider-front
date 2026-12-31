<script setup lang="ts">
import { UserRound } from 'lucide-vue-next';
import ComingSoonView from '@/components/common/ComingSoonView.vue';
import { fr } from '@/i18n/fr';
</script>

<template>
  <ComingSoonView
    :icon="UserRound"
    :title="fr.comingSoon.profile.title"
    :description="fr.comingSoon.profile.description"
    :version="fr.comingSoon.profile.version"
  />
</template>
