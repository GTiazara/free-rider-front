<script setup lang="ts">
import { Route } from 'lucide-vue-next';
import ComingSoonView from '@/components/common/ComingSoonView.vue';
import { fr } from '@/i18n/fr';
</script>

<template>
  <ComingSoonView
    :icon="Route"
    :title="fr.comingSoon.trips.title"
    :description="fr.comingSoon.trips.description"
    :version="fr.comingSoon.trips.version"
  />
</template>
