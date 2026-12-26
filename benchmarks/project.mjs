import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
export const seed = 41923;
export const variants = ["base", "explicit", "manual", "types", "smart"];
export function generate(root, n, mode) {
  mkdirSync(root, { recursive: true });
  let state = seed;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
  const write = (file, body) => writeFileSync(join(root, file), body);
  write(
    "index.html",
    '<main></main><script type="module" src="/main.js"></script>',
  );
  write(
    "data.ts",
    `export interface Row {title:string; value:number; status:'open'|'closed'}
 export const options=(id:number)=>({queryKey:['row',id],queryFn:async():Promise<Row>=>({title:'Entry '+id,value:id*2,status:'open'})})`,
  );
  const owners = n / 5;
  const leafCount = n - owners - 7;
  let imports = "",
    cards = [];
  for (let i = 0; i < 7; i++) {
    write(
      "Common" + i + ".vue",
      `<script setup lang="ts">
 ${i ? 'import Nested from "./Common' + (i - 1) + '.vue"' : ""}
 defineProps<{label:string}>()
 </script><template><div class="info">${i ? '<Nested :label="label"/>' : "<span>{{label}}</span>"}</div></template>
 <style scoped>.info{display:flex;gap:${i + 1}px}</style>`,
    );
  }
  for (let i = 0; i < leafCount; i++) {
    const common = i === 0 ? -1 : i === 1 ? 6 : random() % 3;
    write(
      "Row" + i + ".vue",
      `<script setup lang="ts">
 import type {Row} from './data'
 ${common >= 0 ? 'import Badge from "./Common' + common + '.vue"' : ""}
 import {computed,ref} from 'vue'
 const props=defineProps<{row:Row}>()
 const selected=ref(false)
 const amount=computed(()=>props.row.value*${(random() % 11) + 1})
 </script><template><article class="row"><header><b>{{row.title}}</b><span>{{row.status}}</span></header>
 <p>{{amount}}</p>${common >= 0 ? '<Badge :label="row.title"/>' : ""}
 <button @click="selected=!selected" :aria-pressed="selected">Select</button></article></template>
 <style scoped>.row{display:grid;gap:8px;padding:${8 + (random() % 12)}px}header{display:flex;justify-content:space-between}button{height:32px}</style>`,
    );
    if (i >= owners) {
      imports += "import Extra" + i + ' from "./Row' + i + '.vue"\n';
      cards.push(
        "h(Extra" +
          i +
          ',{row:{title:"Local",value:' +
          i +
          ',status:"closed"}})',
      );
    }
  }
  for (let i = 0; i < owners; i++) {
    const mark = ["explicit", "types"].includes(mode)
      ? ' v-skeleton="loading && row === undefined && !failed"'
      : "";
    const manual =
      mode === "manual"
        ? '<article v-if="loading && row === undefined && !failed" class="row" aria-hidden="true"><header><b></b><span></span></header><p></p><div><span></span></div><div class="action"></div></article>'
        : "";
    write(
      "Page" + i + ".vue",
      `<script setup lang="ts">
 import {useQuery} from '@tanstack/vue-query'
 import {options} from './data'
 import RowView from './Row${i}.vue'
 const {data:row,isLoading:loading,isError:failed}=useQuery(options(${i}))
 </script><template><section>${manual}<RowView${mark} ${manual ? "v-else-if" : "v-if"}="row" :row="row"/><p v-else-if="failed">Error</p><p v-else>Empty</p></section></template>`,
    );
    imports += "import Page" + i + ' from "./Page' + i + '.vue"\n';
    cards.push("h(Page" + i + ")");
  }
  write(
    "main.js",
    imports +
      `import {createApp,h} from 'vue'
 import {VueQueryPlugin} from '@tanstack/vue-query'
 ${mode === "manual" ? 'import "./manual.css"' : ""}
 createApp({render:()=>h("div",[${cards}])}).use(VueQueryPlugin).mount("main")`,
  );
  write(
    "manual.css",
    ".row[aria-hidden]{display:grid;gap:8px;padding:12px}.row[aria-hidden] :is(span,b,p,.action){display:block;height:16px;background:#ddd}.row[aria-hidden] .action{height:32px}",
  );
}
