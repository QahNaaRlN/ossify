<script setup lang="ts">
import { people } from "./samples";
import { ref } from "vue";
const reverse = ref(false);
</script>
<template>
  <div class="sheet users">
    <div class="row">
      <h2>Команда</h2>
      <button class="sub" @click="reverse = !reverse">
        {{ reverse ? "Я → А" : "А → Я" }}
      </button>
    </div>
    <table>
      <thead>
        <tr>
          <th>Участник</th>
          <th>Роль</th>
          <th>Статус</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(person, i) in [...people].sort(
            (a, b) => a.name.localeCompare(b.name, 'ru') * (reverse ? -1 : 1),
          )"
          :key="person.name"
          skeleton-count="6"
        >
          <td>
            <div class="line">
              <img class="face" :src="person.avatar" alt="" /><strong
                skeleton-width="88%"
                >{{ person.name }}</strong
              >
            </div>
          </td>
          <td>{{ person.role }}</td>
          <td>
            <span class="pill">{{ i % 3 === 2 ? "Отошёл" : "В сети" }}</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
