/**
 * 词书 txt 的**纯文本编解码**（不碰文件系统，可离线测试）
 *
 * 设计目标：
 *   1. **导出能完整还原**——释义、形近词、例句、助记、词组、变形、考法一个不丢，
 *      所以导出的是一种「人能看懂、程序也能解析」的分节文本。
 *   2. **导入要宽容**——用户从别处拿到的 txt 往往只是「一行一个单词」，
 *      也可能带音标、词性、释义。这两种都要能读进来。
 *
 * 导出的样子（一行一个字段，`键: 值`，同名的键可以重复出现多次）：
 *
 *   #!速记单词 词书文件 v1
 *   # 名称: 中考2400词
 *   # 共 2499 词
 *
 *   ## apple
 *   音标: /ˈæpl/ | /ˈæpl/
 *   义: n. 苹果
 *   近: apply|v. 申请，应用 ; applet|n. 小程序 ; ample|adj. 充足的
 *   例: An apple a day keeps the doctor away. | 一天一苹果，医生远离我。 | apple
 *   记: apple 谐音"爱剖"
 *   根: ap 向 ; ple 折叠
 *   组: an apple tree | 一棵苹果树
 *   形: apples | 复数
 *   考: junior | 常考 a/an 的搭配
 *
 * 分隔符约定：`|` 分隔同一条记录里的多个字段，` ; ` 分隔多条记录。
 */
// Standalone types for third-party integration (MPL-2.0)
export type ExamLevel = 'junior' | 'senior' | 'cet4' | 'cet6' | 'kaoyan' | 'ielts' | 'toefl' | 'tem8';
export interface WordSense { pos: string; meaning: string }
export interface WordExample { en: string; zh: string; highlight: string }
export interface WordPhrase { en: string; zh: string }
export interface WordInflection { form: string; label: string }
export interface WordExamPoint { level: string; content: string }
export interface WordDistractor { word: string; pos: string; meaning: string }
export interface WordEntry {
  id: string;
  word: string;
  phonetic: { uk: string; us: string };
  senses: WordSense[];
  examples: WordExample[];
  mnemonic: { tip: string; roots?: string[] };
  phrases: WordPhrase[];
  inflections: WordInflection[];
  examPoints: WordExamPoint[];
  distractors: WordDistractor[];
  sourceNote?: string;
}
export interface WordBook {
  id: string;
  name: string;
  description?: string;
  level: ExamLevel;
  source?: 'builtin' | 'imported' | 'custom';
  createdAt?: number;
  wordIds?: string[];
  entries: WordEntry[];
}


export const MAGIC = '#!速记单词';
const LEVELS = ['junior', 'senior', 'cet4', 'cet6', 'kaoyan', 'ielts', 'toefl', 'tem8'];
const POS_RE = /\b(n|v|vt|vi|adj|adv|prep|conj|pron|num|art|int|aux)\./g;

// ---------------------------------------------------------------- 导出

function seg(...parts: (string | undefined)[]): string {
  return parts.map((p) => (p ?? '').replace(/\|/g, '丨').replace(/\r?\n/g, ' ').trim()).join(' | ');
}

/** 把一本词书序列化成 txt */
export function bookToTxt(book: WordBook): string {
  const L: string[] = [];
  L.push(`${MAGIC} 词书文件 v1`);
  L.push(`# 名称: ${book.name}`);
  L.push(`# 说明: ${(book.description ?? '').replace(/\r?\n/g, ' ')}`);
  L.push(`# 学段: ${book.level}`);
  L.push(`# 共 ${book.entries.length} 词`);
  L.push('#');
  L.push('# 这是一个纯文本词书。可以直接用记事本修改，再导回 App。');
  L.push('# 每条以「## 单词」开头，下面每行是「键: 值」，同一个键可以出现多次。');
  L.push('# 键的含义：音标 / 义(词性+释义) / 近(形近词) / 例(例句) / 记(助记) / 根(词根词缀) / 组(词组) / 形(变形) / 考(考点)');
  L.push('');

  for (const e of book.entries) {
    L.push(`## ${e.word}`);
    L.push(`音标: ${seg(e.phonetic?.uk, e.phonetic?.us)}`);
    for (const s of e.senses ?? []) L.push(`义: ${s.pos}${s.meaning}`);
    if (e.distractors?.length) {
      L.push(`近: ${e.distractors.map((d) => `${d.word}|${d.pos}${d.meaning}`).join(' ; ')}`);
    }
    for (const x of e.examples ?? []) L.push(`例: ${seg(x.en, x.zh, x.highlight)}`);
    if (e.mnemonic?.tip) L.push(`记: ${e.mnemonic.tip}`);
    if (e.mnemonic?.roots?.length) L.push(`根: ${e.mnemonic.roots.join(' ; ')}`);
    for (const p of e.phrases ?? []) L.push(`组: ${seg(p.en, p.zh)}`);
    for (const i of e.inflections ?? []) L.push(`形: ${seg(i.form, i.label)}`);
    for (const x of e.examPoints ?? []) L.push(`考: ${seg(x.level, x.content)}`);
    L.push('');
  }

  L.push(`# 文件结束 · 共 ${book.entries.length} 词`);
  return L.join('\n');
}

