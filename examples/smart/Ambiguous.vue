<script setup lang="ts">
// CLI-only fixture. Neither source may control the other one's consumer.
import { useQuery } from "@tanstack/vue-query";
import { options } from "./query";
import Team from "./Team.vue";
const { data: first } = useQuery(options);
const { data: second } = useQuery({ ...options, queryKey: ["second"] });
</script>
<template>
  <Team v-if="first" :members="first" />
  <Team v-if="second" :members="second" />
</template>
