<script setup lang="ts">
import { ref } from "vue";
const week = ref(true);
const values = [38, 55, 45, 73, 62, 95, 84];
</script>
<template>
  <article class="sheet body stats">
    <div class="row">
      <h2>Обзор продаж</h2>
      <button class="sub" @click="week = !week">
        {{ week ? "7 дней" : "28 дней" }}
      </button>
    </div>
    <div class="metrics">
      <div
        v-for="item in [
          ['Заказы', 324],
          ['Клиенты', 186],
          ['Возвраты', 8],
        ]"
        :key="item[0]"
      >
        <p class="muted">{{ item[0] }}</p>
        <strong>{{ Number(item[1]) * (week ? 1 : 4) }}</strong>
      </div>
    </div>
    <p class="muted">Выручка за период</p>
    <h2>{{ week ? "829 400 ₽" : "3 614 800 ₽" }}</h2>
    <div class="chart">
      <div v-for="(value, i) in values" :key="i" skeleton-count="7">
        <div class="plot">
          <svg
            class="bar"
            width="100%"
            height="100%"
            viewBox="0 0 30 100"
            preserveAspectRatio="none"
          >
            <rect
              x="0"
              :y="100 - (week ? value : values[6 - i])"
              width="30"
              :height="week ? value : values[6 - i]"
              rx="4"
              fill="currentColor"
            />
          </svg>
        </div>
        <p class="muted">
          {{ week ? ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"][i] : 1 + i * 4 }}
        </p>
      </div>
    </div>
  </article>
</template>