// ---------------------------------------------------------------- 导入

export type ParsedBook =
  | { kind: 'full'; name: string; level: ExamLevel; entries: WordEntry[] }
  | { kind: 'words'; name: string; words: string[] };

/** 从文件名猜一个词书名 */
export function nameFromFile(fileName: string): string {
  return (fileName || '').replace(/\.(txt|md|text)$/i, '').trim().slice(0, 30) || '导入的词书';
}

/**
 * 解析 txt。自动判断是「本 App 导出的完整词书」还是「一份普通单词表」。
 *
 * 普通单词表按行读，每行取开头的英文当单词；取不到释义也没关系——
 * 走 AI 生成词条的流程时会补齐。
 */
export function parseBookTxt(text: string, fallbackName = '导入的词书'): ParsedBook {
  const raw = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  const isFull = raw.includes(MAGIC) || /^##\s+\S/m.test(raw);

  if (isFull) {
    const name = pickComment(lines, '名称') ?? pickComment(lines, '书名') ?? fallbackName;
    const lvl = pickComment(lines, '学段') ?? 'junior';
    const entries = parseFullFormat(lines);
    return { kind: 'full', name, level: (LEVELS.includes(lvl) ? lvl : 'junior') as ExamLevel, entries };
  }

  return { kind: 'words', name: fallbackName, words: parseWordList(lines) };
}

function pickComment(lines: string[], key: string): string | null {
  for (const l of lines) {
    const m = l.match(new RegExp(`^#\\s*${key}\\s*[:：]\\s*(.+)$`));
    if (m) return m[1].trim();
  }
  return null;
}

