<script setup lang="ts">
import { ref } from "vue";
import Icon from "./Icon.vue";
import { products } from "./samples";
const props = withDefaults(
  defineProps<{ item?: (typeof products)[number] }>(),
  { item: () => products[0] },
);
const liked = ref(false),
  cart = ref(false);
</script>
<template>
  <article class="product sheet">
    <div class="photo">
      <img :src="props.item.image" :alt="props.item.name" class="cover" />
      <button
        class="favorite"
        :aria-pressed="liked"
        aria-label="В избранное"
        @click="liked = !liked"
        skeleton-shape="circle"
      >
        <Icon name="heart" />
      </button>
    </div>
    <div class="details">
      <div class="row">
        <small class="brand" skeleton-width="84px">AURA AUDIO</small
        ><span class="rating" skeleton-width="42px">★ 4,9</span>
      </div>
      <h2 skeleton-width="75%">Наушники {{ props.item.name }}</h2>
      <p class="muted" skeleton-width="88%">Беспроводные · 40 ч работы</p>
      <div class="row buy">
        <strong skeleton-width="110px">{{ props.item.price }}</strong
        ><button class="primary" @click="cart = !cart" :aria-pressed="cart">
          <Icon :name="cart ? 'check' : 'bag'" />{{
            cart ? "Добавлено" : "В корзину"
          }}
        </button>
      </div>
    </div>
  </article>
</template>
