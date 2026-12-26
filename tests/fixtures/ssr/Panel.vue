<script setup>
globalThis.__panels = (globalThis.__panels || 0) + 1;
</script>
<template>
  <article>
    <header><slot name="heading" /></header>
    <section><slot /></section>
    <footer>
      <slot name="footer"><p class="fallback">Fallback</p></slot>
    </footer>
  </article>
</template>
<style scoped>
.wide {
  width: 15px;
}
:slotted(.wide) {
  height: 44px;
}
</style>
