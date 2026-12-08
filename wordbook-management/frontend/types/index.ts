/**
 * 全局数据模型（词书 / 词条 / 学习进度 / 打卡 / 设置）
 * 词书 JSON 与阶段 2 AI 生成数据共用本结构
 */

/** 学段（考法过滤维度） */
export type ExamLevel = 'junior' | 'senior' | 'cet4' | 'cet6' | 'kaoyan' | 'ielts' | 'toefl' | 'tem8';

/** 学段顺序：展示规则 = 当前学段 + 下一级 */
export const LEVEL_ORDER: ExamLevel[] = ['junior', 'senior', 'cet4', 'cet6', 'kaoyan', 'ielts', 'toefl', 'tem8'];

/** 学段中文名 */
export const LEVEL_NAMES: Record<ExamLevel, string> = {
  junior: '初中',
  senior: '高中',
  cet4: '四级',
  cet6: '六级',
  kaoyan: '考研',
  ielts: '雅思',
  toefl: '托福',
  tem8: '专八',
};

/** 词性标签 */
export type PosTag =
  | 'n.'
  | 'v.'
  | 'vt.'
  | 'vi.'
  | 'adj.'
  | 'adv.'
  | 'prep.'
  | 'conj.'
  | 'pron.'
  | 'num.'
  | 'art.'
  | 'int.';

/** 义项 */
export interface Sense {
  pos: PosTag | string;
  meaning: string;
}

/** 形近词干扰项：释义属于"长得像原词"的那个词 */
export interface LookAlike {
  word: string;
  pos: PosTag | string;
  meaning: string;
}

/** 例句（有趣、带高亮与翻译） */
export interface Example {
  en: string;
  zh: string;
  /**
   * 例句中要高亮的片段——目标词或其变形，必须能在 en 里原样匹配到。
   * 旧数据可能只有 cloze（挖空句），读取时会自动降级处理。
   */
  highlight: string;
  /** @deprecated 旧版挖空句，仅用于兼容历史数据 */
  cloze?: string;
}

/**
 * 常见不规则动词的过去式/过去分词。
 * 例句里经常用的是变形（`He blew out the candles.`），不做映射的话句子里高亮不出 `blow`。
 */
const IRREGULAR: Record<string, string[]> = {
  be: ['was', 'were', 'been', 'am', 'is', 'are'],
  beat: ['beat', 'beaten'],
  become: ['became', 'become'],
  begin: ['began', 'begun'],
  bite: ['bit', 'bitten'],
  blow: ['blew', 'blown'],
  break: ['broke', 'broken'],
  bring: ['brought'],
  build: ['built'],
  buy: ['bought'],
  catch: ['caught'],
  choose: ['chose', 'chosen'],
  come: ['came'],
  cost: ['cost'],
  cut: ['cut'],
  deal: ['dealt'],
  dig: ['dug'],
  do: ['did', 'done'],
  draw: ['drew', 'drawn'],
  drink: ['drank', 'drunk'],
  drive: ['drove', 'driven'],
  eat: ['ate', 'eaten'],
  fall: ['fell', 'fallen'],
  feed: ['fed'],
  feel: ['felt'],
  fight: ['fought'],
  find: ['found'],
  forbid: ['forbade', 'forbidden'],
  fly: ['flew', 'flown'],
  forget: ['forgot', 'forgotten'],
  forgive: ['forgave', 'forgiven'],
  freeze: ['froze', 'frozen'],
  get: ['got', 'gotten'],
  give: ['gave', 'given'],
  go: ['went', 'gone'],
  grow: ['grew', 'grown'],
  hang: ['hung', 'hanged'],
  have: ['had', 'has'],
  hear: ['heard'],
  hide: ['hid', 'hidden'],
  hit: ['hit'],
  hold: ['held'],
  hurt: ['hurt'],
  keep: ['kept'],
  know: ['knew', 'known'],
  lay: ['laid'],
  lead: ['led'],
  learn: ['learnt', 'learned'],
  leave: ['left'],
  lend: ['lent'],
  let: ['let'],
  lie: ['lay', 'lain'],
  light: ['lit'],
  lose: ['lost'],
  make: ['made'],
  mean: ['meant'],
  meet: ['met'],
  mistake: ['mistook', 'mistaken'],
  pay: ['paid'],
  put: ['put'],
  read: ['read'],
  rebuild: ['rebuilt'],
  ride: ['rode', 'ridden'],
  ring: ['rang', 'rung'],
  rise: ['rose', 'risen'],
  run: ['ran'],
  say: ['said'],
  see: ['saw', 'seen'],
  sell: ['sold'],
  send: ['sent'],
  set: ['set'],
  shake: ['shook', 'shaken'],
  shine: ['shone'],
  shoot: ['shot'],
  show: ['showed', 'shown'],
  shut: ['shut'],
  sing: ['sang', 'sung'],
  sit: ['sat'],
  sleep: ['slept'],
  smell: ['smelt', 'smelled'],
  speak: ['spoke', 'spoken'],
  speed: ['sped', 'speeded'],
  spell: ['spelt', 'spelled'],
  spend: ['spent'],
  spread: ['spread'],
  stand: ['stood'],
  steal: ['stole', 'stolen'],
  stick: ['stuck'],
  sweep: ['swept'],
  swim: ['swam', 'swum'],
  take: ['took', 'taken'],
  teach: ['taught'],
  tell: ['told'],
  think: ['thought'],
  throw: ['threw', 'thrown'],
  understand: ['understood'],
  wake: ['woke', 'woken'],
  wear: ['wore', 'worn'],
  win: ['won'],
  write: ['wrote', 'written'],
};

