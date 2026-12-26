const svg = (body: string, w = 480, h = 300) =>
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  );
const colors = [
  "#ffc799",
  "#c5c6fd",
  "#badbce",
  "#efc2ce",
  "#ced6df",
  "#f2d896",
];
function phones(i: number) {
  const hue = [22, 247, 162, 344, 213, 43][i],
    s = i === 4 ? 12 : 65;
  const tone = (l: number) => `hsl(${hue},${s}%,${l}%)`;
  const grad = (id: string, levels: number[]) =>
    `<linearGradient id="${id}" x2="0.8" y2="0.65">${levels.map((l, j) => `<stop offset="${j / (levels.length - 1)}" stop-color="${tone(l)}"/>`).join("")}</linearGradient>`;
  return svg(`<defs>${grad("band", [96, 75, 46, 78, 59])}${grad("cup", [94, 77, 64, 46])}${grad("pad", [38, 19, 10, 26, 12])}
 <radialGradient id="bg" cx=".28" cy=".1" r="1"><stop stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
 <filter id="blur" x="-60%" y="-200%" width="220%" height="500%"><feGaussianBlur stdDeviation="9"/></filter></defs>
 <path fill="${colors[i]}" d="M0 0H480V300H0z"/><path fill="url(#bg)" d="M0 0H480V300H0z"/>
 <ellipse cx="249" cy="271" rx="103" ry="9" opacity=".23" filter="url(#blur)" fill="${tone(20)}"/>
 <g transform="rotate(-16 240 150)">
 <path d="M137 177C92 6 361-30 344 171" fill="none" stroke="${tone(26)}" stroke-width="28"/>
 <path d="M130 164C101 -9 359 -15 347 166" fill="none" stroke="url(#band)" stroke-width="24"/>
 <path d="M121 135C118 1 310 -17 350 99" stroke="#fff" opacity=".55" fill="none" stroke-width="2"/>
 <g transform="rotate(-10 163 192)"><rect x="119" y="115" width="27" height="65" rx="10" fill="url(#band)"/><rect x="112" y="149" width="71" height="103" rx="34" fill="url(#cup)"/>
 <ellipse cx="177" cy="201" rx="37" ry="57" fill="url(#pad)"/><ellipse cx="186" cy="201" rx="21" ry="41" fill="#171419"/></g>
 <g transform="rotate(32 312 202)"><ellipse cx="286" cy="203" rx="49" ry="62" fill="url(#pad)"/><ellipse cx="302" cy="201" rx="42" ry="60" fill="url(#band)"/>
 <ellipse cx="317" cy="201" rx="43" ry="58" fill="url(#cup)" stroke="${tone(77)}" stroke-width="2"/>
 <rect x="306" y="97" width="25" height="93" rx="12" fill="url(#band)"/><circle cx="318" cy="185" r="11" fill="url(#cup)"/>
 <path d="M308 217l7-13 7 13m-9 0 7-13 7 13" fill="none" stroke="${tone(94)}" stroke-width="2"/></g></g>`);
}
export const products = colors.map((_, i) => ({
  id: i,
  name: ["Arc One", "Arc Air", "Arc Lite", "Arc Pro", "Arc Max", "Arc Mini"][i],
  price: ["12 990", "9 490", "7 990", "16 990", "19 990", "6 990"][i] + " ₽",
  image: phones(i),
}));
export const people = [
  "Мира Левина",
  "Ян Мартынов",
  "Вера Орлова",
  "Тимур Котов",
  "Лиза Петрова",
  "Лев Максимов",
].map((name, i) => ({
  name,
  role: [
    "Дизайнер",
    "Редактор",
    "Аналитик",
    "Разработчик",
    "Дизайнер",
    "Редактор",
  ][i],
  avatar: svg(
    `<rect width="100" height="100" fill="${colors[i]}"/><path d="M17 103Q17 66 50 66T83 103" fill="${["#6547cc", "#263459", "#147865"][i % 3]}"/><rect x="41" y="53" width="18" height="24" rx="9" fill="#edaa81"/><rect x="24" y="15" width="52" height="50" rx="22" fill="#372539"/><rect x="30" y="21" width="40" height="45" rx="19" fill="#ffc59f"/><path d="${i % 2 ? "M26 40Q21 9 50 12T74 44L42 30Z" : "M25 42Q17 10 52 12T74 46L61 29Q54 41 25 42"}" fill="#372539"/><circle cx="42" cy="45" r="2"/><circle cx="59" cy="45" r="2"/><path d="M46 54q5 5 10 0" fill="none" stroke="#922f39" stroke-width="2"/>`,
    100,
    100,
  ),
}));
export const stories = [
  "К перевалу до рассвета",
  "Тропа вдоль тихой бухты",
  "Вечер на плато",
].map((title, i) => ({
  title,
  author: people[i],
  image: svg(
    `<rect width="480" height="300" fill="${colors[i]}"/><circle cx="${130 + i * 100}" cy="120" r="56" fill="#fff5bf"/><path d="M0 212L140 85L220 168L343 48L480 175V300H0" fill="#655c89" opacity=".65"/><path d="M0 140L124 185L278 128L480 212V300H0" fill="#425578"/><path d="M0 240Q115 270 265 201T480 142V300H0" fill="#243754"/>`,
  ),
}));
