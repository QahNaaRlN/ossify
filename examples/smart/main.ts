import { createApp, type App as VueApp } from "vue";
import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query";
import App from "./App.vue";
import { sample, calls, mounts, enabled, connect } from "./query";
import "./style.css";

const queryClient = new QueryClient();
let app: VueApp | undefined;
function restart(initial: string) {
  app?.unmount();
  queryClient.clear();
  calls.value = mounts.value = 0;
  enabled.value = initial !== "?disabled";
  connect(initial !== "?paused");
  if (initial === "?cached") queryClient.setQueryData(["team"], sample);
  app = createApp(App, { initial, restart }).use(VueQueryPlugin, {
    queryClient,
  });
  app.mount("#app");
}
restart(location.search);
