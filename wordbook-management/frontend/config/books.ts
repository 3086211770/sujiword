import chuzhongJson from '../data/chuzhong-1600.json';
import gaokaoJson from '../data/gaokao.json';
import type { VocabBook, VocabEntry } from '../domain/vocab/types';

/**
 * 内置词书与词条总表。
 *
 * ## 两条从旧版学来的做法
 *
 * 1. **词条只存一份**。两本内置词书有 1592 个词重合，早期是各存一份
 *    （包里打了两遍）。现在 `entries.json` 是总表，词书只记 `wordIds`，
 *    运行时按 id 填回来。
 * 2. **词书 JSON 里的 `entries` 是空的**。谁要是照着词书 JSON 读词条，
 *    拿到的是本空书 —— 必须走总表。这一点在旧版的验收脚本里踩过，
 *    所以这里把它收成一个函数，不给别人读错的机会。
 */

function entriesIndex(): Record<string, VocabEntry> {
  // 首页只需要词书标题和词 id，等进学习页再载入完整释义和例句。
  return require('../data/entries.json') as Record<string, VocabEntry>;
}

/** 按 wordIds 把词条填回词书 */
function hydrate(raw: unknown): VocabBook {
  const b = raw as unknown as VocabBook & { __entriesFromIndex?: boolean };
  let entries: VocabEntry[] | undefined;
  return {
    ...b,
    get entries() {
      const index = entriesIndex();
      return entries ??= (b.wordIds ?? []).map((id) => index[id]).filter((e): e is VocabEntry => Boolean(e));
    },
  };
}

/** 随包内置的词书（不可删） */
export const BUILTIN_BOOKS: VocabBook[] = [
  hydrate(chuzhongJson as unknown as VocabBook),
  hydrate(gaokaoJson as unknown as VocabBook),
];

export const BUILTIN_IDS: ReadonlySet<string> = new Set(BUILTIN_BOOKS.map((b) => b.id));

/** 错题本固定 id（它是一本真实的词书，存在词书库里） */
export const WRONG_BOOK_ID = 'wrong-book';

export const DEFAULT_BOOK_ID = BUILTIN_BOOKS[0]?.id ?? '';

/** 按 id 找词条（详情页、判分、队列生成都要用） */
export function entryOf(id: string): VocabEntry | undefined {
  return entriesIndex()[id];
}

/** 词条总表大小 —— 首页/关于页显示用，也是数据完整性的一条自检 */
export function entryCount(): number {
  return Object.keys(entriesIndex()).length;
}

/**
 * 全量词条。
 *
 * 建图要用全部词条，但 **app / features 不许直接 import data/**（分层检查管着）。
 * 所以从这里出 —— data 只由 config 读，对外给函数。
 */
export function allEntries(): VocabEntry[] {
  return Object.values(entriesIndex());
}
