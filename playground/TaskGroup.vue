<script setup lang="ts">
import { ref } from "vue";
import { people } from "./samples";
defineProps<{ group: { name: string; items: string[] } }>();
const done = ref([0]);
</script>
<template>
  <section class="group">
    <div class="row">
      <h3>{{ group.name }}</h3>
      <small class="muted">{{ done.length }} / {{ group.items.length }}</small>
    </div>
    <ul>
      <li v-for="(item, i) in group.items" :key="item">
        <label class="line"
          ><input type="checkbox" class="tick" :value="i" v-model="done" /><span
            skeleton-width="80%"
            >{{ item }}</span
          ><img :src="people[i].avatar" class="face" alt=""
        /></label>
      </li>
    </ul>
  </section>
</template>
