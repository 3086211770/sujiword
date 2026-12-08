import type { WordBook, WordEntry } from '../types';

const labelNames = new Map([
  ['计', '计算机'], ['医', '医学'], ['法', '法律'], ['化', '化学'], ['经', '经济'],
  ['机', '机械'], ['电', '电学'], ['建', '建筑'], ['表', '表语'], ['古', '古语'],
  ['律', '法律'], ['军', '军事'], ['数', '数学'], ['物', '物理学'], ['动', '动物学'],
  ['地', '地质学'], ['圣', '圣经'], ['俚', '俚语'], ['口', '口语'],
  ['C', '可数'], ['U', '不可数'], ['C/U', '可数或不可数'], ['U/C', '可数或不可数'],
]);

function expandMeaningLabels<T extends { meaning: string }>(sense: T): T {
  if (!/[[［【]/u.test(sense.meaning)) return sense;
  const meaning = sense.meaning.replace(/\[([^\]]*)\]|［([^］]*)］|【([^】]*)】/gu, (match, ascii, fullwidth, corner) => {
    const label = labelNames.get((ascii ?? fullwidth ?? corner).trim());
    return label ? `[${label}]` : match;
  });
  return meaning === sense.meaning ? sense : { ...sense, meaning };
}

export function expandDictionaryLabels<T extends Pick<WordEntry, 'senses' | 'distractors'>>(entry: T): T {
  const senses = entry.senses?.map(expandMeaningLabels);
  const distractors = entry.distractors?.map(expandMeaningLabels);
  if (!senses?.some((sense, index) => sense !== entry.senses[index]) &&
      !distractors?.some((sense, index) => sense !== entry.distractors[index])) return entry;
  return { ...entry, senses, distractors };
}

export function hasBilingualText(pair: { en: string; zh: string }): boolean {
  return typeof pair?.en === 'string' && pair.en.trim().length > 0 &&
    typeof pair?.zh === 'string' && pair.zh.trim().length > 0;
}

/** 例句从已有词条补缺，避免重试或重复导入把用户已有的例句冲掉。 */
export function addMissingExamples(entry: WordEntry, donor: WordEntry | undefined): WordEntry {
  if (!donor || entry.id !== donor.id) return entry;
  const examples = (entry.examples ?? []).filter(hasBilingualText);
  const existingCount = examples.length;
  if (existingCount >= 2) return entry;
  const known = new Set(examples.map(({ en }) => en.trim().toLowerCase()));
  for (const example of donor.examples ?? []) {
    if (!hasBilingualText(example)) continue;
    const key = example.en.trim().toLowerCase();
    if (known.has(key)) continue;
    examples.push(example);
    known.add(key);
    if (examples.length >= 2) break;
  }
  return examples.length > existingCount ? { ...entry, examples } : entry;
}

export function recoverEntryFields(entry: WordEntry, donor: WordEntry | undefined): WordEntry {
  if (!donor || entry.id !== donor.id) return entry;
  const examples = addMissingExamples(entry, donor).examples;
  const tip = entry.mnemonic?.tip || donor.mnemonic.tip;
  const roots = entry.mnemonic?.roots?.length || entry.mnemonic?.noReliableRoots ? entry.mnemonic.roots : donor.mnemonic.roots;
  const noReliableRoots = roots?.length ? undefined : entry.mnemonic?.noReliableRoots ?? donor.mnemonic.noReliableRoots;
  const mnemonic = tip === entry.mnemonic?.tip && roots === entry.mnemonic?.roots &&
    noReliableRoots === entry.mnemonic?.noReliableRoots ? entry.mnemonic : { tip, roots, noReliableRoots };
  const phrases = entry.phrases?.length ? entry.phrases : donor.phrases;
  const distractors = entry.distractors?.length ? entry.distractors : donor.distractors;
  const levels = new Set(entry.examPoints?.map((point) => point.level));
  const otherPoints = donor.examPoints.filter((point) => !levels.has(point.level));
  if (examples === entry.examples && mnemonic === entry.mnemonic && phrases === entry.phrases &&
      distractors === entry.distractors && !otherPoints.length) return entry;
  return { ...entry, examples, mnemonic, phrases, distractors,
    examPoints: [...(entry.examPoints ?? []), ...otherPoints] };
}

export function restoreBookExamples(book: WordBook, catalog: ReadonlyMap<string, WordEntry>): WordBook {
  const entries = book.entries.map((entry) => addMissingExamples(entry, catalog.get(entry.id)));
  return entries.some((entry, i) => entry !== book.entries[i]) ? { ...book, entries } : book;
}

export function restoreBookFields(book: WordBook, catalog: ReadonlyMap<string, WordEntry>): WordBook {
  const entries = book.entries.map((entry) => recoverEntryFields(entry, catalog.get(entry.id)));
  return entries.some((entry, i) => entry !== book.entries[i]) ? { ...book, entries } : book;
}


// 只修复 before 中把时间先后写反的义项，避免误改 before long 等正确搭配。
export function correctEntry(entry: WordEntry): WordEntry {
  entry = expandDictionaryLabels(entry);
  if (entry.word.toLowerCase().trim() !== 'before') return entry;
  const senses = entry.senses.map((sense) => {
    const meaning = sense.meaning.replace(/(^|[，、；,;]\s*)(\s*)(?:在[.…⋯ ]*)?(?:之后|以后|往后)(?=\s*(?:$|[，、；,;。]))/g, '$1$2在……之前');
    return meaning === sense.meaning ? sense : { ...sense, meaning };
  });
  return senses.some((sense, index) => sense !== entry.senses[index]) ? { ...entry, senses } : entry;
}

export function correctBookEntries(book: WordBook): WordBook {
  const entries = book.entries.map(correctEntry);
  return entries.some((entry, index) => entry !== book.entries[index]) ? { ...book, entries } : book;
}
