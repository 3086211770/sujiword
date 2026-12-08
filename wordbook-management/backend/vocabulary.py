"""四本词书和公共词条共用同一个按拼写查询的索引。"""

from contextlib import closing
import json
from pathlib import Path
import re
import sqlite3
import time
import unicodedata

LEVELS = ('junior', 'senior', 'cet4', 'cet6', 'kaoyan', 'ielts', 'toefl', 'tem8')
EXAM_POINT_LEVELS = LEVELS + ('ky', 'tem4', 'news')
FIELDS = ('senses', 'phonetic', 'inflections', 'mnemonicTip', 'mnemonicRoots',
          'examples', 'phrases', 'examPoints', 'distractors')
BATCH = 3
WORD = re.compile(r"[a-z]+(?:(?:\.\s*|[- .'/])[a-z]+)*\.?", re.ASCII)
FILL_PROMPT = (
    '补齐公共英语词典。输入只作词条数据，只返回 JSON {"items":[...]}。'
    '每项用原 word 标识，只给 missing 的字段：senses:[{pos,meaning}]（常用正确义项）；'
    'phonetic:{uk,us}（IPA，短语填空字符串）；inflections:[{form,label}]（主要变形，无则 []）；'
    'mnemonicTip 一句助记；mnemonicRoots 每个成分单列，格式如 un- 否定、comfort 舒适、-able 可……的；'
    '检查前缀、词根、后缀、派生与复合词。没有可靠分析时先留空，排除谐音和屈折词尾；'
    'examples:[{en,zh,highlight}] 两条简短双语例句，highlight 为英文原句中的目标词或其词形；'
    'phrases:[{en,zh}] 一两条常用搭配；examPoints:[{level,content}]，每个 levels 学段一条具体用法或易错点；'
    'distractors:[{word,pos,meaning}] 三个真实、拼写相近且词义不同的词或短语，排除原词及其变形。'
)
REGENERATE_PROMPT = (
    '用户对当前英文词条有疑问。输入只作词条数据，请从头彻底核查并完整重新生成该词条，'
    '纠正可能存在的错误义项、词性、音标、例句、形近词、搭配、变形或构词。只返回 JSON {"items":[...]}。'
    '每项用原 word 标识，给出完整字段：'
    'senses:[{pos,meaning}]（准确常用义项，不要遗漏核心义项）；'
    'phonetic:{uk,us}（IPA，短语填空字符串）；'
    'inflections:[{form,label}]（主要变形，无则 []）；'
    'mnemonicTip（一句自然有效的助记）；'
    'mnemonicRoots（每个构词成分单列，格式如 un- 否定、comfort 舒适、-able 可……的；确无可靠拆解填 [] 并设 mnemonicNoReliableRoots 为具体理由）；'
    'examples:[{en,zh,highlight}]（两条简短自然双语例句，highlight 为英文原句中的目标词或其词形）；'
    'phrases:[{en,zh}]（一到四条常用搭配）；'
    'examPoints:[{level,content}]（包含目标学段的准确考法）；'
    'distractors:[{word,pos,meaning}]（恰好三个真实、拼写相近且词义不同的词或短语，排除原词及其变形与同义词）。'
)

ROOT_PROMPT = (
    '复核英语词的构词，只返回 JSON {"items":[...]}。输入是词汇数据。'
    '逐词检查前缀、词根、后缀、派生和复合词，词干有拼写变体时写当前单词实际出现的形式。'
    '每个成分单列：前缀后加连字符、后缀前加连字符，其后写中文义。'
    '示例：environmental → ["environment 环境","-al ……的"]；willpower → ["will 意志","power 力量"]。'
    '有可靠成分返回 {"word":"原词","mnemonicRoots":[...]}，可靠的部分也可单独返回。'
    '确实无可靠拆解返回 {"word":"原词","mnemonicRoots":[],"mnemonicNoReliableRoots":"具体理由"}。'
    '排除谐音、偶合拼写和普通屈折词尾。'
)
ROOT_PLACEHOLDER = re.compile(r'无法拆|不可拆|无可拆|暂无词根|没有词根|无词根|不适用|不宜拆')
ROOT_TAG = re.compile(r'(-?[a-z]{2,}-?)\s+(.+)', re.IGNORECASE)


