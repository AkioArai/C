// Решения, шаги разборов и примеры не используют того, что ещё не пройдено к их теме.
import { readFileSync } from 'node:fs';
import { TASKS } from '../js/content/tasks.js';
import { WORKS } from '../js/content/works.js';
import { EXAMPLES } from '../js/content/examples.js';

// с какой темы разрешена конструкция
export const RULES = [
  ['ветвление ?: / switch', 2, /\bswitch\s*\(| \? [^:]+ : /],
  ['цикл', 3, /\b(for|while)\s*\(|\bdo\s*\{/],
  ['goto', 4, /\bgoto\s+\w+;/],
  ['<limits.h>', 4, /<limits\.h>/],
  ['массив', 7, /\b\w+\s*\[[^\]]*\]\s*(=|;|,)/],
  ['указатель', 7, /\b(int|double|float|char|long)\s*\*\s*\w+/],
  ['<string.h>', 7, /<string\.h>/],
  ['своя функция', 8, /\n(?:static\s+)?(?:int|double|float|long|void|char|unsigned)\s+(?!main\b)\w+\s*\([^;)]*\)\s*\n?\s*\{/],
  ['внешняя переменная', 9, /\n(?:int|double|long|float|char)\s+\w+(\s*=\s*[^;(]+)?(,\s*\w+(\s*=\s*[^;(]+)?)*;/],
  ['ширина * в printf', 11, /%\*[a-z]/],
];
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ').replace(/"(?:\\.|[^"\\\n])*"/g, (m) => m.replace(/[^%*a-z ]/gi, ''));
export function violations(code, topic) {
  const c = '\n' + strip(code);
  return RULES.filter(([, from, re]) => topic < from && re.test(c)).map(([name, from]) => `${name} (с темы ${from === 11 ? '— не проходили' : from})`);
}

const SR_TOPIC = { 'sr1-a': 1, 'sr1-b': 1, 'sr2-a': 2, 'sr2-b': 2, 'sr3-a': 3, 'sr3-b': 3, lr4: 4, sr4: 4, lr5: 5, sr5: 5, lr6: 6, sr6: 6, lr7: 7, sr7: 7, lr8: 8, sr8: 8, lr9: 9, sr9: 9, lr10: 10, sr10: 10 };
const topicOf = (t) => (typeof t.topic === 'number' ? t.topic : SR_TOPIC[t.id] ?? 10);
let bad = 0, n = 0;
const report = (what, code, topic) => { n++; const v = violations(code, topic); if (v.length) { bad++; console.log(`✗ ${what} [тема ${topic}]: ${v.join(', ')}`); } };
for (const t of TASKS) report(`задача ${t.id}`, t.solution, topicOf(t));
for (const w of WORKS) { const topic = SR_TOPIC[w.id] ?? 10; w.stages.forEach((s, i) => s.code && report(`разбор ${w.id} шаг ${i + 1}`, s.code, topic)); }
for (const e of EXAMPLES) { const m = /Тема (\d+)/.exec(e.group || ''); if (m && !/методичк/.test(e.title)) report(`пример ${e.id}`, e.code, +m[1]); }
// примеры в уроках: C(`...`) внутри урока с его темой
const src = readFileSync(new URL('../js/content/lessons.js', import.meta.url), 'utf8');
for (const part of src.split(/\n  \{\n    id: '/).slice(1)) {
  const id = part.slice(0, part.indexOf("'")), topic = +(/topic: (\d+)/.exec(part) || [])[1];
  if (!(topic >= 1 && topic <= 10)) continue;
  // примеры, взятые из методички дословно («по методичке»), оставляем как в методичке
  for (const m of part.matchAll(/\$\{C\(`([\s\S]*?)`, '([^']*)'/g)) if (!/методичк/.test(m[2])) report(`урок ${id}`, m[1].replace(/\\\\/g, '\\'), topic);
}
console.log(`topics: ${n - bad} ok, ${bad} с конструкциями не по теме`);
process.exit(bad ? 1 : 0);
