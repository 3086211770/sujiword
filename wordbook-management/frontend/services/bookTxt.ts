/**
 * 词书 txt 的文件读写层。
 * 编解码逻辑在 `src/core/bookTxt.ts`（纯函数，可离线测）；
 * 这里只负责「选文件、读文本、写文件、唤起分享」这些要碰系统能力的部分。
 */
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { bookToTxt } from '../core/bookTxt';
import type { WordBook } from '../types';

export { bookToTxt, nameFromFile, parseBookTxt, wordsToEntries, MAGIC } from '../core/bookTxt';
export type { ParsedBook } from '../core/bookTxt';

/** 导出并唤起系统分享面板（存到文件 / 发微信 / 发邮件都行） */
export async function exportBook(book: WordBook): Promise<{ ok: boolean; message: string; uri?: string }> {
  const safe = (book.name || '词书').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
  const name = `${safe}-${book.entries.length}词.txt`;
  try {
    const dir = `${FileSystem.cacheDirectory}export`;
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
    const uri = `${dir}/${name}`;
    await FileSystem.writeAsStringAsync(uri, bookToTxt(book), { encoding: FileSystem.EncodingType.UTF8 });

    const canShare = await Sharing.isAvailableAsync();
    if (!canShare) return { ok: true, message: `已导出到 ${uri}`, uri };
    await Sharing.shareAsync(uri, {
      mimeType: 'text/plain',
      dialogTitle: `导出「${book.name}」`,
      UTI: 'public.plain-text',
    });
    return { ok: true, message: `已导出 ${book.entries.length} 词`, uri };
  } catch (e) {
    return { ok: false, message: `导出失败：${(e as Error).message}` };
  }
}

/** 选择并读取一个 txt 文件 */
export async function pickTxt(): Promise<{ name: string; text: string } | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: ['text/plain', 'text/markdown', 'application/octet-stream', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  const text = await FileSystem.readAsStringAsync(a.uri, { encoding: FileSystem.EncodingType.UTF8 });
  return { name: a.name ?? '导入的词书', text };
}
