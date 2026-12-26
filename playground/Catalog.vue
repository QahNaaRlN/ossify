<script setup lang="ts">
import Product from "./Product.vue";
import { products } from "./samples";
</script>
<template>
  <div class="catalog">
    <Product
      v-for="item in products"
      :key="item.id"
      :item="item"
      skeleton-count="6"
    />
  </div>
</template>
