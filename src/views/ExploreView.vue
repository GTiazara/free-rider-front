<script setup lang="ts">
import { Compass } from 'lucide-vue-next';
import ComingSoonView from '@/components/common/ComingSoonView.vue';
import { fr } from '@/i18n/fr';
</script>

<template>
  <ComingSoonView
    :icon="Compass"
    :title="fr.comingSoon.explore.title"
    :description="fr.comingSoon.explore.description"
    :version="fr.comingSoon.explore.version"
  />
</template>
