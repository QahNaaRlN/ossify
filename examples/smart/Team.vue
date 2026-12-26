<script setup lang="ts">
import { ref } from "vue";
import { mounts } from "./query";
defineProps<{ members: string[] }>();
mounts.value++;
const note = ref("");
</script>
<template>
  <article>
    <h2>Команда проекта</h2>
    <ul>
      <li v-for="name in members" :key="name">
        <span class="avatar" skeleton-shape="circle">{{ name[0] }}</span
        ><strong>{{ name }}</strong>
      </li>
    </ul>
    <p v-if="members.length === 0" skeleton-ignore>В команде пока никого нет</p>
    <label class="note"
      ><span>Заметка</span
      ><input
        class="input"
        v-model="note"
        placeholder="Напишите что-нибудь перед обновлением"
    /></label>
  </article>
</template>
