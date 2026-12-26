<script setup lang="ts">
import { ref } from "vue";
import UserCard from "./UserCard.vue";
import { setups, type User } from "./state";
const user = ref<User>(),
  loading = ref(false),
  error = ref(false),
  canRead = ref(true);
const profile = {
  name: "Мира Левина",
  bio: "Дизайнер интерфейсов. Собираю коллекцию печатных карт и исследую города пешком.",
  avatar: "/control.svg",
  tags: ["Дизайн", "Карты", "Походы"],
};
let finish: (value: User | undefined) => void, fail: () => void;
async function start() {
  if (loading.value) return;
  loading.value = true;
  user.value = undefined;
  error.value = false;
  try {
    user.value = await new Promise<User | undefined>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
  } catch {
    error.value = true;
  } finally {
    loading.value = false;
  }
}
start();
</script>
<template>
  <main>
    <header><strong>◩ Ossify</strong><small>Vue 3 / Vite</small></header>
    <h1>Загрузка профиля</h1>
    <p role="status">
      {{
        loading
          ? "Запрос ожидает ответа"
          : error
            ? "Ошибка запроса"
            : user
              ? "Профиль загружен"
              : "Пустой ответ"
      }}
    </p>
    <section v-if="canRead" :aria-busy="loading">
      <UserCard v-skeleton="loading && !user" v-if="user" :user="user" />
      <p v-else-if="error">Не удалось загрузить профиль</p>
      <p v-else>Профиль отсутствует</p>
    </section>
    <nav>
      <button :disabled="!loading" @click="finish(profile)">Успех</button>
      <button :disabled="!loading" @click="fail()">Ошибка</button>
      <button :disabled="!loading" @click="finish(undefined)">Пусто</button>
      <button :disabled="loading" @click="start">Повторить</button>
    </nav>
    <footer>
      <label><input type="checkbox" v-model="canRead" /> Доступ</label
      ><code>setup() × {{ setups }}</code>
    </footer>
  </main>
</template>
<style scoped>
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  background: #f1f4f8;
  color: #182a47;
  font: 16px/1.5 system-ui;
}
main {
  max-width: 620px;
  margin: 9vh auto;
  padding: 20px;
}
header,
footer,
nav {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
strong {
  font-size: 24px;
  color: #2459bf;
}
h1 {
  margin: 48px 0 0;
  font-size: clamp(24px, 5vw, 36px);
}
p {
  margin: 6px 0;
  color: #52637c;
}
section {
  margin: 24px 0;
  background: white;
  min-height: 240px;
  border: 1px solid #dfe5ef;
  border-radius: 20px;
  padding: 24px;
  box-shadow: 0 12px 30px #15295309;
}
button {
  border: none;
  background: #255acc;
  color: white;
  border-radius: 9px;
  padding: 11px 15px;
  font: inherit;
  cursor: pointer;
}
nav button {
  flex: 1;
}
button:disabled {
  background: #dce2eb;
  color: #66758d;
  cursor: default;
}
footer {
  margin-top: 24px;
  color: #52637c;
}
</style>
