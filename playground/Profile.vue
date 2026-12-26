<script setup lang="ts">
import { people } from "./samples";
import { ref } from "vue";
const follow = ref(false);
</script>
<template>
  <article class="sheet profile">
    <div class="banner" skeleton-shape="rect"></div>
    <div class="body">
      <img :src="people[0].avatar" alt="" class="face large" />
      <h2 skeleton-width="168px">{{ people[0].name }}</h2>
      <p class="muted" skeleton-width="200px">Дизайнер интерфейсов · Казань</p>
      <p class="bio" skeleton-lines="2">
        Рисую городские карты, собираю шрифты и хожу в горы с плёночной камерой.
      </p>
      <div class="metrics">
        <div
          v-for="stat in [
            ['48', 'Постов'],
            [follow ? '1 285' : '1 284', 'Читателей'],
            ['92', 'Подписки'],
          ]"
          :key="stat[1]"
        >
          <strong>{{ stat[0] }}</strong>
          <p class="muted">{{ stat[1] }}</p>
        </div>
      </div>
      <button class="primary wide" @click="follow = !follow">
        {{ follow ? "Отписаться" : "Подписаться" }}
      </button>
    </div>
  </article>
</template>