function parseFullFormat(lines: string[]): WordEntry[] {
  const out: WordEntry[] = [];
  let cur: { word: string; rows: [string, string][] } | null = null;

  const flush = () => {
    if (!cur) return;
    const e = rowsToEntry(cur.word, cur.rows);
    if (e) out.push(e);
    cur = null;
  };

  for (const line of lines) {
    const head = line.match(/^##\s+(.+?)\s*$/);
    if (head) {
      flush();
      cur = { word: head[1].trim(), rows: [] };
      continue;
    }
    if (!cur) continue;
    const kv = line.match(/^([^\s:：][^:：]*)\s*[:：]\s*(.*)$/);
    if (kv) cur.rows.push([kv[1].trim(), kv[2].trim()]);
  }
  flush();
  return out;
}

function rowsToEntry(word: string, rows: [string, string][]): WordEntry | null {
  if (!word) return null;
  const entry: WordEntry = {
    id: word.toLowerCase(),
    word,
    phonetic: { uk: '', us: '' },
    senses: [],
    distractors: [],
    examples: [],
    mnemonic: { tip: '' },
    phrases: [],
    inflections: [],
    examPoints: [],
  };

  const roots: string[] = [];

  for (const [k, v] of rows) {
    if (!v) continue;
    switch (k) {
      case '音标': {
        const parts = v.split('|').map((s) => s.trim());
        entry.phonetic.uk = parts[0] ?? '';
        entry.phonetic.us = parts[1] ?? parts[0] ?? '';
        break;
      }
      case '义': {
        const { pos, meaning } = splitPos(v);
        if (meaning) entry.senses.push({ pos, meaning });
        break;
      }
      case '近': {
        for (const piece of splitMulti(v)) {
          const [w, ...rest] = piece.split('|');
          if (!w?.trim()) continue;
          const { pos, meaning } = splitPos(rest.join('|').trim());
          if (meaning) entry.distractors.push({ word: w.trim(), pos, meaning });
        }
        break;
      }
      case '例': {
        const p = v.split('|').map((s) => s.trim());
        const en = p[0] ?? '';
        if (!en) break;
        entry.examples.push({ en, zh: p[1] ?? '', highlight: p[2] || word });
        break;
      }
      case '记':
        entry.mnemonic.tip = v;
        break;
      case '根':
        roots.push(...splitMulti(v));
        break;
      case '组': {
        const p = v.split('|').map((s) => s.trim());
        if (p[0]) entry.phrases.push({ en: p[0], zh: p[1] ?? '' });
        break;
      }
      case '形': {
        const p = v.split('|').map((s) => s.trim());
        if (p[0]) entry.inflections.push({ form: p[0], label: p[1] ?? '' });
        break;
      }
      case '考': {
        const p = v.split('|').map((s) => s.trim());
        const hasLv = LEVELS.includes(p[0]);
        const content = hasLv ? p.slice(1).join('|') : v;
        if (content) entry.examPoints.push({ level: (hasLv ? p[0] : 'junior') as ExamLevel, content });
        break;
      }
      default:
        break;
    }
  }

  if (roots.length) entry.mnemonic.roots = roots;

  // 一条词条连释义都没有，就当没读到
  if (entry.senses.length === 0 && entry.examples.length === 0) return null;
  if (entry.senses.length === 0) entry.senses.push({ pos: '', meaning: '(无释义)' });
  return entry;
}

function splitMulti(v: string): string[] {
  return v
    .split(/\s*;\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 把「n. 苹果」拆成词性 + 释义 */
function splitPos(s: string): { pos: string; meaning: string } {
  const t = s.trim();
  POS_RE.lastIndex = 0;
  const m = POS_RE.exec(t);
  if (m && m.index === 0) {
    return { pos: m[0].replace(/\s/g, ''), meaning: t.slice(m[0].length).trim() };
  }
  return { pos: '', meaning: t };
}

/** 整段都是英文单词（可以带空格、连字符、撇号）才算「就是一个词/词组」 */
const PURE_WORD = /^[A-Za-z][A-Za-z'’\-]*(?:\s+[A-Za-z][A-Za-z'’\-]*)*$/;
/** 行首的第一个英文单词 —— 用来从「apple n. 苹果」里抠出 apple */
/*
  从行首抓英文。**要连着的多个词一起抓**：像「take off 起飞」这种行，
  只抓第一个词的话短语会被劈成 take，off 就丢了。

  但有个坑：`apple n. 苹果` 这种行里，`n` 也是字母，连着抓会变成 `apple n`。
  所以用负向前瞻 —— 后面跟着词性缩写（带点）就停下。
*/
const LEAD_TOKEN =
  /^[A-Za-z][A-Za-z'’\-]*(?:\s+(?!(?:n|v|vt|vi|adj|adv|prep|conj|pron|num|art|int|aux)\.)[A-Za-z][A-Za-z'’\-]*)*/i;
/** 整个片段就是「词性 + 释义」，如 `n. 苹果`、`adj. 大的` */
const POS_ONLY = /^(n|v|vt|vi|adj|adv|prep|conj|pron|num|art|int|aux)\./i;

/**
 * 普通单词表：一行一个词（也支持逗号/制表符一行多个）。
 *
 * 各种真实写法都要认：
 *   `apple` / `1. apple` / `(2) apple` / `apple\tn. 苹果` / `apple /ˈæpl/ n. 苹果`
 *   / `apple, banana, cherry` / `ice cream`（词组不能拆）
 *
 * 关键在于：**先按制表符/逗号切开**，再判断这一段是不是「纯粹的英文词组」。
 * 不能一上来就用正则吞，否则 `apple\tn. 苹果` 会被读成 `apple\tn`。
 */
function parseWordList(lines: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  const push = (w: string) => {
    const v = w.trim();
    if (v.length < 1 || v.length > 40) return;
    const key = v.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(v);
  };

  for (const raw of lines) {
    let line = raw.replace(/^﻿/, '').trim();
    if (!line) continue;
    if (/^[#/]/.test(line)) continue; // 注释
    // 去掉行首的序号，如「12. apple」「12、apple」「(12) apple」
    line = line.replace(/^[\s(（\[]*\d+[\s)）\].、,:：-]+/, '').trim();
    if (!line) continue;

    // 一句话（三个以上英文单词 + 句末标点）当成例句，不往里挑词
    const wordsInLine = line.match(/[A-Za-z][A-Za-z'’\-]*/g) ?? [];
    if (wordsInLine.length >= 3 && /[.!?。！？]\s*$/.test(line)) continue;

    for (const piece of line.split(/[\t|,，;；]+/)) {
      const seg = piece.trim();
      if (!seg) continue;
      // 「n. 苹果」这种纯词性+释义的片段，里面没有单词可挑
      if (POS_ONLY.test(seg)) continue;
      if (PURE_WORD.test(seg)) {
        push(seg);
      } else {
        const m = seg.match(LEAD_TOKEN);
        if (m) push(m[0]);
      }
    }
  }
  return out;
}

/** 从纯单词表生成词条占位（只有单词，释义留空） */
export function wordsToEntries(words: string[]): WordEntry[] {
  return words.map((w) => ({
    id: w.toLowerCase(),
    word: w,
    phonetic: { uk: '', us: '' },
    senses: [{ pos: '', meaning: '(待生成释义)' }],
    distractors: [],
    examples: [],
    mnemonic: { tip: '' },
    phrases: [],
    inflections: [],
    examPoints: [],
  }));
}