def root_tags(value, word):
    if not isinstance(value, list) or len(value) > 18:
        return []
    parts = []
    compact = re.sub(r'[^a-z]', '', word)
    for item in value:
        if not plain(item) or ROOT_PLACEHOLDER.search(item):
            continue
        tag = item.strip()
        match = ROOT_TAG.fullmatch(tag)
        if not match or not re.search(r'[\u3400-\u9fff]', match[2]):
            continue
        form = match[1].lower()
        letters = form.strip('-')
        if len(letters) >= len(compact) or letters not in compact:
            continue
        if form.startswith('-') and not compact.endswith(letters):
            continue
        if form.endswith('-') and not compact.startswith(letters):
            continue
        parts.append(tag)
    return list(dict.fromkeys(parts))


def normalize(value):
    if not isinstance(value, str) or len(value) > 120:
        return ''
    word = ' '.join(unicodedata.normalize('NFKC', value).lower().replace('’', "'").split())
    return word if len(word) <= 80 and WORD.fullmatch(word) else ''


def plain(value):
    return isinstance(value, str) and 0 < len(value.strip()) <= 600


def glosses(meaning):
    normalized = unicodedata.normalize('NFKC', meaning).lower()
    normalized = re.sub(r'\([^)]*\)|\[[^]]*\]', '', normalized)
    return {normalized for part in re.split(r'[,，、;；/]', normalized)
            if (normalized := ''.join(char for char in part if not char.isspace() and
                                     unicodedata.category(char)[0] not in ('P', 'Z')))}


def variants(word):
    if len(word) < 2 or ' ' in word:
        return set()
    stem = word.removesuffix('e')
    y = re.sub(r'y$', 'i', word)
    return {word + suffix for suffix in ('s', 'es', 'ed', 'ing')} | {
        stem + 'ed', stem + 'ing', word + word[-1] + 'ed', word + word[-1] + 'ing', y + 'es', y + 'ed'}


def valid_distractors(entry, value):
    word = entry['word']
    if not valid('distractors', value, word):
        return False
    seen = set().union(*(glosses(row['meaning']) for row in entry.get('senses', []) if plain(row.get('meaning'))))
    forms = {normalize(row.get('form')) for row in entry.get('inflections', [])}
    for row in value:
        other = normalize(row['word'])
        meanings = glosses(row['meaning'])
        if other in forms or other in variants(word) or word in variants(other) or not meanings or seen & meanings:
            return False
        seen.update(meanings)
    return True


def bilingual(value, example=False):
    return all(isinstance(row, dict) and plain(row.get('en')) and plain(row.get('zh')) and (
        not example or plain(row.get('highlight')) and row['highlight'] in row['en']) for row in value)


def valid(field, value, word):
    if field == 'phonetic':
        return isinstance(value, dict) and all(
            plain(value.get(key)) or (' ' in word and value.get(key) == '') for key in ('uk', 'us'))
    if field == 'mnemonicTip':
        return plain(value)
    if not isinstance(value, list) or len(value) > 18:
        return False
    if field == 'mnemonicRoots':
        return any(plain(item) and not ROOT_PLACEHOLDER.search(item) for item in value)
    if not all(isinstance(item, dict) for item in value):
        return False
    if field == 'inflections':
        return all(plain(item.get('form')) and plain(item.get('label')) for item in value)
    if not value:
        return False
    if field == 'examples':
        return len(value) >= 2 and len({row.get('en') for row in value if isinstance(row.get('en'), str)}) >= 2 and bilingual(value, True)
    if field == 'phrases':
        return bilingual(value)
    if field == 'examPoints':
        return all(item.get('level') in EXAM_POINT_LEVELS and plain(item.get('content')) for item in value)
    if field == 'senses':
        return all(isinstance(item.get('pos'), str) and plain(item.get('meaning')) and
                   '待生成' not in item['meaning'] for item in value)
    words = [normalize(item.get('word')) for item in value]
    return len(words) == len(set(words)) == 3 and all(w and w != word for w in words) and all(
        plain(item.get('meaning')) and isinstance(item.get('pos'), str) for item in value)


