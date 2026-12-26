import { createApp, h, ref, nextTick } from "vue";
import Sample from "../playground/Sample.vue";
import "../playground/lab.css";
const state = ref({ example: 0, loading: true });
createApp({ render: () => h(Sample, state.value) }).mount(".frame");
window.showExample = (example, loading) => {
  state.value = { example, loading };
  return nextTick();
};
