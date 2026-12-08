/** 词书仓库：内置 + AI 导入 + 用户自建 + 临时词书（内存，用完即清） */
import { create } from 'zustand';
import type { BookGroup, WordBook, WordEntry } from '../types';
import * as repo from '../core/storage';
import { addMissingExamples, correctBookEntries, correctEntry, restoreBookFields } from '../core/entryCorrections';
import builtin from '../data/chuzhong-1600.json';
import gaokao from '../data/gaokao.json';
import entryIndexJson from '../data/entries.json';
import { useSettings } from './settingsStore';
import { advanceReflow, initReflow } from '../core/reflow';
import { hasOfficialAudioUpdate, installOfficialBook, isOfficialBook, loadOfficialBooks, removeOfficialBook, type BookTransfer, type OfficialBookId } from '../services/officialBooks';
import { installExtraBook, isExtraBook, loadExtraBooks, removeExtraBook, type ExtraBook } from '../services/officialBooks';

/**
 * 词条总表：id → 词条。
 *
 * 两本内置词书有 1592 个词是重合的，原来同一份词条各存了一遍、也就各打了一份进包里。
 * 现在词条只留这一份，词书那边只记「我包含哪些词」（wordIds）。
 */
const ENTRY_INDEX = entryIndexJson as unknown as Record<string, WordEntry>;

/**
 * 把词条按 wordIds 填回词书。
 * 数据文件中 `entries` 是空的，真正的词条一律从总表取 —— 这样两本书共用同一份。
 */
function hydrate(book: WordBook): WordBook {
  const entries = (book.wordIds ?? []).map((id) => ENTRY_INDEX[id]).filter(Boolean);
  return { ...book, entries };
}

const BUILTIN = hydrate(builtin as unknown as WordBook);
const GAOKAO = hydrate(gaokao as unknown as WordBook);
const REMOVED_BUILTIN_ID = 'zhongkao-2400';

export const BUILTIN_BOOKS: WordBook[] = [BUILTIN, GAOKAO];
const BUILTIN_IDS = new Set(BUILTIN_BOOKS.map((b) => b.id));

/** 错题本的固定 id（它不落盘，是每次实时拼出来的） */
export const WRONG_BOOK_ID = 'wrong-book';

export const canImportInto = (book: WordBook) => !BUILTIN_IDS.has(book.id) && !isOfficialBook(book.id) && !isExtraBook(book.id) && !book.ephemeral && book.id !== WRONG_BOOK_ID;

/**
 * 内置词书的词条索引（按 id）。
 *
 * 加词时拿它做**本地优先**：用户加进来的词如果内置词书里本来就有，
 * 就直接用那份完整词条（音标、释义、词根词缀、例句、形近词、考点都在），
 * 而不是留一个光有拼写的占位条目。好处是加完立刻能好好背：
 *   · 不联网、不调 AI 也有完整内容
 *   · 内置音频里本来就有这些词的发音文件，离线也有声音
 */
const BUILTIN_INDEX = new Map(Object.entries(ENTRY_INDEX));
const BUILTIN_CANDIDATES = [...BUILTIN_INDEX.values()];
export const choiceCatalog = () => BUILTIN_CANDIDATES;

/**
 * 本地已有的完整词条（内置 + 用户自己所有词书），按词 id 建索引。
 *
 * 为什么要跨「所有」词书找：用户导入 100 个词，里面可能有 80 个他早就背过、
 * 词条也早就生成了。不去查一遍就统统发给 AI 重造——又慢又费钱，
 * 而且同一个词在不同词书里释义还可能对不上。
 *
 * 用户词书会变，所以带缓存：变了就重建，没变就直接用。
 */
let localIndexCache: { books: WordBook[]; overrides: Record<string, WordEntry>; index: Map<string, WordEntry> } | null = null;

function mergeEntryOverride(existing: WordEntry, override: WordEntry): WordEntry {
  override = correctEntry(override);
  return existing.sourceNote ? { ...override, sourceNote: existing.sourceNote } : override;
}

