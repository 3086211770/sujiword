import { progressRepo } from './container';
import { endOfDay } from '../domain/scheduling';
import { dayKey } from '../domain/shared/day';
import type { VocabBook, WordProgress } from '../domain/vocab/types';

/**
 * 词书的学习情况。
 *
 * 全部从进度表算出来，**不另存一份计数** ——
 * 另存计数就必须在每次作答之后同步更新它，一旦漏掉一处，
 * 界面上的数字就和真实进度对不上了。而且旧版正是这么错的：
 * 首页显示的数字和实际背过的词对不上，用户报过好几次。
 *
 * 从真数据现算是慢一点，但**永远不会不一致**。
 */
export interface BookStats {
  total: number;
  /** 学过的（作答过至少一次） */
  learned: number;
  /** 今天到期的 */
  due: number;
}

export function statsFrom(wordIds: readonly string[], progresses: Record<string, WordProgress>): BookStats {
  const end = endOfDay(dayKey(Date.now()));
  let learned = 0;
  let due = 0;

  for (const id of wordIds) {
    const p = progresses[id];
    if (!p || p.repetitions === 0) continue;
    learned += 1;
    if (p.nextReviewAt <= end) due += 1;
  }

  return { total: wordIds.length, learned, due };
}

/**
 * 读一本书的情况。
 *
 * **读失败不抛** —— 词书库是浏览用的页面，某本书的进度读不出来
 * （或者格式坏了、被隔离了）不该让整页打不开。
 * SafeStore 那边已经保证了"坏值回默认值"，这里只需要兜住异常。
 */
export async function bookStats(book: VocabBook): Promise<BookStats> {
  try {
    const map = await progressRepo.loadMap(book.id);
    return statsFrom(book.wordIds, map);
  } catch {
    return { total: book.wordIds.length, learned: 0, due: 0 };
  }
}
