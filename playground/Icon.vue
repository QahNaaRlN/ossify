<script setup lang="ts">
defineProps<{ name: string }>();
const paths: Record<string, string> = {
  product: "M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10M7.5 4.5l9 5v4",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  table: "M3 4h18v16H3z M3 9h18M3 14h18M10 9v11",
  user: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2",
  feed: "M6 3h15v16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7h3z M6 7v12q0 2-1 2M10 8h7M10 12h7M10 16h4",
  bars: "M4 20V10M11 20V4M18 20v-7",
  edit: "M20 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6 M8 16l1-4L19 2l3 3-10 10z",
  tree: "M4 3v15h5M4 7h5M10 4h10v6H10zM10 15h10v6H10z",
  moon: "M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z",
  sun: "M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4",
  code: "M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18",
  play: "M6 3l14 9-14 9z",
  close: "M5 5l14 14M19 5L5 19",
  down: "M6 9l6 6 6-6",
  size: "M2 4h20v13H2zM12 17v4M8 21h8",
  motion: "M2 12h5l4-9 4 18 3-9h4",
  heart: "M12 21L3 12C-2 5 7 0 12 6 17 0 26 5 21 12Z",
  bag: "M4 7h16l1 14H3zM8 10V6a4 4 0 0 1 8 0v4",
  check: "M4 12l5 5L20 6",
  compare: "M3 4h18v16H3z M12 4v16",
  reset: "M3 4v6h6M3 10a9 9 0 1 1 1 7",
};
</script>
<template>
  <svg
    class="icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="paths[name]" />
  </svg>
</template>