function applyEntryOverrides(book: WordBook, overrides: Record<string, WordEntry>): WordBook {
  if (!Object.keys(overrides).length) return book;
  let changed = false;
  const entries = book.entries.map((entry) => {
    const hit = overrides[entry.id];
    if (!hit) return entry;
    changed = true;
    return mergeEntryOverride(entry, hit);
  });
  return changed ? { ...book, entries } : book;
}

function localEntryIndex(): Map<string, WordEntry> {
  const { books, overrides } = useBooks.getState();
  // 补全或覆盖词条时会更新引用，按词书与覆盖表引用判断索引是否过期。
  if (localIndexCache?.books === books && localIndexCache?.overrides === overrides) return localIndexCache.index;

  const index = new Map<string, WordEntry>(BUILTIN_INDEX);
  for (const b of books) {
    for (const e of b.entries) {
      // 内置的那份更全，别被用户词书里的占位条目盖掉
      const old = index.get(e.id);
      if (!old || isPlaceholderEntry(old)) index.set(e.id, e);
    }
  }
  for (const [id, entry] of Object.entries(overrides)) {
    index.set(id, correctEntry(entry));
  }
  localIndexCache = { books, overrides, index };
  return index;
}

/** 只有壳、还没内容的条目（「(待生成释义)」那种） */
function isPlaceholderEntry(e: WordEntry): boolean {
  const first = e.senses?.[0];
  return !first?.meaning || first.meaning === '(待生成释义)';
}

/**
 * 找这个词现成的完整词条。找不到返回 undefined（调用方再决定要不要问 AI）。
 * 导入、加词都该先来这儿问一声——**本地有就绝不再生成一遍**。
 */
export function findLocalEntry(id: string): WordEntry | undefined {
  const hit = localEntryIndex().get(id);
  return hit && !isPlaceholderEntry(hit) ? hit : undefined;
}

interface BookState {
  books: WordBook[];
  groups: BookGroup[];
  overrides: Record<string, WordEntry>;
  /** 临时词书：只活在内存里，不进词书库、不落盘 */
  ephemeral: WordBook | null;
  loaded: boolean;
  bookTransfer: BookTransfer | null;
  downloadBook: (id: OfficialBookId) => Promise<boolean>;
  downloadExtraBook: (spec: ExtraBook, update: (ratio: number) => void) => Promise<void>;
  load: () => Promise<void>;
  current: () => WordBook;
  setCurrent: (id: string) => void;
  setEphemeral: (book: WordBook | null) => void;
  clearEphemeral: () => void;
  /** 新增或更新一本词书（id 相同则覆盖） */
  save: (book: WordBook) => Promise<void>;
  /** 覆盖本地词条（跨内置、已下载和自建词书持久化生效） */
  overrideEntry: (entry: WordEntry) => Promise<WordEntry>;
  remove: (id: string) => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
  moveToGroup: (id: string, groupId: string | null) => Promise<void>;

  /** 手动加词跳过重复项；导入时也会补齐已有词条的例句。返回新增或补齐的词数。 */
  addEntries: (bookId: string, entries: WordEntry[], imported?: { groups?: WordBook['groups'] }) => Promise<number>;
  /** 从词书里移掉一个词。词书里没有它就什么都不做 */
  removeEntry: (bookId: string, wordId: string) => Promise<void>;
  /** 答错时把词收进错题本（已经在里面、或用户手动删过的，跳过） */
  collectWrong: (entry: WordEntry) => Promise<void>;
  /** 手动把词加进错题本（背词页那颗按钮 / 长按菜单）。返回是否真的加进去了 */
  addToWrongBook: (entry: WordEntry) => Promise<boolean>;
  /** 在错题本里重刷到某个词了，记一笔——红标靠它消失 */
  markWrongRedone: (wordId: string) => Promise<void>;
  finishWrongWord: (entry: WordEntry, targetBookId: string | null) => Promise<void>;
  /** 更新错词的回流进度（连对计数、下次回来的时间） */
  bumpWrongReflow: (wordId: string, correct: boolean) => Promise<void>;

