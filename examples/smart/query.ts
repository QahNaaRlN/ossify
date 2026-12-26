import { ref } from "vue";
import { onlineManager } from "@tanstack/vue-query";
export const sample = ["Мира Левина", "Ян Мартынов", "Вера Орлова"];
export const calls = ref(0),
  mounts = ref(0);
export const enabled = ref(true);
export const connected = ref(true);
export function connect(value: boolean) {
  connected.value = value;
  onlineManager.setOnline(value);
}

let done: (value: string[]) => void, fail: (reason: Error) => void;
export const answer = (value: string[]) => done(value);
export const reject = () => fail(new Error("Ошибка демо"));
export const options = {
  queryKey: ["team"],
  enabled,
  retry: false,
  refetchOnWindowFocus: false,
  queryFn: () =>
    new Promise<string[]>((resolve, reject) => {
      calls.value++;
      done = resolve;
      fail = reject;
    }),
};
