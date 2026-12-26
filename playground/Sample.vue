<script setup lang="ts">
import Product from "./Product.vue";
import Catalog from "./Catalog.vue";
import Users from "./Users.vue";
import Profile from "./Profile.vue";
import Feed from "./Feed.vue";
import Stats from "./Stats.vue";
import Editor from "./Editor.vue";
import Project from "./Project.vue";
defineProps<{ example: number; loading: boolean }>();
</script>
<template>
  <template v-if="example === 0"><Product v-skeleton="loading" /></template>
  <template v-if="example === 1"><Catalog v-skeleton="loading" /></template>
  <template v-if="example === 2"><Users v-skeleton="loading" /></template>
  <template v-if="example === 3"><Profile v-skeleton="loading" /></template>
  <template v-if="example === 4"><Feed v-skeleton="loading" /></template>
  <template v-if="example === 5"><Stats v-skeleton="loading" /></template>
  <template v-if="example === 6"><Editor v-skeleton="loading" /></template>
  <template v-if="example === 7"><Project v-skeleton="loading" /></template>
</template>
