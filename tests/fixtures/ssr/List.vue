<script setup lang="ts">
import type { Data } from "./types";
const props = defineProps<{ data: Data }>();
</script>
<template>
  <aside>
    <span>{{ props.data.caption }}</span>
    <ul>
      <li v-for="item in data.items" :key="item">{{ item }}</li>
    </ul>
  </aside>
</template>
