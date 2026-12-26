<script setup lang="ts">
import { ref, computed, onUnmounted } from "vue";
import Frame from "./Frame.vue";
import Icon from "./Icon.vue";
const examples = [
  ["product", "Карточка товара", "Product", "Изображение, текст и кнопки"],
  ["grid", "Каталог товаров", "Catalog", "Адаптивная сетка из шести карточек"],
  ["table", "Таблица пользователей", "Users", "Строки, ячейки и сортировка"],
  ["user", "Профиль", "Profile", "Аватар, описание и статистика"],
  ["feed", "Новостная лента", "Feed", "Повторяющиеся публикации с обложками"],
  ["bars", "Дашборд", "Stats", "Показатели и столбчатая диаграмма"],
  [
    "edit",
    "Форма редактирования",
    "Editor",
    "Поля ввода, выбор роли и сохранение",
  ],
  [
    "tree",
    "Вложенные списки",
    "Project",
    "Группы задач и вложенные компоненты",
  ],
];
const sources = import.meta.glob<string>(
  "./{Product,Catalog,Users,Profile,Feed,Stats,Editor,Project,TaskGroup}.vue",
  { query: "?raw", import: "default", eager: true },
);
const selected = ref(0),
  dark = ref(false),
  motion = ref("pulse"),
  width = ref(0),
  mode = ref("compare"),
  playing = ref(false);
const current = computed(() => examples[selected.value]);
const dialog = ref<HTMLDialogElement>(),
  file = ref("");
const files = computed(() => [
  current.value[2],
  ...(selected.value === 1
    ? ["Product"]
    : selected.value === 7
      ? ["TaskGroup"]
      : []),
]);
let timer: number;
function show(value: string) {
  clearTimeout(timer);
  playing.value = false;
  mode.value = value;
}
function choose(i: number) {
  selected.value = i;
  show("compare");
}
function replay() {
  show("loading");
  playing.value = true;
  timer = window.setTimeout(() => show("ready"), 1800);
}
onUnmounted(() => clearTimeout(timer));
function code() {
  file.value = current.value[2];
  dialog.value?.showModal();
}
</script>
<template>
  <div class="lab" :class="{ dark }" :data-motion="motion">
    <header class="top">
      <div class="logo">
        <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="9" fill="#7053ec" />
          <path d="M7 11 16 6l9 5-9 5Z" fill="white" />
          <path
            d="m7 16 9 5 9-5M7 21l9 5 9-5"
            fill="none"
            stroke="white"
            stroke-width="2.3"
            stroke-linejoin="round"
          /></svg
        >Ossify
      </div>
      <span class="crumb">Playground</span>
      <button
        class="theme"
        @click="dark = !dark"
        :aria-pressed="dark"
        aria-label="Тёмная тема"
      >
        <Icon :name="dark ? 'sun' : 'moon'" /><span>{{
          dark ? "Светлая тема" : "Тёмная тема"
        }}</span>
      </button>
    </header>
    <div class="workspace">
      <aside class="rail">
        <h3>Примеры <span>08</span></h3>
        <nav>
          <button
            v-for="([icon, name], i) in examples"
            :key="icon"
            :aria-pressed="i === selected"
            @click="choose(i)"
          >
            <Icon :name="icon" />{{ name }}
          </button>
        </nav>
        <label class="mobile"
          >Пример<select
            :value="selected"
            @change="choose(Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="(e, i) in examples" :value="i" :key="i">
              {{ e[1] }}
            </option>
          </select></label
        >
        <div class="settings">
          <h3>Настройки</h3>
          <label v-for="key in ['size', 'motion']" :key="key"
            >{{ key === "size" ? "Ширина области" : "Анимация" }}
            <span class="select"
              ><Icon :name="key" />
              <select
                v-if="key === 'size'"
                v-model="width"
                aria-label="Ширина области"
              >
                <option :value="0">Авто</option>
                <option v-for="w in [375, 768, 1440]" :key="w" :value="w">
                  {{ w }} px
                </option>
              </select>
              <select v-else v-model="motion" aria-label="Анимация">
                <option value="pulse">Пульсация</option>
                <option value="shine">Блик</option>
                <option value="still">Без анимации</option>
              </select>
              <Icon name="down" /></span
          ></label>
        </div>
      </aside>
      <main>
        <div class="title">
          <div>
            <h1>{{ current[1] }}</h1>
            <p>{{ current[3] }}</p>
          </div>
          <button class="source" @click="code"><Icon name="code" />Код</button>
        </div>
        <div class="tools">
          <div class="segments" aria-label="Состояние">
            <button
              v-for="[value, label] in [
                ['compare', 'Сравнение'],
                ['loading', 'Загрузка'],
                ['ready', 'Результат'],
              ]"
              :key="value"
              :aria-pressed="mode === value"
              @click="show(value)"
            >
              <Icon v-if="value === 'compare'" name="compare" />{{ label }}
            </button>
          </div>
          <button class="run" @click="replay">
            <Icon :name="playing ? 'reset' : 'play'" />{{
              playing ? "Заново" : "Запустить"
            }}
          </button>
        </div>
        <div
          class="panes"
          :class="{ pair: mode === 'compare' }"
          v-if="['compare', 'loading', 'ready'].includes(mode)"
        >
          <Frame
            v-if="mode !== 'ready'"
            :example="selected"
            :width="width"
            loading
          />
          <Frame
            v-if="mode !== 'loading'"
            :example="selected"
            :width="width"
            :loading="false"
          />
        </div>
        <section class="empty panel" v-else>
          <h2>{{ mode === "error" ? "Ошибка загрузки" : "Нет данных" }}</h2>
          <button class="source" @click="replay">Повторить</button>
        </section>
        <footer>
          <span role="status">{{
            playing
              ? "Загрузка · 1,8 с"
              : mode === "compare"
                ? "Один шаблон · два состояния"
                : mode === "loading"
                  ? "Ожидание данных"
                  : mode === "ready"
                    ? "Данные загружены"
                    : "Ответ сервера"
          }}</span
          ><button :aria-pressed="mode === 'error'" @click="show('error')">
            Ошибка</button
          ><button :aria-pressed="mode === 'empty'" @click="show('empty')">
            Пустой ответ
          </button>
        </footer>
      </main>
    </div>
    <dialog ref="dialog" @click.self="dialog?.close()">
      <div class="row">
        <button
          v-for="name in files"
          :key="name"
          @click="file = name"
          :aria-pressed="file === name"
        >
          {{ name }}.vue</button
        ><button aria-label="Закрыть" @click="dialog?.close()">
          <Icon name="close" />
        </button>
      </div>
      <pre>&lt;{{ current[2] }} v-skeleton="loading" /&gt;</pre>
      <pre>{{ sources["./" + file + ".vue"] }}</pre>
    </dialog>
  </div>
</template>
