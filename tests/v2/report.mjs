import { writeFileSync, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export function writeReport(dir, qa) {
  const save = (file, data) => writeFileSync(join(dir, file), data);
  const seen = new Set();
  for (const item of qa.items) {
    if (seen.has(item.id)) throw Error(item.id);
    seen.add(item.id);
    for (const v of item.views)
      for (const path of [v.reference, v.screen, v.diff]) {
        if (!/^[a-z0-9-]+\.png$/.test(path) || !existsSync(join(dir, path)))
          throw Error(path);
      }
  }
  const title = qa.title
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const json = JSON.stringify(qa, null, 2);
  save("report.json", json);
  for (const file of ["ui.js", "LICENSE-ui.txt"])
    copyFileSync("docs/v2/" + file, join(dir, file));
  save(
    "index.html",
    `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
 <title>${title}</title><script src="ui.js"></script>
 <style>
 body{background:#f6f7f6;color:#152e2d;font:16px/1.5 system-ui;max-width:1250px;margin:auto;padding:3%;overflow-wrap:anywhere}
 h1{font-size:clamp(25px,4vw,40px);margin:0}
 article{background:white;border:1px solid #dae2dd;border-radius:10px;margin:12px 0}
 ui-collapsible,ui-collapsible-trigger,ui-collapsible-panel{display:block}
 button,select,input{font:inherit;max-width:100%;box-sizing:border-box;padding:10px;border:1px solid #cddecf;border-radius:7px;background:white;color:#134339;cursor:pointer}
 button{width:100%;text-align:left;border:0;padding:16px;font-weight:600}
 button:hover,button[aria-expanded=true]{background:#e2f1e8}
 section{padding:1em;border-top:1px solid #e6e9e9}
 .frames{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
 a{color:#14563e}img{display:block;width:100%;height:auto;border:1px solid #eee}
 [hidden]{display:none!important}aside{display:flex;gap:8px;flex-wrap:wrap}
 @media(max-width:650px){.frames{grid-template-columns:1fr}}
 </style><h1></h1><p id="context"></p>
 <aside><input aria-label="Поиск" placeholder="Название или ID"><select aria-label="Размер"></select><select id="type" aria-label="Результат измерения"><option value="">Все измерения</option><option>ΔH &gt; 24</option><option>CLS &gt; 0</option><option>Overflow</option></select><a href="report.json">JSON</a></aside>
 <p id="count" aria-live="polite"></p><main></main>
 <script type="application/json" id="data">${json.replaceAll("<", "\\u003c")}</script>
 <script>
 const q=s=>document.querySelector(s),data=JSON.parse(q('#data').textContent),esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
 q('h1').textContent=data.title;q('#context').textContent=data.context
 const sizes=q('select');sizes.add(new Option('Все размеры',''))
 for(const s of new Set(data.items.flatMap(x=>x.views.map(v=>v.size))))sizes.add(new Option(s,s))
 function show(){
 let count=0
 q('main').innerHTML=data.items.map(x=>{
 if(!(x.id+' '+x.title).toLowerCase().includes(q('input').value.toLowerCase()))return ''
 const rows=x.views.filter(v=>(!sizes.value||v.size===sizes.value)&&(!q('#type').value||v.note.includes(q('#type').value)))
 count+=rows.length
 if(!rows.length)return ''
 return '<article id="'+esc(x.id)+'"><ui-collapsible><ui-collapsible-trigger><button aria-expanded="false">'+esc(x.id+'　'+x.title+' · '+rows.length)+' ＋</button></ui-collapsible-trigger><ui-collapsible-panel hidden>'+rows.map(v=>'<section><a href="#'+esc(x.id)+'">'+esc(v.size)+'</a> · '+esc(v.result)+'<p>'+esc(v.note)+'</p><div class="frames">'+[[v.screen,'Загрузка'],[v.reference,'Эталон'],[v.diff,'Разница масок']].map(([f,t])=>'<a href="'+f+'">'+t+'<img loading="lazy" alt="'+t+'" src="'+f+'"></a>').join('')+'</div></section>').join('')+'</ui-collapsible-panel></ui-collapsible></article>'}).join('')
 q('#count').textContent=count+' сравнений · Синий — только загрузка, оранжевый — только эталон, серый — пересечение'
 }
 function jump(){const e=document.getElementById(location.hash.slice(1));if(!e||e.tagName!=='ARTICLE')return;const b=e.querySelector('button');if(b.getAttribute('aria-expanded')!=='true')b.click();b.focus();e.scrollIntoView()}
 q('aside').oninput=show;window.onhashchange=jump;show();requestAnimationFrame(jump)
 </script></html>`,
  );
}

export function note(delta, cls, overflow, iou) {
  const tags = [
    Math.abs(delta) > 24 ? "ΔH > 24" : "",
    cls > 0 ? "CLS > 0" : "",
    overflow ? "Overflow" : "",
  ].filter(Boolean);
  return (
    "Δ высоты " +
    delta.toFixed(2) +
    " px · CLS окна перехода " +
    (cls?.toFixed(8) ?? "н/д") +
    " · IoU " +
    (iou?.toFixed(3) ?? "н/д") +
    ". " +
    tags.join(" · ")
  );
}
export function publicReport(dir, report) {
  const groups = new Map();
  for (const row of report.results) {
    const [name, width, theme] = row.key.split("-");
    if (!groups.has(name))
      groups.set(name, {
        id: "LAB-" + name,
        kind: "visual",
        group: "Ossify",
        title: name,
        views: [],
      });
    const { geometry: g, transition, masks, loading, reference, key } = row;
    groups.get(name).views.push({
      size: width + "×900 " + theme,
      result: "OBSERVED",
      note:
        note(
          g.heightDelta,
          transition.cls,
          loading.boxes.overflow || reference.boxes.overflow,
          masks.iou,
        ) +
        " Исходные группы " +
        row.structure.pairs.length +
        " пар, пропусков " +
        row.structure.missing.length +
        ", лишних " +
        row.structure.extra.length +
        ", разниц кратности " +
        row.structure.counts.length +
        ". F1 " +
        (row.structure.f1?.toFixed(3) ?? "н/д") +
        ". Совпало опорных областей " +
        g.pairs +
        "/" +
        g.expected +
        ". Смещение соседа " +
        g.sentinelShift.toFixed(2) +
        " px. Готовый кадр " +
        (row.sameReadyPixels ? "совпал." : "различается."),
      screen: key + "-loading.png",
      reference: key + "-reference.png",
      diff: key + "-diff.png",
    });
  }
  writeReport(dir, {
    schema: "qa-report/1",
    project: "Ossify",
    title: "E1 · Независимый эталон · " + report.pool,
    context:
      report.commit +
      " · " +
      report.browser +
      " · " +
      report.node +
      " · " +
      report.font +
      " · " +
      new Date().toISOString() +
      ". Локальные данные, без профилей и ручных размеров. Эталон собран без Ossify. Абсолютный перепад 24 px используется только для фильтра. Сеть и анимации отключены.",
    items: [...groups.values()],
  });
}
