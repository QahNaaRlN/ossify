<script setup lang="ts">
import { useQuery as loadTeam } from "@tanstack/vue-query";
import {
  options,
  enabled,
  connected,
  calls,
  mounts,
  sample,
  answer,
  reject,
  connect,
} from "./query";
import Team from "./Team.vue";
const {
  data: members,
  isError: failed,
  isFetching,
  isPaused,
  refetch,
} = loadTeam(options);
const props = defineProps<{
  initial: string;
  restart: (mode: string) => void;
}>();
function reset() {
  props.restart("");
}
function start(event: Event) {
  props.restart((event.target as HTMLSelectElement).value);
}
</script>
<template>
  <main>
    <header>
      <b>Ossify</b><span>Smart · Vue Query 5</span
      ><button @click="reset">Сначала</button>
    </header>
    <h1>Загрузка команды</h1>
    <p>
      Выберите ответ на запрос. После загрузки введите заметку и обновите данные
      — текст должен сохраниться.
    </p>
    <div class="status" role="status">
      <i></i
      >{{
        isPaused
          ? "Запрос приостановлен"
          : isFetching
            ? members
              ? "Фоновое обновление"
              : "Первая загрузка"
            : failed
              ? members
                ? "Ошибка обновления"
                : "Ошибка запроса"
              : members
                ? "Данные загружены"
                : "Запрос выключен"
      }}
    </div>
    <section :aria-busy="isFetching && !members">
      <Team v-if="members" :members="members" />
      <p v-else-if="failed">Не удалось загрузить команду</p>
      <p v-else>Нет данных</p>
    </section>
    <nav>
      <button
        @mousedown.prevent
        :disabled="!isFetching"
        @click="answer(sample)"
      >
        Успех
      </button>
      <button @mousedown.prevent :disabled="!isFetching" @click="answer([])">
        Пусто
      </button>
      <button @mousedown.prevent :disabled="!isFetching" @click="reject()">
        Ошибка
      </button>
      <button
        @mousedown.prevent
        :disabled="isFetching || isPaused || !enabled"
        @click="refetch()"
      >
        {{ members ? "Обновить" : "Повторить" }}
      </button>
    </nav>
    <footer>
      <span
        >Запросов <b id="calls">{{ calls }}</b></span
      ><span
        >Монтажей Team <b id="mounts">{{ mounts }}</b></span
      >
    </footer>
    <div class="settings">
      <label><input type="checkbox" v-model="enabled" /> Запрос включён</label
      ><label
        ><input
          type="checkbox"
          :checked="connected"
          @change="connect(!connected)"
        />
        В сети</label
      >
    </div>
    <label class="start"
      >При открытии
      <select :value="initial" @change="start">
        <option value="">Первый запрос</option>
        <option value="?disabled">Запрос выключен</option>
        <option value="?paused">Без сети</option>
        <option value="?cached">Данные в кеше</option>
      </select></label
    >
    <details>
      <summary>Как появилась заглушка?</summary>
      <p>
        Ossify связал данные members с компонентом Team и добавил проверку
        загрузки при сборке. В исходнике нет v-skeleton. TanStack Vue Query
        управляет запросом, а ответ задают кнопки демо.
      </p>
      <pre>
const { data: members, isError: failed,
  isFetching, isPaused, refetch } = loadTeam(options)

&lt;Team v-if="members" :members="members" /&gt;</pre>
    </details>
  </main>
</template>