/**
 * 例句里用的是「同一个词的另一形态/拼法」但构词规则覆盖不到的，单独列出来。
 * 例：`globe` 的例句写的是 global、`programme` 的例句用了 AmE 的 program、
 * `towards` 的例句用了 toward、`cm` 的例句展开成了 centimeters。
 */
const ALT_FORMS: Record<string, string[]> = {
  programme: ['program'],
  towards: ['toward'],
  afterwards: ['afterward'],
  forwards: ['forward'],
  globe: ['global'],
  cm: ['centimeter', 'centimeters', 'centimetre', 'centimetres'],
};

/** 英式/美式拼写差异（例句里可能用的是另一种拼法） */
const SPELLING_VARIANTS: Record<string, string> = {
  our: 'or', // colour → color, favourite → favorite
  re: 'er', // centre → center, metre → meter
  ise: 'ize', // realise → realize
  ogue: 'og', // dialogue → dialog
  ae: 'e',
  oe: 'e',
};

/** 把一个词可能出现在例句里的形态都列出来 */
export function wordForms(word: string): string[] {
  const w = word.toLowerCase();
  const out = new Set<string>([word]);

  const add = (s: string) => {
    if (s.length > 0) out.add(s);
  };

  add(w + 's');
  add(w + 'es');
  add(w + 'ed');
  add(w + 'd');
  add(w + 'ing');
  add(w + 'er');
  add(w + 'est');
  add(w + 'r');

  // 以 y 结尾（前面是辅音）：carry → carried / carries
  if (/[^aeiou]y$/.test(w)) {
    const stem = w.slice(0, -1);
    add(stem + 'ied');
    add(stem + 'ies');
    add(stem + 'ier');
    add(stem + 'iest');
  }
  // 以 e 结尾：加 -ing/-ed 要去 e —— hike → hiking, graduate → graduated
  if (w.endsWith('e') && w.length > 2) {
    const stem = w.slice(0, -1);
    add(stem + 'ing');
    add(stem + 'ed');
  }
  // 重读闭音节末尾要双写 —— rob → robbed, clap → clapped, cancel → cancelled
  if (/[^aeiou][aeiou][^aeiouwy]$/.test(w)) {
    const last = w[w.length - 1];
    add(w + last + 'ed');
    add(w + last + 'ing');
    add(w + last + 'er');
  }
  // 以 f/fe 结尾的复数 —— wolf → wolves
  if (w.endsWith('f')) add(w.slice(0, -1) + 'ves');
  if (w.endsWith('fe')) add(w.slice(0, -2) + 'ves');

  // 不规则动词
  for (const f of IRREGULAR[w] ?? []) add(f);

  // 英美拼写差异
  for (const [uk, us] of Object.entries(SPELLING_VARIANTS)) {
    if (w.includes(uk)) {
      add(w.replaceAll(uk, us));
      out.add(word.replaceAll(uk, us));
    }
  }
  // 连字符/空格写法互通：south-east ↔ southeast
  add(w.replaceAll('-', ''));
  add(w.replaceAll(' ', ''));
  add(w.replaceAll('-', ' '));

  // 少数「例句里用的是另一个词形」的情况，量不大就直接列出来
  for (const alt of ALT_FORMS[w] ?? []) add(alt);

  return [...out].filter((s) => s.length > 0);
}

