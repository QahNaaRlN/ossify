<script setup lang="ts">
defineProps<{ src: string }>();
</script>
<template>
  <img class="box avatar" :src="src" alt="" skeleton-shape="circle" />
</template>
<style scoped>
.box.avatar {
  display: block;
  width: 72px;
  height: 72px;
  border-radius: 50%;
}
</style>
