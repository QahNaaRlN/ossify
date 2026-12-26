import { createApp } from "vue";
import App from "./App.vue";
import Lab from "./Lab.vue";
import "./lab.css";
createApp(
  new URLSearchParams(location.search).has("classic") ? App : Lab,
).mount("#app");
