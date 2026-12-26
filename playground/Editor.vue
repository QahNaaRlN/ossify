<script setup lang="ts">
import { ref } from "vue";
const saved = ref(false),
  name = ref("Мира Левина"),
  email = ref("mira@example.org"),
  role = ref("Дизайнер"),
  bio = ref("Создаю интерфейсы для путешественников.");
</script>
<template>
  <form
    class="sheet body editor"
    @input="saved = false"
    @submit.prevent="saved = true"
  >
    <h2>Изменить профиль</h2>
    <label class="fieldGroup"
      ><span>Имя и фамилия</span><input class="field" v-model="name" required
    /></label>
    <label class="fieldGroup"
      ><span>Электронная почта</span
      ><input class="field" type="email" v-model="email" required
    /></label>
    <label class="fieldGroup"
      ><span>Специализация</span
      ><select class="field" v-model="role">
        <option>Дизайнер</option>
        <option>Редактор</option>
        <option>Аналитик</option>
      </select></label
    >
    <label class="fieldGroup"
      ><span>О себе</span><textarea class="field area" v-model="bio"></textarea>
    </label>
    <button class="primary wide">
      {{ saved ? "Сохранено в демо" : "Сохранить изменения" }}
    </button>
  </form>
</template>
