# 速记单词（SujiWord）核心模块与全量词库

> **开源双协议声明 / Dual License Notice**
>
> - **代码与对外导入接口**（`agent-a2ui/`、`wordbook-management/`、`wordbook-import-sdk/`、`docs/`，含 Agent 对话页面与 A2UI 卡片、词书管理、词书导入接口规范、Schema 与极简示例）：采用 **[MPL-2.0](LICENSE)** 协议，方便第三方自由集成与对接。
> - **全量词条数据集**（`vocabulary/`，含软件内置 14,533 词条及后端 25,863 词条完整数据集）：采用 **[CC BY-NC-SA 4.0](DATA-LICENSE)** 协议（署名-非商业性使用-相同方式共享，商业使用请联系作者获取授权）。
> - **上游开源鸣谢**：上游基础词表（Moread Content、ECDICT、WordTyper Vocabularies 等）保留其原有开源许可，详见 **[NOTICE.md](NOTICE.md)**。

本仓库整理并发布了**速记单词**的四大核心资产：

1. **Agent 对话页面与原生 A2UI 卡片**（`agent-a2ui/`）
2. **词书管理模块**（`wordbook-management/`）
3. **对外词书导入对接规范与 SDK**（`docs/WORDBOOK_IMPORT_API.md`、`wordbook-import-sdk/`）
4. **软件内与后端全量词条及词书词表**（`vocabulary/`）

---

## 目录结构

```text
sujiword/
├── README.md
├── docs/
│   └── WORDBOOK_IMPORT_API.md         # 第三方对接词书导入完整接口规范
├── agent-a2ui/                        # 1. Agent 对话页面与原生 A2UI 卡片
│   ├── frontend/
│   │   ├── screens/AssistantScreen.tsx        # 学习 Agent 对话主页面（流式输出、手势锁、独立卡片流）
│   │   ├── components/AgentA2uiView.tsx       # 100% 原生 React Native + SVG A2UI v1.0 渲染器（16 类组件）
│   │   ├── components/AgentUiSurface.tsx      # A2UI 轻量渲染包装器
│   │   ├── components/ChatMarkdown.tsx        # 聊天 Markdown 渲染器
│   │   ├── core/agentUi.ts                    # A2UI 解析、校验与 JSON Pointer 双向数据绑定引擎
│   │   ├── services/learningAgent.ts          # AI 搜索、多词检索与证据编排
│   │   ├── services/learningAgentRuntime.ts   # 工具调用运行时、词书物化与撤销
│   │   ├── services/agentCloud.ts             # 云端 Agent 会话与审计客户端
│   │   └── data/
│   │       ├── agentInstruction.json          # Agent 系统提示词与 A2UI 生成约束
│   │       └── agentTools.json                # Agent 工具 Schema 定义
│   ├── backend/
│   │   └── agent_tools.py                     # 云端受限 Agent 工具与账号隔离实现
│   └── tests/                                 # 前端 Agent & A2UI 单元测试
├── wordbook-management/               # 2. 词书管理源码
│   ├── frontend/
│   │   ├── screens/LibraryScreen.tsx          # 词书库与分组管理页面
│   │   ├── screens/BookWordsScreen.tsx        # 词书内词条列表与管理页面
│   │   ├── components/BookSheets.tsx          # 词书/分组操作面板（含导出/分享/删除/同步）
│   │   ├── components/BookPicker.tsx          # 词书选择器
│   │   ├── components/AddToBookSheet.tsx      # 快捷加词到词书弹窗
│   │   ├── stores/bookStore.ts                # 词书状态仓库（内置/官方/扩展/自定义/错题本）
│   │   ├── core/bookTxt.ts                    # 词书 TXT v1 纯文本无损编解码器
│   │   ├── core/entryCorrections.ts           # 词条字段纠错与补全
│   │   ├── core/bookExamples.ts               # 词书例句处理
│   │   ├── services/bookTxt.ts                # 系统文件选择与导出分享适配层
│   │   ├── services/officialBooks.ts          # 官方词书（四六级）与扩展词书下载/校验/安装
│   │   ├── services/publicDictionary.ts       # 公共词库查词客户端（支持 NDJSON 流式返回）
│   │   ├── config/{books,customBooks,library}.ts
│   │   └── types/index.ts                     # WordBook / WordEntry 完整 TypeScript 类型定义
│   └── backend/
│       ├── vocabulary.py                      # 公共词条校验、SQLite 索引与重生成逻辑
│       ├── public_dictionary.py               # 公共词库检索与流式响应服务
│       └── glossary.py                        # 快速释义查询
├── wordbook-import-sdk/               # 3. 第三方词书导入对接 SDK、Schema 与示例
│   ├── schema/
│   │   ├── wordbook.schema.json               # 标准 WordBook / WordEntry JSON Schema
│   │   └── extra-book-catalog.schema.json     # 远程扩展词书目录与词表 JSON Schema
│   ├── examples/
│   │   ├── sample-wordbook-v1.txt             # `#!速记单词 词书文件 v1` 完整格式示例
│   │   ├── sample-wordlist.txt                # 纯单词表导入示例
│   │   └── sample-wordbook.json               # 标准 JSON 词书示例
│   └── bookTxt.ts                             # 独立零依赖编解码器（可直接复制到外部项目）
└── vocabulary/                        # 4. 软件内与后端全量词条
    ├── app/
    │   ├── entries.json                       # 软件内置全量词条（14,533 词）
    │   ├── chuzhong-1600.json                 # 初中 1600 词书词表
    │   ├── gaokao.json                        # 高考词书词表
    │   ├── zhongkao-100.json                  # 中考 100 词表
    │   ├── zhongkao-2400.json                 # 中考 2400 词表
    │   ├── grades.json                        # 学段/年级映射表
    │   └── cetCatalog.json                    # 四六级官方词书目录元数据
    ├── backend/
    │   ├── entries.jsonl                      # 后端线上全量公共词条（25,863 词，每行一条 JSON）
    │   ├── public-vocabulary-release.json     # 公共词库版本元数据
    │   └── cloud_books.json                   # 云端公共词书词表（10 本词书）
    └── books/
        ├── cet4/                              # 大学英语四级词书词表与许可
        ├── cet6/                              # 大学英语六级词书词表与许可
        └── extra/                             # 扩展词书（考研/雅思/托福/专四/专八/高频外刊）与许可
```

---

## 全量词条统计

| 来源 | 文件路径 | 词条数 | 说明 |
| --- | --- | ---: | --- |
| 软件内置词库 | `vocabulary/app/entries.json` | 14,533 | App 内置离线完整词条（音标、义项、形近词、例句、助记、词根、搭配、变形、考点） |
| 后端公共词库 | `vocabulary/backend/entries.jsonl` | 25,863 | 线上公共词库全量导出（覆盖全部 14,533 条 App 内置词条 + 11,330 条后端扩展词条） |
| 云端公共词书 | `vocabulary/backend/cloud_books.json` | 10 本 | 供 Agent 与云端查词使用的词书索引 |
| 四六级 & 扩展词书 | `vocabulary/books/{cet4,cet6,extra}/` | 8 本 | 四级、六级、考研、雅思、托福、专四、专八、高频外刊词表 |

---

## 快速对接词书导入

如果你希望将外部词书、背词工具、AI 生成结果或自有题库接入速记单词，请直接阅读：

- **[词书导入对接接口规范](docs/WORDBOOK_IMPORT_API.md)**
- **[JSON Schema](wordbook-import-sdk/schema/wordbook.schema.json)** & **[TXT v1 示例](wordbook-import-sdk/examples/sample-wordbook-v1.txt)**
