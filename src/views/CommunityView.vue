<script setup lang="ts">
import { Users } from 'lucide-vue-next';
import ComingSoonView from '@/components/common/ComingSoonView.vue';
import { fr } from '@/i18n/fr';
</script>

<template>
  <ComingSoonView
    :icon="Users"
    :title="fr.comingSoon.community.title"
    :description="fr.comingSoon.community.description"
    :version="fr.comingSoon.community.version"
  />
</template>
