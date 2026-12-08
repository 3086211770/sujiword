import junior from '../data/chuzhong-1600.json';
import senior from '../data/gaokao.json';
import type { ExamLevel, WordEntry } from '../types';

const juniorWords = new Set(junior.wordIds);
const schoolWords = new Set([...junior.wordIds, ...senior.wordIds]);

export function bookExamples(entry: WordEntry, level: ExamLevel) {
  const prepared = entry.examplesByLevel?.[level];
  if (prepared?.length) return prepared;
  const available = entry.examplesOriginal?.length
    ? [...entry.examples, ...entry.examplesOriginal.filter((row) => !entry.examples.some((current) => row.en === current.en))]
    : entry.examples;
  if (available.length < 2) return available;
  const familiar = level === 'junior' ? juniorWords : schoolWords;
  const ideal = { junior: 7, senior: 11, cet4: 15, cet6: 18, kaoyan: 19, ielts: 20, toefl: 21, tem8: 23 }[level];
  const rank = (sentence: string) => {
    const tokens = sentence.toLowerCase().match(/[a-z]+/g) ?? [];
    const unfamiliar = tokens.filter((word) => !familiar.has(word) && word !== entry.word).length;
    return Math.abs(tokens.length - ideal) + unfamiliar * (level === 'junior' ? 3 : 0.6);
  };
  return available.map((row) => ({ row, score: rank(row.en) }))
    .sort((a, b) => a.score - b.score).slice(0, 2).map(({ row }) => row);
}
