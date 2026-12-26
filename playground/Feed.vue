<script setup lang="ts">
import { stories } from "./samples";
import { ref } from "vue";
const saved = ref<number[]>([]);
</script>
<template>
  <div class="feed">
    <article v-for="(post, i) in stories" :key="post.title" class="sheet body">
      <div class="line">
        <img :src="post.author.avatar" alt="" class="face" /><strong
          skeleton-width="116px"
          >{{ post.author.name }}</strong
        ><small class="muted">{{ i + 1 }} ч назад</small>
      </div>
      <img class="scene" :src="post.image" alt="Горный пейзаж" />
      <div class="row">
        <h3 skeleton-width="90%">{{ post.title }}</h3>
        <button
          class="sub"
          @click="
            saved.includes(i)
              ? saved.splice(saved.indexOf(i), 1)
              : saved.push(i)
          "
        >
          {{ saved.includes(i) ? "Сохранено" : "Сохранить" }}
        </button>
      </div>
    </article>
  </div>
</template>
