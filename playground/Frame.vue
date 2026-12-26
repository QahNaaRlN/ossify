<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed } from "vue";
import Sample from "./Sample.vue";
const props = defineProps<{
  loading: boolean;
  example: number;
  width: number;
}>();
const host = ref<HTMLElement>(),
  frame = ref<HTMLElement>(),
  space = ref(0),
  height = ref(0);
const actual = computed(() => props.width || space.value);
const scale = computed(() =>
  actual.value && space.value ? Math.min(1, space.value / actual.value) : 1,
);
let obs: ResizeObserver;
onMounted(() => {
  obs = new ResizeObserver(() => {
    space.value = host.value!.clientWidth;
    height.value = frame.value!.offsetHeight;
  });
  obs.observe(host.value!);
  obs.observe(frame.value!);
});
onUnmounted(() => obs.disconnect());
</script>
<template>
  <section class="panel">
    <header>
      <strong
        ><i :class="{ green: !loading }"></i
        >{{ loading ? "Скелетон" : "Оригинал" }}</strong
      ><span
        >{{ actual }} × {{ height }} px
        {{ scale < 1 ? " · " + Math.round(scale * 100) + "%" : "" }}</span
      >
    </header>
    <div class="surface" :aria-busy="loading">
      <div
        ref="host"
        class="host"
        :style="{ height: height ? height * scale + 'px' : 'auto' }"
      >
        <div
          class="frame"
          ref="frame"
          :style="{
            width: actual ? actual + 'px' : '100%',
            transform: 'scale(' + scale + ')',
          }"
        >
          <Sample :example="example" :loading="loading" />
        </div>
      </div>
    </div>
  </section>
</template>
