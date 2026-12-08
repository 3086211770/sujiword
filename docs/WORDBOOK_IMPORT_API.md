# 速记单词 · 对外词书导入接口规范（Wordbook Import API）

本文档面向外部开发者、内容创作者与第三方 AI / 教育工具，说明如何生成可被**速记单词**直接导入、识别、补全与同步的词书数据，以及如何对接公共词库与 Agent 词书工具。

---

## 概览：五种对接方式

| 对接方式 | 适用场景 | 是否需要联网 | 参考实现 |
| --- | --- | --- | --- |
| **1. 纯文本词书文件 v1（`.txt`）** | 外部工具导出完整词书，用户一键导入 App | 否（全字段无损） | `wordbook-import-sdk/bookTxt.ts` |
| **2. 普通单词表（`.txt` / 粘贴文本）** | 仅提供英文词表，由 App 自动命中本地/公共词库并补齐 | 可选 | `wordbook-management/frontend/core/bookTxt.ts` |
| **3. 标准 JSON 词书（`WordBook`）** | 程序间数据交换、词库迁移、批量构建 | 否 | `wordbook-import-sdk/schema/wordbook.schema.json` |
| **4. 远程扩展词书托管协议** | 自建静态 CDN 分发词书目录与词表 | 是 | `wordbook-management/frontend/services/officialBooks.ts` |
| **5. 公共词库 HTTP API & Agent 工具** | 在线查词、流式补齐、通过 Agent 自动建书加词 | 是 | `wordbook-management/backend/public_dictionary.py`、`agent-a2ui/backend/agent_tools.py` |

---

## 方式一：纯文本词书文件 v1（推荐，零依赖无损导入）

速记单词内置了人类可读、程序可无损往返编解码的纯文本格式 `#!速记单词 词书文件 v1`。任何外部程序只需输出符合下述格式的 UTF-8 `.txt` 文件，即可通过 App「导入词书 → 选择 TXT」或系统分享直接导入。

### 1. 文件头

```text
#!速记单词 词书文件 v1
# 名称: 雅思核心高频词
# 说明: 2026 阅读高频词汇
# 学段: ielts
```

支持的 `学段`（`ExamLevel`）枚举：
`junior` | `senior` | `cet4` | `cet6` | `kaoyan` | `ielts` | `toefl` | `tem8`

### 2. 词条块格式

每条词以 `## <单词>` 开头，其后每行为 `键: 值`，同名键可重复出现；字段内用 `|` 分隔，多条记录用 ` ; ` 分隔（值内如含 `|` 需替换为 `丨`）：

| 键 | 含义 | 格式示例 |
| --- | --- | --- |
| `音标` | 英式 / 美式 IPA | `音标: /ˈæpl/ \| /ˈæpl/` |
| `义` | 词性 + 中文释义（可多行） | `义: n. 苹果` |
| `近` | 形近干扰词（最多 3 个，用 ` ; ` 分隔） | `近: apply\|v. 申请 ; ample\|adj. 充足的 ; applet\|n. 小程序` |
| `例` | 双语例句 + 高亮目标词（可多行） | `例: An apple a day keeps the doctor away. \| 一天一苹果，医生远离我。 \| apple` |
| `记` | 助记说明 | `记: 常见基础词，联想 apple pie（苹果派）。` |
| `根` | 构词拆解（用 ` ; ` 分隔） | `根: un- 否定 ; comfort 舒适 ; -able 可……的` |
| `组` | 常用搭配（可多行） | `组: an apple tree \| 一棵苹果树` |
| `形` | 词形变化（可多行） | `形: apples \| 复数` |
| `考` | 学段考点（可多行） | `考: junior \| 常考 a/an 冠词搭配` |

完整示例见 [`wordbook-import-sdk/examples/sample-wordbook-v1.txt`](../wordbook-import-sdk/examples/sample-wordbook-v1.txt)。

### 3. TypeScript / JavaScript 编解码

可直接复制零依赖模块 [`wordbook-import-sdk/bookTxt.ts`](../wordbook-import-sdk/bookTxt.ts)：

```ts
import { bookToTxt, parseBookTxt } from './wordbook-import-sdk/bookTxt';

// 序列化为速记单词可导入的 TXT
const txt = bookToTxt(myWordBook);

// 解析外部 TXT（自动区分完整 v1 格式与普通单词表）
const parsed = parseBookTxt(txt, '我的词书');
```

---

## 方式二：普通单词表导入（宽容模式）

若外部系统只有单词列表（不含详细释义/例句），直接按行输出英文单词即可（支持带序号、音标或简单中文释义，解析器会自动提取行首英文词并去重）：

```text
abandon
accommodate /əˈkɒmədeɪt/ v. 容纳；适应
1. unprecedented adj. 史无前例的
take off
```

导入 App 后会自动执行三级补齐流水线：
1. **本地内置/已有词库命中**：优先复用完整离线词条（0 流量、0 费用）
2. **后端公共词库命中**：批量流式查询 `POST /suji/ai/v1/dictionary/lookup`
3. **AI 缺项补全**：仅对仍缺失的词条或字段调用 AI 补齐

