import { ref } from "vue";
export const setups = ref(0);
export type User = {
  name: string;
  bio: string;
  avatar: string;
  tags: string[];
};
