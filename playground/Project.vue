<script setup lang="ts">
import TaskGroup from "./TaskGroup.vue";
const groups = [
  {
    name: "Дизайн",
    items: ["Карта экранов", "Сетка каталога", "Состояния кнопок"],
  },
  {
    name: "Разработка",
    items: ["Собрать карточку", "Подключить данные", "Проверить адаптивность"],
  },
];
</script>
<template>
  <article class="sheet body project">
    <h2>Запуск магазина</h2>
    <TaskGroup
      v-for="group in groups"
      :key="group.name"
      :group="group"
      skeleton-count="2"
    />
  </article>
</template>