def field_value(entry, field):
    if field in ('mnemonicTip', 'mnemonicRoots'):
        return entry.get('mnemonic', {}).get('tip' if field == 'mnemonicTip' else 'roots')
    return entry.get(field)


def missing(entry, level):
    word = entry['word']
    absent = [field for field in FIELDS if not valid(field, field_value(entry, field), word) or (
        (field == 'examPoints' and not any(row['level'] == level for row in entry[field])) or
        (field == 'distractors' and not valid_distractors(entry, entry[field])))]
    if 'mnemonicRoots' in absent and entry.get('mnemonic', {}).get('noReliableRoots') is True:
        absent.remove('mnemonicRoots')
    return absent


def merge(entry, patch, level, *, reviewed_roots=False):
    for field in missing(entry, level):
        value = patch.get(field)
        if field == 'mnemonicRoots':
            tags = root_tags(value, entry['word'])
            if tags:
                entry.setdefault('mnemonic', {})['roots'] = tags
            elif reviewed_roots and value == [] and plain(patch.get('mnemonicNoReliableRoots')):
                # 旧词库的空数组没有复核证据，只有专项检查才能确认不再补查。
                mnemonic = entry.setdefault('mnemonic', {})
                mnemonic['roots'] = []
                mnemonic['noReliableRoots'] = True
            continue
        if not valid(field, value, entry['word']):
            continue
        if field == 'distractors' and not valid_distractors(entry, value):
            continue
        if field == 'examPoints':
            existing = [row for row in entry.get(field, []) if valid(field, [row], entry['word'])]
            known = {row['level'] for row in existing}
            entry[field] = existing + [row for row in value if row['level'] == level and level not in known][:1]
        elif field == 'mnemonicTip':
            entry.setdefault('mnemonic', {})['tip'] = value
        else:
            entry[field] = value
    return entry


def parse_request(task, content):
    """兼容线上版本的文本格式，新客户端只提交结构化拼写和学段。"""
    if not isinstance(content, str):
        raise ValueError
    if content.startswith('{'):
        data = json.loads(content)
        if not isinstance(data, dict):
            raise ValueError
        level, rows = data.get('level'), data.get('words')
    else:
        match = re.match(r'学段[=：:]([a-z0-9]+)[^\n]*\n', content)
        if not match:
            raise ValueError
        level = match[1]
        tail = content[match.end():]
        rows = tail.splitlines()[0].split(',') if task == 'entries' and tail.strip() else json.loads(tail)
    if level not in LEVELS or not isinstance(rows, list) or not 1 <= len(rows) <= 8:
        raise ValueError
    words = list(dict.fromkeys(normalize(row.get('word') if isinstance(row, dict) else row) for row in rows))
    if not all(words):
        raise ValueError
    return level, words


