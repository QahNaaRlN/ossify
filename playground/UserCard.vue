<script setup lang="ts">
import { ref } from "vue";
import Portrait from "./Avatar.vue";
import { setups, type User } from "./state";
defineProps<{ user: User }>();
setups.value++;
const likes = ref(0);
</script>
<template>
  <article class="box">
    <Portrait class="portrait" :src="user.avatar" />
    <div>
      <h2>{{ user.name }}</h2>
      <p skeleton-lines="3">{{ user.bio }}</p>
      <ul>
        <li v-for="tag in user.tags" :key="tag">{{ tag }}</li>
      </ul>
      <button class="like" @click="likes++">Нравится · {{ likes }}</button>
    </div>
  </article>
</template>
<style scoped>
.box {
  display: grid;
  grid-template-columns: 72px 1fr;
  gap: 20px;
}
.portrait {
  margin-top: 4px;
}
h2 {
  margin: 0;
  font-size: 22px;
}
p {
  min-height: 72px;
}
ul {
  display: flex;
  gap: 8px;
  list-style: none;
  padding: 0;
  flex-wrap: wrap;
}
li {
  font-size: 13px;
  width: 68px;
  text-align: center;
  border-radius: 6px;
  padding: 3px;
  background: #edf3ff;
  color: #2459bf;
}
.like {
  width: 148px;
  height: 46px;
}
@media (max-width: 500px) {
  .box {
    grid-template-columns: 1fr;
  }
}
</style>
