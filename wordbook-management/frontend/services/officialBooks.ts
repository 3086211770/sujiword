import { Directory, File, Paths } from 'expo-file-system';
import { deleteAsync, getInfoAsync, moveAsync } from 'expo-file-system/legacy';
import { Unzip, UnzipInflate } from 'fflate';
import { testResourcesUrl } from '../config/internalTest';
import entryIndex from '../data/entries.json';
import catalog from '../data/cetCatalog.json';
import type { WordBook, WordEntry } from '../types';
import { downloadFile } from './downloadFile';

export const OFFICIAL_BOOKS = [
  { id: 'cet4', name: '四级词汇', ...catalog.cet4 },
  { id: 'cet6', name: '六级词汇', ...catalog.cet6 },
] as const;
export type OfficialBookId = (typeof OFFICIAL_BOOKS)[number]['id'];
type BookSpec = (typeof OFFICIAL_BOOKS)[number];
export type BookTransfer = { id: OfficialBookId; ratio: number; installing: boolean };

const endpoint = process.env.EXPO_PUBLIC_OFFICIAL_BOOKS_URL ?? 'https://books.example.com/suji/books/';
const extrasEndpoint = testResourcesUrl && `${testResourcesUrl}/books`;
const extraNames = { ky: '考研词汇', ielts: '雅思词汇', toefl: '托福词汇', tem4: '专四常见搭配',
  tem8: '专八常见搭配', news: '高频外刊词汇' } as const;