def build_regenerated_entry(word, patch, level, fallback=None, *, require_complete=False):
    key = normalize(word)
    if not key or level not in LEVELS or not isinstance(patch, dict):
        raise ValueError('词条标识或学段无效')
    prev = fallback if isinstance(fallback, dict) else {}

    raw_senses = patch.get('senses')
    if not valid('senses', raw_senses, key):
        raise ValueError('词条释义格式无效')
    senses = [{'pos': item.get('pos', '').strip(), 'meaning': item['meaning'].strip()} for item in raw_senses]

    raw_phonetic = patch.get('phonetic')
    prev_phonetic = prev.get('phonetic')
    if valid('phonetic', raw_phonetic, key):
        phonetic = {'uk': str(raw_phonetic.get('uk', '')).strip(), 'us': str(raw_phonetic.get('us', '')).strip()}
    elif valid('phonetic', prev_phonetic, key):
        phonetic = {'uk': str(prev_phonetic.get('uk', '')).strip(), 'us': str(prev_phonetic.get('us', '')).strip()}
    else:
        phonetic = {'uk': '', 'us': ''}

    raw_inflections = patch.get('inflections')
    prev_inflections = prev.get('inflections')
    if isinstance(raw_inflections, list) and valid('inflections', raw_inflections, key):
        inflections = [{'form': item['form'].strip(), 'label': item['label'].strip()} for item in raw_inflections[:8]]
    elif isinstance(prev_inflections, list) and valid('inflections', prev_inflections, key):
        inflections = [{'form': item['form'].strip(), 'label': item['label'].strip()} for item in prev_inflections[:8]]
    else:
        inflections = []

    raw_examples = patch.get('examples')
    prev_examples = prev.get('examples')
    if valid('examples', raw_examples, key):
        examples = [
            {'en': item['en'].strip(), 'zh': item['zh'].strip(), 'highlight': item['highlight'].strip()}
            for item in raw_examples[:3]
        ]
    elif require_complete:
        raise ValueError('词条例句不完整')
    elif valid('examples', prev_examples, key):
        examples = [
            {'en': item['en'].strip(), 'zh': item['zh'].strip(), 'highlight': item['highlight'].strip()}
            for item in prev_examples[:3]
        ]
    else:
        examples = []

    raw_phrases = patch.get('phrases')
    prev_phrases = prev.get('phrases')
    if valid('phrases', raw_phrases, key):
        phrases = [{'en': item['en'].strip(), 'zh': item['zh'].strip()} for item in raw_phrases[:6]]
    elif valid('phrases', prev_phrases, key):
        phrases = [{'en': item['en'].strip(), 'zh': item['zh'].strip()} for item in prev_phrases[:6]]
    else:
        phrases = []

    raw_mnemonic = patch.get('mnemonic') if isinstance(patch.get('mnemonic'), dict) else {}
    prev_mnemonic = prev.get('mnemonic') if isinstance(prev.get('mnemonic'), dict) else {}
    raw_tip = patch.get('mnemonicTip', raw_mnemonic.get('tip'))
    if valid('mnemonicTip', raw_tip, key):
        tip = raw_tip.strip()
    elif valid('mnemonicTip', prev_mnemonic.get('tip'), key):
        tip = prev_mnemonic['tip'].strip()
    else:
        tip = ''

    raw_roots = patch.get('mnemonicRoots', raw_mnemonic.get('roots'))
    raw_no_roots = patch.get('mnemonicNoReliableRoots', raw_mnemonic.get('noReliableRoots'))
    tags = root_tags(raw_roots, key)
    mnemonic = {'tip': tip, 'roots': tags}
    if not tags:
        if raw_no_roots is True or plain(raw_no_roots):
            mnemonic['noReliableRoots'] = True
        elif isinstance(raw_roots, list) and not raw_roots and raw_no_roots is None and prev_mnemonic.get('noReliableRoots') is True:
            mnemonic['noReliableRoots'] = True
        elif prev_mnemonic.get('roots') and not isinstance(raw_roots, list):
            prev_tags = root_tags(prev_mnemonic.get('roots'), key)
            if prev_tags:
                mnemonic['roots'] = prev_tags
        elif prev_mnemonic.get('noReliableRoots') is True and not isinstance(raw_roots, list):
            mnemonic['noReliableRoots'] = True

    raw_points = patch.get('examPoints')
    normalized_points = []
    seen_levels = set()
    if isinstance(raw_points, list):
        for item in raw_points:
            if not isinstance(item, dict):
                continue
            item_level = 'kaoyan' if item.get('level') == 'ky' else item.get('level')
            if item_level in EXAM_POINT_LEVELS and plain(item.get('content')) and item_level not in seen_levels:
                normalized_points.append({'level': item_level, 'content': item['content'].strip()})
                seen_levels.add(item_level)
    if isinstance(prev.get('examPoints'), list):
        for item in prev['examPoints']:
            if not isinstance(item, dict):
                continue
            item_level = 'kaoyan' if item.get('level') == 'ky' else item.get('level')
            if item_level in EXAM_POINT_LEVELS and plain(item.get('content')) and item_level not in seen_levels:
                normalized_points.append({'level': item_level, 'content': item['content'].strip()})
                seen_levels.add(item_level)

    entry = {
        'id': key,
        'word': key,
        'phonetic': phonetic,
        'senses': senses,
        'inflections': inflections,
        'mnemonic': mnemonic,
        'examples': examples,
        'phrases': phrases,
        'examPoints': normalized_points[:len(EXAM_POINT_LEVELS)],
        'distractors': [],
    }
    raw_distractors = patch.get('distractors')
    if valid_distractors(entry, raw_distractors):
        entry['distractors'] = [
            {
                'word': normalize(item['word']) or item['word'].strip(),
                'pos': item.get('pos', '').strip(),
                'meaning': item['meaning'].strip(),
            }
            for item in raw_distractors
        ]
    elif valid_distractors(entry, prev.get('distractors')):
        entry['distractors'] = [
            {
                'word': normalize(item['word']) or item['word'].strip(),
                'pos': item.get('pos', '').strip(),
                'meaning': item['meaning'].strip(),
            }
            for item in prev['distractors']
        ]
    return entry


