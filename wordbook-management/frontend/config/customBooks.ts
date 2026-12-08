import { z } from 'zod';
import { createSafeStore } from '../domain/storage';
import type { KeyValueStore } from '../ports/storage';
import type { VocabBook, VocabEntry } from '../domain/vocab/types';
import { bookToTxt, nameFromFile, parseBookTxt, wordsToEntries } from '../domain/bookTxt';

/**
 * 用户自己的词书。
 *
 * ## 只存文本，不存解析后的词条
 *
 * 存一份词条就等于有**两份真相**：文本改了词条没改，或者反过来。
 * 只存原始文本，每次要用的时候现解析 —— 解析是纯函数、很快，
 * 而且**永远不会不一致**。
 *
 * 顺带的好处：导出时原样吐回去就行，不用重新渲染一遍 txt
 * （重新渲染会丢掉用户手写的排版和注释）。
 */

const CustomBookSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** 原始 txt 文本 —— 唯一真相 */
  text: z.string(),
  createdAt: z.number().finite(),
  groups: z.array(z.object({
    name: z.string(), wordIds: z.array(z.string()), unit: z.string().optional(), page: z.number().int().positive().optional(),
  })).optional(),
});

const LibrarySchema = z.object({
  books: z.array(CustomBookSchema),
});

export type CustomBook = z.infer<typeof CustomBookSchema>;

export function validateLibrary(input: unknown): { books: CustomBook[] } | null {
  const r = LibrarySchema.safeParse(input);
  return r.success ? r.data : null;
}

export const CUSTOM_KEY = 'mw.custombooks';

export interface CustomBookRepo {
  load(): Promise<CustomBook[]>;
  save(books: CustomBook[]): Promise<void>;
}

export function createCustomBookRepo(kv: KeyValueStore): CustomBookRepo {
  const store = createSafeStore(kv, { allowBare: false });
  return {
    async load() {
      const got = await store.read(CUSTOM_KEY, validateLibrary, { books: [] });
      return got.books;
    },
    save: (books) => store.write(CUSTOM_KEY, { books }),
  };
}

/**
 * 从导入的文本造一本词书。
 *
 * **解析失败返回 null**，不抛 —— 用户选了个不相干的文件是常事，
 * 该给一句"这个文件里没找到词"，而不是让界面崩。
 */
/**
 * 从解析结果里取词条。
 *
 * 解析结果是个**联合类型**：完整格式带 @@entries@@，
 * 而一句一个词的简表只有 @@words@@ —— 两种都要认，
 * 因为用户手写的词表多半是后者（一行一个词，没有释义）。
 */
function entriesOf(parsed: ReturnType<typeof parseBookTxt>): VocabEntry[] {
  if (!parsed) return [];
  if ('entries' in parsed) return parsed.entries;
  return wordsToEntries(parsed.words);
}

export function bookFromText(fileName: string, text: string, now: number): CustomBook | null {
  const parsed = parseBookTxt(text);
  if (entriesOf(parsed).length === 0) return null;

  return {
    // 用时间戳当 id：同一本书导入两次应该是两本（用户可能想改一本留一本），
    // 而不是互相覆盖
    id: 'custom-' + now,
    name: parsed.name || nameFromFile(fileName) || '导入的词书',
    text,
    createdAt: now,
  };
}

/** 把自定义词书解析成可用的 VocabBook（每次现解析） */
export function hydrateCustom(book: CustomBook): VocabBook | null {
  const parsed = parseBookTxt(book.text, book.name);
  const entries = entriesOf(parsed);
  if (entries.length === 0) return null;
  return {
    id: book.id,
    name: book.name,
    description: entries.length + ' 词',
    level: parsed.kind === 'full' ? parsed.level : 'junior',
    source: 'ai',
    createdAt: book.createdAt,
    groups: book.groups,
    wordIds: entries.map((e) => e.id),
    entries,
  };
}

/** 导出成一本书的 txt（原样吐回） */
export function exportText(book: VocabBook, rawText?: string): string {
  if (rawText) return rawText;
  return bookToTxt(book);
}