export type ExtraBookId = keyof typeof extraNames;
export type ExtraBook = { id: ExtraBookId; name: string; count: number; size: number; md5: string };
export const isExtraBook = (id: string) => Object.hasOwn(extraNames, id);
const extraRoot = () => new Directory(Paths.document, 'extra-books-v1');
const packVersion = 2;
const installed = new Map<OfficialBookId, number>();
const index = entryIndex as unknown as Record<string, WordEntry>;
const spelling = /^[a-z]+(?:[- .'\/][a-z]+)*\.?$/i;
const metaFiles = ['book.json', 'LICENSE.txt', 'NOTICE.md'] as const;
const root = (version = packVersion) => new Directory(Paths.document, `official-books-v${version}`);

export function isOfficialBook(id: string): id is OfficialBookId {
  return OFFICIAL_BOOKS.some((book) => book.id === id);
}

export function hasOfficialAudioUpdate(id: string): boolean {
  return isOfficialBook(id) && installed.get(id) === 1;
}

function audioName(id: string): string {
  return [...id].map((char) => char.charCodeAt(0).toString(16)).join('') + '.mp3';
}

function parseBook(spec: { id: string; name: string; count: number }, raw: string): WordBook {
  const data: unknown = JSON.parse(raw);
  if (!Array.isArray(data) || data.length !== spec.count) throw new Error('词书词条数量不符');
  const ids = new Set<string>();
  const entries = data.map((row): WordEntry => {
    if (!Array.isArray(row) || row.length !== 3) throw new Error('词条格式有误');
    const [word, phonetic, translations] = row as [unknown, unknown, unknown];
    if (typeof word !== 'string' || word.length > 80 || !spelling.test(word) || typeof phonetic !== 'string' ||
        !Array.isArray(translations) || !translations.length || translations.some((meaning) => typeof meaning !== 'string' || !meaning.trim())) {
      throw new Error('词条内容有误');
    }
    const id = word.toLowerCase();
    if (ids.has(id)) throw new Error('词书包含重复单词');
    ids.add(id);
    const original = index[id];
    const parsedSenses = (translations as string[]).map((text) => {
      const match = /^([a-z]+\.)\s+(.+)$/is.exec(text);
      return match ? { pos: match[1], meaning: match[2] } : { pos: '', meaning: text };
    });
    const isPlaceholderSenses = parsedSenses.every((s) => !s.meaning.trim() || s.meaning.includes('待生成'));
    const hasValidOriginalSenses = !!original?.senses?.some((s) => !!s.meaning?.trim() && !s.meaning.includes('待生成'));
    const senses = isPlaceholderSenses && hasValidOriginalSenses ? original.senses : parsedSenses;
    const hasOriginalPhonetic = !!(original?.phonetic?.uk?.trim() || original?.phonetic?.us?.trim());
    return {
      ...(original ?? { examples: [], mnemonic: { tip: '' }, phrases: [], inflections: [], examPoints: [], distractors: [] }),
      id, word, senses,
      phonetic: hasOriginalPhonetic ? original.phonetic : { uk: phonetic, us: phonetic },
    };
  });
  const level = spec.id === 'cet4' || spec.id === 'cet6' || spec.id === 'tem8' ? spec.id : 'cet6';
  return { id: spec.id, name: spec.name, level, source: 'builtin', createdAt: 0,
    description: isExtraBook(spec.id) ? '扩展词书' : '大学英语词汇', wordIds: [...ids], entries };
}

function extraSpec(spec: ExtraBook): boolean {
  return !!spec && isExtraBook(spec.id) && spec.name === extraNames[spec.id] &&
    Number.isInteger(spec.count) && spec.count > 0 && spec.count <= 20000 &&
    Number.isInteger(spec.size) && spec.size > 0 && spec.size <= 8_000_000 && /^[0-9a-f]{32}$/.test(spec.md5);
}

export async function listExtraBooks(): Promise<ExtraBook[]> {
  if (!extrasEndpoint) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(extrasEndpoint + '/catalog.json', { signal: controller.signal });
    const data: unknown = response.ok ? await response.json() : null;
    return Array.isArray(data) ? data.filter(extraSpec).slice(0, 6) : [];
  } catch { return []; }
  finally { clearTimeout(timer); }
}

export async function loadExtraBooks(): Promise<WordBook[]> {
  const results = await Promise.all(Object.keys(extraNames).map(async (id) => {
    try {
      const raw = await new File(extraRoot(), id + '.json').text();
      const count = (JSON.parse(raw) as unknown[]).length;
      return parseBook({ id, name: extraNames[id as ExtraBookId], count }, raw);
    } catch { return null; }
  }));
  return results.filter((book): book is WordBook => book !== null);
}

export async function installExtraBook(spec: ExtraBook, report: (ratio: number) => void): Promise<WordBook> {
  if (!extrasEndpoint || !extraSpec(spec)) throw new Error('词书目录无效');
  const folder = extraRoot();
  folder.create({ intermediates: true, idempotent: true });
  const partial = new File(folder, spec.md5 + '.part');
  await downloadFile(extrasEndpoint + '/' + spec.id + '.json', partial, report, spec.size);
  const meta = await getInfoAsync(partial.uri, { md5: true });
  if (!meta.exists || meta.md5 !== spec.md5) {
    if (partial.exists) partial.delete();
    throw new Error('词书校验失败，请重试');
  }
  const book = parseBook(spec, await partial.text());
  const destination = new File(folder, spec.id + '.json');
  if (destination.exists) destination.delete();
  partial.move(destination);
  return book;
}

export function removeExtraBook(id: string) {
  if (!isExtraBook(id)) return;
  const book = new File(extraRoot(), id + '.json');
  if (book.exists) book.delete();
}

async function unpackBook(spec: BookSpec, archive: File, stage: Directory): Promise<WordBook> {
  const audio = new Directory(stage, 'audio');
  audio.create({ intermediates: true });
  const saved = new Set<string>();
  const unpack = new Unzip((entry) => {
    const name = entry.name;
    const isAudio = /^audio\/[a-f0-9]+\.mp3$/.test(name);
    const knownMeta = metaFiles.some((file) => file === name);
    const size = entry.originalSize ?? 0;
    if ((!isAudio && !knownMeta) || saved.has(name) || size <= 0 || size > (name === 'book.json' ? 4 * 1024 ** 2 : 100_000)) {
      throw new Error('下载文件内容不完整');
    }
    const content = new Uint8Array(size);
    let written = 0;
    entry.ondata = (error, bytes, final) => {
      if (error) throw error;
      if (written + bytes.length > size) throw new Error('解压大小不符');
      content.set(bytes, written);
      written += bytes.length;
      if (!final) return;
      if (written !== size) throw new Error('解压大小不符');
      (isAudio ? new File(audio, name.slice('audio/'.length)) : new File(stage, name)).write(content);
      saved.add(name);
    };
    entry.start();
  });
  unpack.register(UnzipInflate);
  const handle = archive.open();
  try {
    let remaining = archive.size;
    while (remaining > 0) {
      const bytes = handle.readBytes(Math.min(remaining, 512 * 1024));
      if (!bytes.length) throw new Error('无法读取下载文件');
      remaining -= bytes.length;
      unpack.push(bytes, !remaining);
      // 分批写小文件，安装词书时仍能离开页面。
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  } finally {
    handle.close();
  }
  if (!metaFiles.every((name) => saved.has(name))) throw new Error('下载文件内容不完整');
  const book = parseBook(spec, await new File(stage, 'book.json').text());
  if (book.wordIds.some((id) => !saved.has('audio/' + audioName(id)))) throw new Error('下载文件缺少离线发音');
  return book;
}

export async function loadOfficialBooks(): Promise<WordBook[]> {
  const books = await Promise.all(OFFICIAL_BOOKS.map(async (spec) => {
    for (const version of [packVersion, 1]) {
      try {
        const file = new File(root(version), spec.id, 'book.json');
        if (!file.exists) continue;
        const book = parseBook(spec, await file.text());
        installed.set(spec.id, version);
        return book;
      } catch {
        // 新包没有完整安装时保留旧版可用的发音。
      }
    }
    installed.delete(spec.id);
    return null;
  }));
  return books.filter((book): book is WordBook => book !== null);
}

export function officialAudioUri(word: string, preferred?: string): string | undefined {
  const id = word.toLowerCase();
  if (!spelling.test(id)) return;
  const specs = preferred && isOfficialBook(preferred) ? [preferred] : [...installed.keys()];
  const filename = audioName(id);
  for (const bookId of specs) {
    const version = installed.get(bookId);
    if (!version) continue;
    const file = new File(root(version), bookId, 'audio', filename);
    if (file.exists) return file.uri;
  }
}

export async function installOfficialBook(id: OfficialBookId, report: (value: BookTransfer) => void): Promise<WordBook> {
  const spec = OFFICIAL_BOOKS.find((book) => book.id === id);
  if (!spec) throw new Error('找不到这本词书');
  const parent = root();
  const stage = new Directory(parent, id + '.part');
  const destination = new Directory(parent, id);
  const archive = new File(parent, `${id}-${spec.md5}.zip.part`);
  try {
    parent.create({ intermediates: true, idempotent: true });
    if (stage.exists) stage.delete();
    await downloadFile(`${endpoint}${id}-v${packVersion}.zip`, archive, (ratio) => report({ id, ratio, installing: false }), spec.size);
    const info = await getInfoAsync(archive.uri, { md5: true });
    if (!info.exists || info.size !== spec.size || info.md5 !== spec.md5) {
      await deleteAsync(archive.uri, { idempotent: true });
      throw new Error('下载文件校验失败，请重试');
    }

    report({ id, ratio: 1, installing: true });
    const book = await unpackBook(spec, archive, stage);
    // 整包验证通过后再换成正式目录，重启也不会把半包当作已下载。
    if (destination.exists) destination.delete();
    await moveAsync({ from: stage.uri, to: destination.uri });
    installed.set(id, packVersion);
    const old = new Directory(root(1), id);
    await Promise.allSettled([archive.uri, old.uri].map((uri) => deleteAsync(uri, { idempotent: true })));
    return book;
  } finally {
    await deleteAsync(stage.uri, { idempotent: true }).catch(() => undefined);
  }
}

export function removeOfficialBook(id: OfficialBookId): void {
  for (const version of [packVersion, 1]) {
    const destination = new Directory(root(version), id);
    if (destination.exists) destination.delete();
  }
  installed.delete(id);
}