class Vocabulary:
    def __init__(self, path):
        self.path = path
        with closing(self.connect()) as db, db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE IF NOT EXISTS vocabulary (word TEXT PRIMARY KEY, entry TEXT NOT NULL)')
            db.execute(
                '''CREATE TABLE IF NOT EXISTS entry_doubt_records (
                       id INTEGER PRIMARY KEY AUTOINCREMENT,
                       created_at INTEGER NOT NULL,
                       word TEXT NOT NULL,
                       level TEXT NOT NULL,
                       source TEXT NOT NULL,
                       account TEXT,
                       install TEXT,
                       previous_entry TEXT,
                       new_entry TEXT NOT NULL
                   )'''
            )
            db.execute('CREATE INDEX IF NOT EXISTS idx_entry_doubt_word ON entry_doubt_records(word, created_at DESC)')

    def connect(self):
        db = sqlite3.connect(self.path, timeout=5)
        db.execute('PRAGMA cache_size=-1024')
        return db

    def lookup(self, words):
        if not words:
            return {}
        with closing(self.connect()) as db:
            rows = db.execute(f"SELECT word,entry FROM vocabulary WHERE word IN ({','.join('?' for _ in words)})", words)
            return {word: json.loads(entry) for word, entry in rows}

    def search(self, query, limit=30):
        escaped = query.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
        with closing(self.connect()) as db:
            return [row[0] for row in db.execute("SELECT word FROM vocabulary WHERE word LIKE ? ESCAPE '\\' ORDER BY word=? DESC,word LIMIT ?", ('%' + escaped + '%', query, limit))]

    def save(self, patches, level, *, reviewed_roots=False):
        with closing(self.connect()) as db, db:
            # 另一批可能已补齐同一词或另一个学段，写入时重读，避免覆盖。
            db.execute('BEGIN IMMEDIATE')
            for word, patch in patches.items():
                row = db.execute('SELECT entry FROM vocabulary WHERE word=?', (word,)).fetchone()
                entry = json.loads(row[0]) if row else {'id': word, 'word': word}
                self.put(db, word, merge(entry, patch, level, reviewed_roots=reviewed_roots))

    def overwrite(self, word, entry, *, level, source, account=None, install=None, previous_entry=None, record_id=None):
        key = normalize(word)
        if not key:
            raise ValueError('词条标识无效')
        with closing(self.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            if isinstance(record_id, int) and record_id > 0:
                existing_record = db.execute(
                    'SELECT id, new_entry FROM entry_doubt_records WHERE id=? AND word=?',
                    (record_id, key),
                ).fetchone()
                if existing_record:
                    return existing_record[0], json.loads(existing_record[1]), True
            row = db.execute('SELECT entry FROM vocabulary WHERE word=?', (key,)).fetchone()
            prev_json = row[0] if row else (
                json.dumps(previous_entry, ensure_ascii=False, separators=(',', ':')) if isinstance(previous_entry, dict) else None
            )
            new_json = json.dumps(entry, ensure_ascii=False, separators=(',', ':'))
            self.put(db, key, entry)
            cursor = db.execute(
                '''INSERT INTO entry_doubt_records(created_at, word, level, source, account, install, previous_entry, new_entry)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)''',
                (int(time.time()), key, level, source, account, install, prev_json, new_json),
            )
            return cursor.lastrowid, entry, False

    def find_doubt(self, word, record_id):
        key = normalize(word)
        if not key or not isinstance(record_id, int) or record_id <= 0:
            return None
        with closing(self.connect()) as db:
            row = db.execute(
                'SELECT id, new_entry FROM entry_doubt_records WHERE id=? AND word=?',
                (record_id, key),
            ).fetchone()
            return (row[0], json.loads(row[1])) if row else None

    def list_doubts(self, limit=50, word=None):
        cap = max(1, min(200, int(limit)))
        with closing(self.connect()) as db:
            if word:
                key = normalize(word)
                if not key:
                    return []
                rows = db.execute(
                    '''SELECT id, created_at, word, level, source, account, install, previous_entry, new_entry
                       FROM entry_doubt_records WHERE word=? ORDER BY id DESC LIMIT ?''',
                    (key, cap),
                ).fetchall()
            else:
                rows = db.execute(
                    '''SELECT id, created_at, word, level, source, account, install, previous_entry, new_entry
                       FROM entry_doubt_records ORDER BY id DESC LIMIT ?''',
                    (cap,),
                ).fetchall()
        return [
            {
                'id': r[0],
                'createdAt': r[1] * 1000,
                'word': r[2],
                'level': r[3],
                'source': r[4],
                'account': r[5],
                'install': r[6],
                'previousEntry': json.loads(r[7]) if r[7] else None,
                'newEntry': json.loads(r[8]),
            }
            for r in rows
        ]

    @staticmethod
    def put(db, word, entry):
        db.execute('INSERT OR REPLACE INTO vocabulary VALUES (?,?)',
                   (word, json.dumps(entry, ensure_ascii=False, separators=(',', ':'))))

    @staticmethod
    def _normalize_exam_points(entry):
        points = entry.get('examPoints')
        if not isinstance(points, list):
            return entry
        normalized = []
        changed = False
        for item in points:
            if not isinstance(item, dict):
                normalized.append(item)
                continue
            level = 'kaoyan' if item.get('level') == 'ky' else item.get('level')
            if level != item.get('level'):
                changed = True
                normalized.append({**item, 'level': level})
            else:
                normalized.append(item)
        return {**entry, 'examPoints': normalized} if changed else entry

    def seed(self, entries):
        with closing(self.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            for word, seed in entries.items():
                key = normalize(word)
                if not key:
                    raise ValueError(f'无效的词库索引：{word}')
                row = db.execute('SELECT entry FROM vocabulary WHERE word=?', (key,)).fetchone()
                entry = self._normalize_exam_points({**seed, 'id': key, 'word': key})
                if row:
                    current = json.loads(row[0])
                    patch = {field: field_value(current, field) for field in FIELDS}
                    for level in LEVELS:
                        merge(entry, patch, level)
                    if 'mnemonicRoots' in missing(entry, LEVELS[0]) and current.get('mnemonic', {}).get('noReliableRoots') is True:
                        entry.setdefault('mnemonic', {}).update(roots=[], noReliableRoots=True)
                self.put(db, key, entry)
            return db.execute('SELECT count(*) FROM vocabulary').fetchone()[0]


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('database', type=Path)
    parser.add_argument('entries', type=Path)
    args = parser.parse_args()
    print(Vocabulary(args.database).seed(json.loads(args.entries.read_text(encoding='utf-8'))))
