<script setup lang="ts">
import { ref } from "vue";
import List from "./List.vue";
import Panel from "./Panel.vue";
import Badge from "./Badge.vue";
import type { Data } from "./types";
const busy = ref(true);
const data = ref<Data>();
function finish() {
  data.value = { caption: "Summer", items: ["one", "two"] };
  busy.value = false;
}
</script>
<template>
  <main>
    <button id="finish" @click="finish">Finish</button>
    <Panel v-skeleton="busy" class="first">
      <template #heading><h2 class="wide">Account</h2></template>
      <Badge />
      <p style="overflow-wrap: anywhere">private-token-placeholder</p>
      <template #footer><input value="private" /></template>
    </Panel>
    <Panel v-skeleton="busy" class="second">
      <template #heading><h3 class="short">Other</h3></template>
      <p>{{ data!.caption }}</p>
    </Panel>
    <List v-skeleton="busy" v-if="data" :data="data" />
  </main>
</template>
<style scoped>
.wide {
  width: 128px;
}
.short {
  width: 72px;
}
</style>