示例见 [`wordbook-import-sdk/examples/sample-wordlist.txt`](../wordbook-import-sdk/examples/sample-wordlist.txt)。

---

## 方式三：标准 JSON 数据结构（`WordBook` & `WordEntry`）

完整 JSON Schema 见 [`wordbook-import-sdk/schema/wordbook.schema.json`](../wordbook-import-sdk/schema/wordbook.schema.json)，核心结构如下：

```json
{
  "id": "abandon",
  "word": "abandon",
  "phonetic": { "uk": "/əˈbændən/", "us": "/əˈbændən/" },
  "senses": [{ "pos": "v.", "meaning": "放弃；抛弃" }],
  "inflections": [{ "form": "abandoned", "label": "过去式/过去分词" }],
  "mnemonic": {
    "tip": "a-(加强) + bandon(控制权) → 交出控制权即放弃。",
    "roots": ["a- 加强", "bandon 控制"]
  },
  "examples": [
    {
      "en": "They had to abandon the car in the snow.",
      "zh": "他们不得不把车弃置在雪地里。",
      "highlight": "abandon"
    }
  ],
  "phrases": [{ "en": "abandon oneself to", "zh": "沉溺于" }],
  "examPoints": [{ "level": "cet4", "content": "后接动名词 abandon doing sth." }],
  "distractors": [
    { "word": "abundant", "pos": "adj.", "meaning": "丰富的" },
    { "word": "abound", "pos": "v.", "meaning": "大量存在" },
    { "word": "abduct", "pos": "v.", "meaning": "绑架" }
  ]
}
```

### 字段校验约束（与后端 `vocabulary.py` 对齐）

- `word`：正则 `^[a-z]+(?:(?:\.\s*|[- .'/])[a-z]+)*\.?$`（小写规范化后 `<= 80` 字符）
- `senses`：非空数组，每项含 `pos`（可空字符串）与非空 `meaning`（不得包含 `待生成`）
- `examples`：至少 2 条不重复双语例句，且 `highlight` 必须出现在 `en` 原句中
- `distractors`：恰好 3 个不重复、拼写相近且词义与原词不冲突的真实词条

---

## 方式四：远程扩展词书托管协议

外部站点若想以类似官方扩展词书（考研/雅思/托福/专四/专八/外刊）的方式分发静态词书包，需按以下格式提供两个 JSON 资源（Schema 见 [`extra-book-catalog.schema.json`](../wordbook-import-sdk/schema/extra-book-catalog.schema.json)）：

### 1. 目录清单 `catalog.json`

```json
[
  {
    "id": "ielts",
    "name": "雅思词汇",
    "count": 4541,
    "size": 454321,
    "md5": "0123456789abcdef0123456789abcdef"
  }
]
```

### 2. 词书文件 `<id>.json`

紧凑三元组数组 `[word, phonetic, translations[]]`：

```json
[
  ["abandon", "/əˈbændən/", ["v. 放弃；抛弃", "n. 放任"]],
  ["abstract", "/ˈæbstrækt/", ["adj. 抽象的", "n. 摘要"]]
]
```

客户端下载后会校验 `md5`、词条总数 `count`、词形合法性与去重，并与本地/公共全量词条库自动合并音标、例句、构词与考点。

---

## 方式五：公共词库 HTTP API 与 Agent 词书工具

### 1. 公共词库只读查询 API

服务端实现见 [`wordbook-management/backend/public_dictionary.py`](../wordbook-management/backend/public_dictionary.py)。

- **健康检查**：`GET /suji/ai/v1/dictionary/ready`
  - 返回：`{ "ready": true, "version": "2026-12-01", "total": 25760 }`

- **精确批量查词**：`POST /suji/ai/v1/dictionary/lookup`
  - 请求体：`{ "words": ["abandon", "abstract"], "stream": false }`（单次最多 64 词）
  - 当 `stream: true` 时，返回 `Content-Type: application/x-ndjson; charset=utf-8`，每行一条 `{"entry": { ...WordEntry }}`

- **关键词/释义/词根模糊检索**：`POST /suji/ai/v1/dictionary/lookup`
  - 请求体：`{ "queries": ["放弃", "struct"], "limit": 12 }`（最多 12 个查询词，`limit` 范围 `1..30`）
  - 排序权重：精确词形(12) > 前缀(9) > 中文释义(7) > 词根(6) > 子串(5) > 搭配(4) > 例句(2)

### 2. Agent 词书操作工具协议

Agent 工具定义见 [`agent-a2ui/frontend/data/agentTools.json`](../agent-a2ui/frontend/data/agentTools.json) 与 [`agent-a2ui/backend/agent_tools.py`](../agent-a2ui/backend/agent_tools.py)：

- `list_wordbooks()`：列出本机词书与公共词书
- `get_wordbook({ bookId, offset })`：分页读取词书词表
- `create_wordbook({ name, words })`：新建词书并附带初始词表（单次最多 100 词，需用户确认并支持撤销）
- `add_words_to_wordbook({ bookId, words })`：向已有词书批量加词（自动去重，单次最多 100 词，需用户确认并支持撤销）
- `render_a2ui({ surfaceId, messages })`：在聊天流中渲染原生 A2UI v1.0 交互卡片