/** 从例句里取高亮片段；老数据没有 highlight 时按目标词在句中查找（含各种变形） */
export function resolveHighlight(ex: Example, word: string): { before: string; hit: string; after: string } | null {
  const en = ex.en ?? '';
  const candidates = [ex.highlight, ...wordForms(word)].filter(
    (s): s is string => typeof s === 'string' && s.length > 0,
  );

  for (const c of candidates) {
    // 按整词边界找，避免 quiet 命中 quietly 里的前缀导致高亮不完整
    const re = new RegExp(`(^|[^A-Za-z])(${escapeRe(c)})([^A-Za-z]|$)`, 'i');
    const m = en.match(re);
    if (m && m.index !== undefined) {
      const start = m.index + m[1].length;
      return { before: en.slice(0, start), hit: en.slice(start, start + c.length), after: en.slice(start + c.length) };
    }
  }
  return null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 考法条目 */
export interface ExamPoint {
  level: ExamLevel;
  content: string;
}

/** 词条 */
export interface WordEntry {
  id: string;
  word: string;
  phonetic: { uk: string; us: string };
  senses: Sense[];
  sourceNote?: string;
  importCorrection?: { original: string; suggested: string; reason: string };
  /** 恰好 3 个形近词干扰项 */
  distractors: LookAlike[];
  examples: Example[];
  examplesByLevel?: Partial<Record<ExamLevel, Example[]>>;
  mnemonic: { tip: string; roots?: string[]; noReliableRoots?: true };
  phrases: { en: string; zh: string }[];
  inflections: { form: string; label: string }[];
  examPoints: ExamPoint[];
  /**
   * 分类标签（如「高频」「学术」「易混」）。
   * Agent 导入时由 AI 自己打，详情页按它分组显示。
   */
  categories?: string[];
  /**
   * 自定义区块 —— 给 Agent 往详情页塞东西用的口子。
   * 内容是 AI 自己写的，详情页照原样渲染（普通词书不会有这个字段）。
   */
  customSections?: { title: string; content: string }[];
  /**
   * 例句改写后的原句（「换成你该认识的词」那个功能）。
   * 改写不动 examples，只把原句存这儿，详情页能一键切回对照。
   */
  examplesOriginal?: Example[];
}

/** 词书 */
export interface WordBook {
  id: string;
  name: string;
  description: string;
  level: ExamLevel;
  source: 'builtin' | 'ai';
  createdAt: number;
  wordIds: string[];
  entries: WordEntry[];
  /** 临时词书：不写进词书库、不落盘，背完即清 */
  ephemeral?: boolean;
  /** 所属分组 id；null 表示未分组 */
  groupId?: string | null;
  /** 内置词书的分级标签（如「七年级上册」），仅用于按年级导入 */
  grade?: string;
  /**
   * 书内分组（分天背）。
   *
   * 导入标准词书时，如果书上印着 Day 1 / Unit 3 / 第 5 天 这类分隔，
   * 就按它切成几组，用户可以选择「今天背 Day 5」。
   * `wordIds` 是这本书里的一个子集，顺序就是书上那天的顺序。
   */
  groups?: BookSection[];
  /**
   * 这本书**自己的**设定。谁设的都算 —— 用户手动调的、或者 Agent 导入时定的。
   * 没设的项回落到设置里的全局值。
   *
   * 为什么要按书分：不同词书难度差很多，一本 200 词的冲刺书和一本 1600 词的大部头
   * 用一个「每天 20 个」显然不合理（用户明确要求每本可以各调各的）。
   */
  plan?: {
    /**
     * 每天背几个新词。
     * · 填正数 = 每天就背这么多
     * · **填 0 = 不限制，一次把这本书背完**（用户要的）
     * · 不填 = 用设置里那个全局默认值
     */
    dailyQuota?: number;
    order?: 'sequence' | 'random';
  };
  /** @deprecated 老字段名（Agent 导入早期写的），读的时候兼容，新代码一律写 `plan` */
  agentPlan?: {
    /** 每天背几个（只影响这本书，不动全局设置） */
    dailyQuota?: number;
    /** 背词顺序 */
    order?: 'sequence' | 'random';
    /** 详情页优先显示哪些区块 */
    sections?: string[];
  };
  /**
   * 错题本专用的一小块元数据（只有错题本会带）。
   * 单独塞一个字段，免得为错题本往 WordBook 上摊一堆只有它用的属性。
   */
  wrongMeta?: {
    /** 词是什么时候被收进来的 */
    addedAt: Record<string, number>;
    /**
     * 在错题本里重刷过它的时间。
     * **不能拿 progress.lastReviewedAt 来判**：那东西存在按词书分的命名空间里，
     * 重刷时写进 `wrong-book`、一退出就被真实词书的进度覆盖了，等于白记；
     * 而且同一道题里 lastReviewedAt 比 addedAt 还早几十毫秒（commit 的先后顺序），
     * 拿它比大小永远是「还没重刷」。
     */
    redoneAt?: Record<string, number>;
    /** 被用户手动删掉的词，之后不再自动收回来 */
    removed?: string[];
    /**
     * 错词自动回流的进度（每个词一份）。
     *
     * 进错题本后第 1、3、7、15 天各回一次；连续答对 3 次就不再打扰、红标也一起消掉。
     * `next` 是下次该回来的时间戳，null = 不用再回来了。
     */
    reflow?: Record<string, { streak: number; next: number | null }>;
    /**
     * 重刷用哪个模式，不设就是默认的速刷。
     * · cram：单次过一遍，不产生复习任务
     * · rush：整本重刷，正常更新复习调度
     * 这里**不能用 review** —— 它只取「到期的」词，而错题本里的词几乎都没到期，
     * 一进去就是个空队列。
     */
    mode?: 'cram' | 'rush';
  };
}

/** 书内的一个分组（分天背用，如「Day 1」） */
export interface BookSection {
  name: string;
  wordIds: string[];
}

/** 词书分组（像文件夹，用户自己建） */
export interface BookGroup {
  id: string;
  name: string;
  createdAt: number;
}

/** 人教版册次 */
export type GradeTag = '7A' | '7B' | '8A' | '8B' | '9A';

export const GRADE_NAMES: Record<GradeTag, string> = {
  '7A': '七年级上册',
  '7B': '七年级下册',
  '8A': '八年级上册',
  '8B': '八年级下册',
  '9A': '九年级全一册',
};

export const GRADE_ORDER: GradeTag[] = ['7A', '7B', '8A', '8B', '9A'];

/** 单词学习状态 */
export type WordStatus = 'new' | 'learning' | 'review' | 'mastered';

/** 调度算法 */
export type AlgorithmId = 'fsrs' | 'fsrs-adaptive' | 'sm2' | 'fixed' | 'cram';

export interface FsrsTuningPlan {
  algorithm: 'FSRS-6';
  version: number;
  effectiveAt: number;
  weights: number[];
  retention: number;
  previousRetention: number;
  previousDecay: number;
  decay: number;
  previousStability?: number;
  stability?: number;
  samples: number;
  validatedReviews: number;
  lossBefore: number;
  lossAfter: number;
  dueWithin7DaysBefore: number;
  dueWithin7DaysAfter: number;
  plan: string;
}

export type FsrsScheduleConfig = Pick<FsrsTuningPlan, 'version' | 'weights' | 'retention'>;

/** 档案 AI 控制的速记自适应微调参数 */
export interface AdaptiveTuning {
  fsrsPlan?: FsrsScheduleConfig;
  intervalScale?: number;
  requeueOnWrong?: boolean;
  pace?: 'balanced' | 'review-first' | 'new-first';
  gentleHints?: boolean;
  note?: string;
  updatedAt?: number;
}

/** 答题反馈粒度：两档（对/错）或三档（忘记/认识/熟悉） */
export type FeedbackMode = 'binary' | 'three';

/** 学习进度 / 复习调度状态 */
export interface WordProgress {
  wordId: string;
  bookId: string;
  status: WordStatus;
  /** 累计出现次数（同一单词多次出现） */
  repetitions: number;
  correct: number;
  wrong: number;
  lapses: number;
  /** SM-2 难度因子 */
  easeFactor: number;
  /** 当前复习间隔（天） */
  intervalDays: number;
  /** 下次到期时间戳 */
  nextReviewAt: number;
  lastReviewedAt: number | null;
  /** 首次出现时间（统计"今日新学"用） */
  firstSeenAt: number | null;
  /** FSRS 记忆稳定度（天）；旧数据缺省时由 intervalDays 推导 */
  stability?: number;
  /** FSRS 难度 1~10；旧数据缺省时取中性值 5 */
  difficulty?: number;
  /** 上次调度用的算法，用于中途换算法时迁移状态 */
  algorithm?: AlgorithmId;
  /**
   * 上次「速刷复习」到这个词的时间。
   * 一轮轮刷下去靠它排序：从没刷过的排最前，本轮刷过的排最后，
   * 所以不需要额外记录「现在是第几轮」，按时间升序取前 N 个就是本轮该刷的。
   */
  lastRushAt?: number | null;
}

/** 每日目标 */
export interface DailyGoal {
  type: 'words' | 'pages';
  target: number;
}

/** AI 配置（OpenAI 兼容格式，用户自填） */
export interface AiConfig {
  /** 预设供应商 id 或 'custom' / 'demo' */
  provider: string;
  /** API Base URL，如 https://api.deepseek.com/v1 */
  baseUrl: string;
  apiKey: string;
  /** 对话模型名 */
  model: string;
  /** 图片识别模型（留空 = 同对话模型） */
  visionModel: string;
}

/**
 * 一套存下来的 AI 配置。
 *
 * 用户可以存好几套（「DeepSeek 便宜」「通义 识图」…），**永久留在本地**，
 * 然后按用途挑 —— 主对话用哪套、识图用哪套、Agent 用哪套，一键就换，
 * 不用每次重填 Key。
 */
export interface AiProfile {
  id: string;
  /** 自己起的名字 */
  name: string;
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  visionModel: string;
}

/** 各用途分别绑定哪套配置（存 profile.id；空串 = 跟着主对话走） */
export interface AiBindings {
  /** 主对话（AI 那一页、背词页的小窗口） */
  chat: string;
  /** 识图（导入时认图片上的字） */
  vision: string;
  /** Agent 导入词书 */
  /** AI 接管 */
}

/** 默认 AI 配置（未配置状态） */
export const DEFAULT_AI_CONFIG: AiConfig = {
  provider: 'custom',
  baseUrl: '',
  apiKey: '',
  model: '',
  visionModel: '',
};

/** 语音合成（TTS）配置——用于给导入词书里的任意单词做真人发音 */
export interface TtsConfig {
  /**
   * none     不合成（用系统语音兜底）
   * azure    微软语音（en-GB-SoniaNeural / en-US-AriaNeural）
   * dashscope 阿里云百炼（国内，英音美音都有，注册即用）
   * openai   任意 OpenAI 兼容 /audio/speech（含硅基流动等）
   */
  provider: 'none' | 'azure' | 'dashscope' | 'openai';
  apiKey: string;
  /** Azure 区域，如 eastasia */
  region: string;
  /** OpenAI 兼容的 Base URL，如 https://api.siliconflow.cn/v1 */
  baseUrl: string;
  /** 语音模型，如 tts-1 / qwen3-tts-flash / cosyvoice-v3-flash */
  model: string;
  /** 英式音色（Azure 写 en-GB-SoniaNeural；百炼写 loongemily_v3） */
  voiceUk: string;
  /** 美式音色（百炼写 loongabby_v3） */
  voiceUs: string;
}

export const DEFAULT_TTS_CONFIG: TtsConfig = {
  provider: 'none',
  apiKey: '',
  region: '',
  baseUrl: '',
  model: 'tts-1',
  voiceUk: 'en-GB-SoniaNeural',
  voiceUs: 'en-US-AriaNeural',
};

/**
 * 百炼（DashScope）语音合成的默认值。
 *
 * 默认模型是 **qwen3-tts-flash**，这是 2026-09-28 用真实 key 实测过的：
 *   · `qwen3-tts-flash` —— 可用，返回 output.audio.url（wav，24 小时有效）
 *   · `cosyvoice-v3-flash` / `cosyvoice-v2` / `cosyvoice-v1` —— 一律返回
 *     `InvalidParameter: url error`，整个 CosyVoice 系列在这个接口上都打不通
 *     （账号没开通或不在对应地域）。所以不能拿 CosyVoice 当默认。
 *
 * 音色说话**实测**（拿真实 key 合成后逐条判听，反复三次取一致结果）：
 *   Cherry 女 / Ethan 男 / Jennifer 女 / Aiden 男 / Dylan 男 / Ryan 男 /
 *   Serena 女 / Chelsie 女 —— **全部是美式发音，没有英式**。
 * 想要真正的英式/美式之分，得用微软 Azure（en-GB-SoniaNeural）或
 * 开通了 CosyVoice 的账号（loongemily_v3 英式 / loongabby_v3 美式）。
 *
 * 另外这个接口的音色校验很宽松：**随便填一个名字也会出声**（回退到默认音色），
 * 所以「能出声」不等于「音色生效」，别拿它当验证。
 */
export const DASHSCOPE_TTS_DEFAULTS = {
  baseUrl: 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
  model: 'qwen3-tts-flash',
  voiceUs: 'Jennifer',
  voiceUk: 'Chelsie',
};

/**
 * 答对/答错时的声音。
 *
 * 对错各有各的合理选项，不通用：
 *   · 答错了最有用的是**把这个词再读一遍**（纠正读音），放个提示音没意义
 *   · 答对了给一声**提示音**就够了，再读一遍会和出词时的自动朗读撞在一起
 */
export type FeedbackSound = 'none' | 'word' | 'sfx';
/** 答对时能选的声音（不响 / 提示音） */
export type CorrectSound = 'none' | 'sfx';
/** 答错时能选的声音（不响 / 再读一遍单词） */
export type WrongSound = 'none' | 'word';

/** 答题反馈偏好（声音与震动各自独立开关） */
export interface FeedbackPrefs {
  /** 答对：不响 / 提示音 */
  correctSound: CorrectSound;
  correctVibrate: boolean;
  /** 答错：不响 / 再读一遍单词 */
  wrongSound: WrongSound;
  wrongVibrate: boolean;
}

export const DEFAULT_FEEDBACK_PREFS: FeedbackPrefs = {
  correctSound: 'sfx',
  correctVibrate: false,
  wrongSound: 'word',
  wrongVibrate: true,
};

/**
 * 老数据里对错两边用的是同一套三选一（不响/再读一遍/提示音），
 * 现在两边各砍成一个合理选项，读盘时把不合法的情况就近折算过来。
 */
export function normalizeFeedbackPrefs(p: Partial<FeedbackPrefs> | undefined): FeedbackPrefs {
  const d = DEFAULT_FEEDBACK_PREFS;
  const cs = p?.correctSound as string | undefined;
  const ws = p?.wrongSound as string | undefined;
  return {
    // 答对原来选了「再读一遍」的，折算成提示音（本意是有个反馈声）
    correctSound: cs === 'none' ? 'none' : cs === 'sfx' || cs === 'word' ? 'sfx' : d.correctSound,
    correctVibrate: typeof p?.correctVibrate === 'boolean' ? p.correctVibrate : d.correctVibrate,
    // 答错原来选了「提示音」的，折算成再读一遍（答错时读词更有用）
    wrongSound: ws === 'none' ? 'none' : ws === 'word' || ws === 'sfx' ? 'word' : d.wrongSound,
    wrongVibrate: typeof p?.wrongVibrate === 'boolean' ? p.wrongVibrate : d.wrongVibrate,
  };
}

/** 应用设置 */
export interface AppSettings {
  wrongAutoCleanup?: { threshold: number; targetBookId: string | null };
  /** 英/美发音偏好 */
  accent: 'uk' | 'us';
  theme: 'light' | 'dark' | 'system';
  graphMode: 'flat' | 'space';
  /** 预置背景 id 或自定义 dataURL */
  background: string | null;
  /** 首页学段（考法过滤用） */
  studyLevel: ExamLevel;
  /** 顺序/乱序 */
  order: 'sequence' | 'random';
  dailyGoal: DailyGoal;
  /** 出词自动朗读 */
  ttsAutoPlay: boolean;
  meaningChoiceAudio: boolean;
  meaningSpellingAudio: boolean;
  /** 朗读语速 0.6~1.3 */
  ttsRate: number;
  /** 强调色预设 id（莫奈色板） */
  accentColor: string;
  /** 配色方案 id（浅色模式底色） */
  colorScheme: string;
  /** 是否在单词下显示例句 */
  showExampleOnCard: boolean;
  /** 当前词书 id */
  currentBookId: string;
  /** 复习时一天刷多少个词（0 = 不限，一次刷完） */
  reviewPerDay: number;
  /** 复习方式：rush=速刷一遍（默认）；two-pass=双遍刷词；其他值=跟着该记忆算法走 */
  reviewMode: 'rush' | AlgorithmId | 'two-pass';
  /** AI 配置（主对话用的那套；下面两个字段是 0.13.0 加的多配置） */
  ai: AiConfig;
  /** 存下来的多套配置（永久保留） */
  aiProfiles: AiProfile[];
  /** 各用途绑定哪套 */
  aiUse: AiBindings;
  /** 发音合成配置 */
  ttsCfg: TtsConfig;
  /** 答对/答错的声音与震动 */
  feedback: FeedbackPrefs;
  /** 调度算法 */
  algorithm: AlgorithmId;
  /** 学习入口选用的刷词方式，复习仍用独立保存的调度算法。 */
  studyMethod: 'standard' | 'two-pass';
  /** 答题反馈粒度 */
  feedbackMode: FeedbackMode;
  /** FSRS 目标记忆率（0.7~0.98） */
  retention: number;
  /** 自定义背景图（dataURL 或相册文件 uri），null = 用纯色背景 */
  backgroundImage: string | null;
  /** 背景变暗程度 0~1，越大文字越清楚 */
  backgroundDim: number;

  /** 新学题型：w2m=看词选义 flash=闪卡自测 m2w=看义选词 m2s=看义写词 w2mt=看词写义 */
  questionMode: QuestionMode;
  /** 复习题型（与新学题型独立保存） */
  reviewQuestionMode: QuestionMode;
  /** 闪卡自测：作答限时开关 */
  flashTimeLimitEnabled: boolean;
  /** 闪卡自测：作答限时（秒，默认 3 秒） */
  flashTimeLimitSec: number;
  /** 闪卡自测：详情限时开关 */
  flashDetailCountdownEnabled: boolean;
  /** 闪卡自测：详情限时（秒，默认 5 秒） */
  flashDetailCountdownSec: number;
  /** 闪卡自测：选择「认识」后是否先展示答案 */
  flashShowAnswerOnKnown: boolean;
  /** 闪卡自测：选择「认识」后答案展示时长（秒，默认 1 秒） */
  flashAnswerDurationSec: number;
  /** AI 自动排题：允许跨词书排题（默认开启） */
  aiQueueAllowCrossBook: boolean;
  /** AI 自动排题：单次最大插入数（0 = 不限，由 AI 自行决定） */
  aiQueueMaxInsert: number;
  /** AI 自动排题：各学习场景插入开关 */
  aiQueueScopes: AiQueueScopes;
  /**
   * 「给英语打汉语」判分的宽严尺度（0 最松 ~ 4 最严）。
   * 0 沾边就给（有共同实字）· 1 相同字占四成 · 2 标准（命中义项 / 近义 / 容错别字）
   * 3 严（命中义项但不认近义和错别字）· 4 最严（所有义项都要写全）
   */
  cnGradeLevel: 0 | 1 | 2 | 3 | 4;
  /** 打汉语时另外用大模型判一次（更准，但慢一两秒、要联网） */
  cnAiGrade: boolean;
  /** 拼写题给不给提示：none=不给（默认） first=给首字母 */
  spellHint: 'none' | 'first';
  /** 会员专属标识与尊享提示开关（仅会员在高级设置可见，默认开启） */
  vipPerksEnabled?: boolean;


}

/** AI 排题生效范围配置 */
export interface AiQueueScopes {
  /** 日常新学 */
  daily: boolean;
  /** 加量学习 */
  extra: boolean;
  /** 复习 */
  review: boolean;
  /** 跟算法过一遍 */
  algo: boolean;
  /** 双遍刷词 */
  twoPass: boolean;
  /** 错题本重刷 */
  wrongBook: boolean;
  /** 复习进入的单次过一遍 */
  reviewCram: boolean;
  /** 词书进入的单次过一遍 */
  bookCram: boolean;
  /** 速刷一遍 */
  rush: boolean;
  /** 知识图谱临时练习 */
  graph: boolean;
}

export const DEFAULT_AI_QUEUE_SCOPES: AiQueueScopes = {
  daily: true,
  extra: true,
  review: true,
  algo: true,
  twoPass: true,
  wrongBook: true,
  reviewCram: true,
  bookCram: false,
  rush: false,
  graph: false,
};

/** 题型 */
export type QuestionMode = 'w2m' | 'flash' | 'm2w' | 'm2s' | 'w2mt';

export const QUESTION_MODE_NAMES: Record<QuestionMode, { name: string; desc: string }> = {
  w2m: { name: '看词选义', desc: '给英文单词，选中文意思（默认，最轻松）' },
  flash: { name: '闪卡自测', desc: '看单词和音标，限时自评认识或忘记，忘记自动弹详情' },
  m2w: { name: '看义选词', desc: '给中文意思，选英文单词（反过来考，认得更准）' },
  m2s: { name: '看义写词', desc: '给中文意思，把英文拼出来（动手写，记得最牢）' },
  w2mt: { name: '看词写义', desc: '给英文单词，自己写中文意思（最难，也最接近真会）' },
};

/** 默认设置 */
export const DEFAULT_SETTINGS: AppSettings = {
  accent: 'uk',
  theme: 'system',
  graphMode: 'space',
  background: null,
  studyLevel: 'junior',
  order: 'random',
  dailyGoal: { type: 'words', target: 20 },
  ttsAutoPlay: true,
  meaningChoiceAudio: false,
  meaningSpellingAudio: false,
  ttsRate: 0.95,
  accentColor: 'moba-blue',
  colorScheme: 'azure',
  showExampleOnCard: false,
  currentBookId: 'chuzhong-1600',
  reviewPerDay: 50,
  reviewMode: 'rush',
  ai: DEFAULT_AI_CONFIG,
  aiProfiles: [],
  aiUse: { chat: '', vision: '' },
  ttsCfg: DEFAULT_TTS_CONFIG,
  feedback: DEFAULT_FEEDBACK_PREFS,
  algorithm: 'fsrs',
  studyMethod: 'standard',
  feedbackMode: 'three',
  retention: 0.9,
  backgroundImage: null,
  backgroundDim: 0.35,
  questionMode: 'w2m',
  reviewQuestionMode: 'w2m',
  flashTimeLimitEnabled: true,
  flashTimeLimitSec: 3,
  flashDetailCountdownEnabled: true,
  flashDetailCountdownSec: 5,
  flashShowAnswerOnKnown: true,
  flashAnswerDurationSec: 1,
  aiQueueAllowCrossBook: true,
  aiQueueMaxInsert: 0,
  aiQueueScopes: DEFAULT_AI_QUEUE_SCOPES,
  // 默认「标准」档：命中义项 / 意思相近 / 有个错别字都算对 —— 用户定的默认
  cnGradeLevel: 2,
  cnAiGrade: true,
  spellHint: 'none',
  vipPerksEnabled: true,
};

/** 打卡记录（主键 = 日期） */
export interface CheckIn {
  date: string;
  wordsLearned: number;
  reviewed: number;
  correct: number;
  total: number;
  goalMet: boolean;
}

/** AI 排题操作记录（加/删/调序） */
export interface AiQueueOpRecord {
  at: number;
  action: 'add' | 'remove' | 'reorder';
  wordId: string;
  reason: string;
  source?: string;
}

/** 学习入口来源，用于区分词书/复习/图谱/错题本等场景的 AI 排题规则 */
export type StudyLaunchSource = 'home' | 'daily' | 'book' | 'review' | 'graph' | 'wrongBook' | 'import' | 'other';

/** 今日学习队列中的卡片 */
export interface SessionCard {
  wordId: string;
  /** 本次会话第几次出现（1/2/3） */
  occurrence: number;
  origin: 'new' | 'due' | 'requeue-wrong' | 'ai-insert';
  questionMode?: QuestionMode;
  /** 该题是否由 AI 自动排题插入或前置 */
  aiSuggested?: boolean;
  /** AI 给出的排题理由 */
  aiReason?: string;
  /** AI 排题来源 */
  aiSource?: string;
  /** 是否为跨词书插入词 */
  aiCrossBook?: boolean;
}

export interface StudySessionStats {
  answered: number;
  correct: number;
  newWords: string[];
  reviewAnswered: number;
}

/** 今日学习计划 */
export interface SessionPlan {
  date: string;
  bookId: string;
  fsrsPlan?: FsrsScheduleConfig;
  section?: string;
  cards: SessionCard[];
  /** 当前进度（断点续背） */
  cursor: number;
  /** 生成这份队列时用的算法；换了算法就重建，避免「切了没反应」 */
  algorithm?: AlgorithmId;
  /** 便于关闭云端路线后恢复剩余到期词的原始顺序。 */
  aiRouteOrdered?: true;
  /** 本轮 AI 执行过的加/删/调序轨迹 */
  aiOpsLog?: AiQueueOpRecord[];
  /** 单次排题的新增词预算按去重词数计算，跨双遍轮次和断点保留。 */
  aiInsertedWordIds?: string[];
  twoPass?: { round: number; wrongIds: string[]; stats: StudySessionStats };
  /** 速刷复习当前这一轮的起始时间戳（用来算「本轮还剩多少词」） */
  rushRoundStart?: number;
}