  createGroup: (name: string) => Promise<BookGroup>;
  renameGroup: (id: string, name: string) => Promise<void>;
  deleteGroup: (id: string) => Promise<void>;
}

// 同一次作答会更新待重刷标记和回流，两笔都要基于上一笔落盘后的词书。
let wrongWrites = Promise.resolve();
let entryWrites = Promise.resolve(0);
function writeWrong(task: () => Promise<void>): Promise<void> {
  const pending = wrongWrites.then(task);
  wrongWrites = pending.catch(() => undefined);
  return pending;
}

function withPersonalWords(book: WordBook, additions: WordEntry[]): WordBook {
  if (!additions.length) return book;
  const ids = new Set(book.wordIds);
  const entries = [...book.entries, ...additions.filter((entry) => !ids.has(entry.id)).map(correctEntry)];
  return { ...book, entries, wordIds: entries.map((entry) => entry.id) };
}

export const useBooks = create<BookState>((set, get) => ({
  books: BUILTIN_BOOKS,
  groups: [],
  overrides: {},
  ephemeral: null,
  loaded: false,
  bookTransfer: null,

  load: async () => {
    const [list, groups, official, more, overrides] = await Promise.all([
      repo.listBooks(),
      repo.listGroups(),
      loadOfficialBooks(),
      loadExtraBooks(),
      repo.getEntryOverrides(),
    ]);
    const settings = useSettings.getState();
    if (settings.currentBookId === REMOVED_BUILTIN_ID) settings.update({ currentBookId: BUILTIN.id });
    // 本地词条总表能恢复旧导入缺失的例句，离线打开旧词书也能看到；最后叠加本地覆盖。
    const imported = list.filter((b) => !BUILTIN_IDS.has(b.id) && b.id !== REMOVED_BUILTIN_ID)
      .map((book) => applyEntryOverrides(restoreBookFields(correctBookEntries(book), BUILTIN_INDEX), overrides));
    const catalog = await Promise.all([...BUILTIN_BOOKS, ...[...official, ...more].map(correctBookEntries)].map(async (book) =>
      applyEntryOverrides(withPersonalWords(book, await repo.getPersonalWords(book.id)), overrides)));
    set({ books: [...catalog, ...imported], groups, overrides, loaded: true });
  },

  downloadExtraBook: async (spec, update) => {
    const book = await installExtraBook(spec, update);
    const merged = applyEntryOverrides(
      withPersonalWords(correctBookEntries(book), await repo.getPersonalWords(book.id)),
      get().overrides,
    );
    set((s) => ({ books: [...s.books.filter((candidate) => candidate.id !== book.id), merged] }));
  },

  downloadBook: async (id) => {
    if (get().bookTransfer || (get().books.some((book) => book.id === id) && !hasOfficialAudioUpdate(id))) return false;
    set({ bookTransfer: { id, ratio: 0, installing: false } });
    try {
      const book = await installOfficialBook(id, (bookTransfer) => set({ bookTransfer }));
      const merged = applyEntryOverrides(
        withPersonalWords(correctBookEntries(book), await repo.getPersonalWords(book.id)),
        get().overrides,
      );
      set((s) => ({ books: [...s.books.filter((item) => item.id !== id), merged] }));
      return true;
    } finally {
      set({ bookTransfer: null });
    }
  },

  current: () => selectedBook(get(), useSettings.getState().currentBookId),

  setCurrent: (id) => {
    set({ ephemeral: null });
    useSettings.getState().update({ currentBookId: id });
  },

  setEphemeral: (book) => set((s) => ({ ephemeral: book ? applyEntryOverrides(correctBookEntries(book), s.overrides) : null })),
  clearEphemeral: () => set({ ephemeral: null }),

  save: async (book) => {
    if (isOfficialBook(book.id) || isExtraBook(book.id)) return;
    const corrected = applyEntryOverrides(restoreBookFields(correctBookEntries(book), BUILTIN_INDEX), get().overrides);
    await repo.putBook(corrected);
    set((s) => ({ books: [...s.books.filter((b) => b.id !== book.id), corrected] }));
  },

  overrideEntry: async (entry) => {
    const id = entry.id.trim().toLowerCase();
    const cleaned = correctEntry({ ...entry, id, word: entry.word.trim().toLowerCase() });
    const { sourceNote: _ignored, ...rest } = cleaned;
    const storedOverride = rest as WordEntry;
    const overrides = await repo.putEntryOverride(storedOverride);
    const writableUpdates: WordBook[] = [];
    set((state) => {
      const books = state.books.map((book) => {
        const updated = applyEntryOverrides(book, { [cleaned.id]: storedOverride });
        if (updated !== book && !BUILTIN_IDS.has(book.id) && !isOfficialBook(book.id) && !isExtraBook(book.id) && !book.ephemeral) {
          writableUpdates.push(updated);
        }
        return updated;
      });
      const ephemeral = state.ephemeral ? applyEntryOverrides(state.ephemeral, { [cleaned.id]: storedOverride }) : null;
      localIndexCache = null;
      return { books, overrides, ephemeral };
    });
    for (const updated of writableUpdates) {
      await repo.putBook(updated);
    }
    return cleaned;
  },

  remove: async (id) => {
    if (BUILTIN_IDS.has(id)) return; // 内置词书不可删
    if (isOfficialBook(id)) {
      if (get().bookTransfer?.id === id) throw new Error('词书正在下载');
      removeOfficialBook(id);
    }
    else if (isExtraBook(id)) removeExtraBook(id);
    else await repo.deleteBook(id);
    const list = get().books.filter((b) => b.id !== id);
    set({ books: list });
    if (useSettings.getState().currentBookId === id) {
      useSettings.getState().update({ currentBookId: list[0]?.id ?? BUILTIN.id });
    }
  },

  rename: async (id, name) => {
    const book = get().books.find((b) => b.id === id);
    if (!book) return;
    await get().save({ ...book, name });
  },

  moveToGroup: async (id, groupId) => {
    const book = get().books.find((b) => b.id === id);
    if (!book) return;
    await get().save({ ...book, groupId });
  },

  /**
   * 答完一个错题本里的词之后，更新它的回流进度。
   *
   * 连对够了就不再自动回来（红标同步消失）；答错就清零、明天再来。
   */
  bumpWrongReflow: (wordId, correct) => writeWrong(async () => {
    const book = get().books.find((b) => b.id === WRONG_BOOK_ID);
    if (!book?.wrongMeta) return;
    // 不在错题本里的词别管 —— 一天答几百个词，没必要都给它们建回流记录
    if (!book.entries.some((e) => e.id === wordId)) return;
    const meta = book.wrongMeta;
    const next = advanceReflow(meta.reflow?.[wordId], correct, Date.now());
    await get().save({
      ...book,
      wrongMeta: { ...meta, reflow: { ...(meta.reflow ?? {}), [wordId]: next } },
    });
  }),

  markWrongRedone: (wordId) => writeWrong(async () => {
    const book = get().books.find((b) => b.id === WRONG_BOOK_ID);
    if (!book?.wrongMeta) return;
    await get().save({
      ...book,
      wrongMeta: {
        ...book.wrongMeta,
        redoneAt: { ...(book.wrongMeta.redoneAt ?? {}), [wordId]: Math.max(Date.now(), book.wrongMeta.addedAt[wordId] ?? 0) },
      },
    });
  }),

  finishWrongWord: (entry, targetBookId) => writeWrong(async () => {
    if (targetBookId === WRONG_BOOK_ID) return;
    if (targetBookId) {
      const target = get().books.find((book) => book.id === targetBookId);
      if (!target) return;
      if (!target.wordIds.includes(entry.id)) {
        await get().addEntries(targetBookId, [entry]);
        if (!get().books.find((book) => book.id === targetBookId)?.wordIds.includes(entry.id)) return;
      }
    }
    await get().removeEntry(WRONG_BOOK_ID, entry.id);
  }),

  addEntries: (bookId, incoming, imported) => {
    const pending = entryWrites.then(async () => {
    const book = get().books.find((b) => b.id === bookId);
    if (!book || (imported && !canImportInto(book))) return 0;
    const entries = [...book.entries];
    const positions = new Map(entries.map((entry, i) => [entry.id.trim().toLowerCase(), i]));
    const touched = new Set<string>();
    const fresh: WordEntry[] = [];
    for (const entry of incoming) {
      const id = entry.id.trim().toLowerCase();
      if (!id) continue;
      const index = positions.get(id);
      if (index !== undefined) {
        if (imported) {
          const updated = addMissingExamples(entries[index], { ...entry, id: entries[index].id });
          if (updated !== entries[index]) {
            entries[index] = updated;
            touched.add(id);
          }
        }
        continue;
      }
      // 导入已经过校对，保留生成的内容；手动加单词仍复用内置词条。
      const added = (!imported && BUILTIN_INDEX.get(id)) || correctEntry({ ...entry, id });
      positions.set(id, entries.length);
      entries.push(added);
      fresh.push(added);
      touched.add(id);
    }
    if (!touched.size) return 0;
    const patch: Partial<WordBook> = { entries, wordIds: entries.map((e) => e.id) };
    if (imported?.groups?.length) {
      const ids = new Map(entries.map((entry) => [entry.id.toLowerCase(), entry.id]));
      const groups = new Map((book.groups ?? []).map((group) => [group.name, new Set(group.wordIds)]));
      for (const group of imported.groups) {
        const members = groups.get(group.name) ?? new Set<string>();
        for (const id of group.wordIds) {
          const stored = ids.get(id.toLowerCase());
          if (stored) members.add(stored);
        }
        if (members.size) groups.set(group.name, members);
      }
      patch.groups = [...groups].map(([name, wordIds]) => ({ name, wordIds: [...wordIds] }));
    }
    // 错题本：手动加回来的词，从「别再自动收」名单里划掉
    if (bookId === WRONG_BOOK_ID && book.wrongMeta?.removed?.length) {
      const addIds = new Set(fresh.map((e) => e.id));
      patch.wrongMeta = {
        ...book.wrongMeta,
        removed: book.wrongMeta.removed.filter((id) => !addIds.has(id)),
      };
    }
    if (BUILTIN_IDS.has(bookId) || isOfficialBook(bookId) || isExtraBook(bookId)) {
      // 个人追加与发行词库分开落盘，下载新版词书时才不会覆盖。
      const additions = await repo.getPersonalWords(bookId);
      await repo.putPersonalWords(bookId, [...additions.filter((entry) => !touched.has(entry.id)), ...fresh]);
      set((s) => ({ books: s.books.map((b) => b.id === bookId ? { ...b, ...patch } : b) }));
    } else {
      await get().save({ ...book, ...patch });
    }
    return touched.size;
    });
    entryWrites = pending.catch(() => 0);
    return pending;
  },

  removeEntry: async (bookId, wordId) => {
    const book = get().books.find((b) => b.id === bookId);
    if (!book || BUILTIN_IDS.has(bookId)) return;
    const entries = book.entries.filter((e) => e.id !== wordId);
    if (entries.length === book.entries.length) return; // 本来就没有

    const patch: Partial<WordBook> = { entries, wordIds: entries.map((e) => e.id) };
    // 错题本：手动删掉的要记一笔，否则下次再答错又被自动收回来，用户会觉得删不掉
    if (bookId === WRONG_BOOK_ID) {
      const meta = book.wrongMeta ?? { addedAt: {} };
      patch.wrongMeta = { ...meta, removed: [...(meta.removed ?? []), wordId] };
    }
    await get().save({ ...book, ...patch });
  },

  /**
   * 手动把词加进错题本（背词页那颗按钮、长按菜单里选词书）。
   *
   * 跟 collectWrong 的区别：**不看 `removed` 黑名单**。
   * 那份名单是防「答错自动收」把用户手动删掉的词又塞回来；
   * 用户自己动手加，当然要加进去（addEntries 顺手会把它从名单里划掉）。
   */
  addToWrongBook: async (entry) => {
    const book = get().books.find((b) => b.id === WRONG_BOOK_ID);
    if (book) {
      if (book.entries.some((e) => e.id === entry.id)) return false;
      const n = await get().addEntries(WRONG_BOOK_ID, [entry]);
      return n > 0;
    }
    // 还没有错题本：现在建一本（跟「第一道错题」的建法一致）
    const now = Date.now();
    await get().save({
      id: WRONG_BOOK_ID,
      name: '错题本',
      description: '',
      level: useSettings.getState().studyLevel,
      source: 'ai',
      createdAt: now,
      wordIds: [entry.id],
      entries: [entry],
      wrongMeta: { addedAt: { [entry.id]: now } },
    });
    return true;
  },

  collectWrong: (entry) => writeWrong(async () => {
    const book = get().books.find((b) => b.id === WRONG_BOOK_ID);
    const meta = book?.wrongMeta ?? { addedAt: {} };

    // 用户手动删过的，别再自动收回来
    if (meta.removed?.includes(entry.id)) return;
    const exists = book?.entries.some((e) => e.id === entry.id);
    const now = Math.max(Date.now(), (meta.redoneAt?.[entry.id] ?? 0) + 1);
    const addedAt = { ...meta.addedAt, [entry.id]: now };
    // 进错题本后**第二天**先回来看一眼（错词回流的第一站）
    const reflow = { ...(meta.reflow ?? {}), [entry.id]: initReflow(now) };

    if (book) {
      const entries = exists ? book.entries : [...book.entries, entry];
      await get().save({
        ...book,
        entries,
        wordIds: entries.map((e) => e.id),
        wrongMeta: { ...meta, addedAt, reflow },
      });
      return;
    }

    // 还没有错题本：第一道错题就把它建出来
    await get().save({
      id: WRONG_BOOK_ID,
      name: '错题本',
      description: '',
      level: useSettings.getState().studyLevel,
      // 用 'ai' 而不是 'builtin'：这样它跟自建词书一样可以手动加词删词
      source: 'ai',
      createdAt: now,
      wordIds: [entry.id],
      entries: [entry],
      wrongMeta: { addedAt, reflow },
    });
  }),

  createGroup: async (name) => {
    const group: BookGroup = { id: `grp-${Date.now()}`, name: name.trim() || '新分组', createdAt: Date.now() };
    set((s) => ({ groups: [...s.groups, group] }));
    await repo.putGroup(group);
    return group;
  },

  renameGroup: async (id, name) => {
    const g = get().groups.find((x) => x.id === id);
    if (!g) return;
    const next = { ...g, name };
    set((s) => ({ groups: s.groups.map((x) => (x.id === id ? next : x)) }));
    await repo.putGroup(next);
  },

  deleteGroup: async (id) => {
    await repo.deleteGroup(id);
    set((s) => ({
      groups: s.groups.filter((g) => g.id !== id),
      books: s.books.map((b) => (b.groupId === id ? { ...b, groupId: null } : b)),
    }));
  },
}));

function selectedBook(state: Pick<BookState, 'books' | 'ephemeral'>, id: string): WordBook {
  return state.ephemeral ?? state.books.find((book) => book.id === id) ?? state.books[0] ?? BUILTIN;
}

export function useCurrentBook(): WordBook {
  const id = useSettings((state) => state.currentBookId);
  return useBooks((state) => selectedBook(state, id));
}
