"""学习 Agent 的受限工具：所有私有数据与撤销记录均按账号隔离。"""
import json
from pathlib import Path
import re
import secrets
from functools import lru_cache
from accounts import AccountError


def tool(name, description, properties=None, required=None):
    return {'type': 'function', 'function': {'name': name, 'description': description,
        'parameters': {'type': 'object', 'properties': properties or {}, 'required': required or [], 'additionalProperties': False}}}


TEXT = {'type': 'string', 'maxLength': 160}
TOOLS = [
    tool('search_words', '在云端公共词书和我的词书中查词或模糊搜索', {'query': TEXT}, ['query']),
    tool('get_word_detail', '查询云端单词释义和例句', {'word': TEXT}, ['word']),
    tool('list_wordbooks', '列出本机词书和公共词书'),
    tool('get_wordbook', '分页读取本机或公共词书内容', {'bookId': TEXT, 'offset': {'type': 'integer', 'minimum': 0}}, ['bookId']),
    tool('create_wordbook', '在本机新建词书，需要用户确认，可直接附带要加入的单词',
         {'name': TEXT, 'words': {'type': 'array', 'items': TEXT, 'maxItems': 100}}, ['name']),
    tool('add_words_to_wordbook', '批量加入本机词书，需要用户确认，重复词不再添加',
         {'bookId': TEXT, 'words': {'type': 'array', 'items': TEXT, 'minItems': 1, 'maxItems': 100}}, ['bookId', 'words']),
    tool('get_study_profile', '读取学习档案、薄弱词和记忆'),
    tool('get_study_stats', '读取今日与累计学习统计'),
    tool('save_learning_preference', '用户明确表达学习偏好时记录并同步档案，需要确认',
         {'memory': {'type': 'string', 'maxLength': 240}}, ['memory']),
    tool('render_a2ui', '在聊天中渲染原生交互卡片（A2UI v1.0，支持 Text/Column/Row/Card/Button/Divider/Progress/Metric/Chart/Slider/ChoicePicker/CheckBox/Suggestions/Tabs/List/TextField）。支持 {"path":"/xxx"} 双向数据绑定（如 Slider 与 Chart 同路径实时联动）及 Suggestions 预设追问。同一卡片始终使用相同 surfaceId，先 createSurface 再 updateComponents（含 root 组件），传入已有 surfaceId 可原位更新。',
         {'messages': {'type': 'array', 'items': {'type': 'object'}, 'minItems': 1, 'maxItems': 40},
          'surfaceId': {'type': 'string', 'maxLength': 80}}, ['messages']),
]
NAMES = {item['function']['name'] for item in TOOLS}


def init_schema(db):
    db.execute('CREATE TABLE IF NOT EXISTS agent_books (account TEXT, id TEXT, name TEXT, words TEXT, PRIMARY KEY(account,id))')
    db.execute('CREATE TABLE IF NOT EXISTS agent_actions (account TEXT, id TEXT, book TEXT, before_words TEXT, after_words TEXT, undone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(account,id))')
    db.execute('CREATE TABLE IF NOT EXISTS agent_sessions (account TEXT, id TEXT, payload TEXT, updated INTEGER, PRIMARY KEY(account,id))')

def write_audit(db, account, request_id, tool_name, status, elapsed, result, stamp):
    db.execute('''CREATE TABLE IF NOT EXISTS agent_tool_audit (
                  subject TEXT, request_id TEXT, tool TEXT, status TEXT, elapsed_ms INTEGER,
                  recorded INTEGER, result TEXT, PRIMARY KEY(subject,request_id,status))''')
    if 'result' not in {row[1] for row in db.execute('PRAGMA table_info(agent_tool_audit)')}:
        db.execute('ALTER TABLE agent_tool_audit ADD COLUMN result TEXT')
    db.execute('''INSERT OR IGNORE INTO agent_tool_audit
                  (subject,request_id,tool,status,elapsed_ms,recorded,result) VALUES (?,?,?,?,?,?,?)''',
               (account, request_id, tool_name, status, elapsed, stamp, json.dumps(result, ensure_ascii=False)))


def profile_history(accounts, install, session, ip, session_id):
    with accounts.transaction() as db:
        kind, account, _ = accounts.identity(db, install, session, ip)
        if kind != 'account':
            raise AccountError(403, 'STUDY_SUBSCRIPTION_REQUIRED', '请先登录账号使用个人知识档案')
        trial = accounts.study_profile_trial(db, account)
        if not accounts.can_use_study_profile(db, account) and not trial['anyRemaining'] and trial['chat']['used'] <= 0:
            raise AccountError(403, 'STUDY_SUBSCRIPTION_REQUIRED', '请登录拥有学习档案权益的账号')
        init_schema(db)
        row = db.execute('SELECT payload FROM agent_sessions WHERE account=? AND id=?', (account, session_id)).fetchone()
    stored = json.loads(row[0]) if row else {}
    history = stored.get('messages', []) if stored.get('profile', True) is True else []
    recent = [{'role': message['role'], 'content': message['content'][:4000]}
              for message in history[-12:] if isinstance(message, dict)
              and message.get('role') in ('user', 'assistant') and isinstance(message.get('content'), str)]
    return account, recent


@lru_cache(maxsize=1)
def public_books():
    path = Path(__file__).with_name('cloud_books.json')
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else []


def words_arg(value):
    if not isinstance(value, list) or len(value) > 100 or any(not isinstance(w, str) for w in value):
        raise ValueError('每次最多添加 100 个词')
    words = list(dict.fromkeys(w.strip().lower() for w in value if isinstance(w, str)))
    if any(not re.fullmatch(r"[a-z]+(?:[- '][a-z]+)*", w) or len(w) > 80 for w in words):
        raise ValueError('单词格式无效')
    return words


def execute(accounts, install, token, ip, name, args, vocabulary=None, confirmed=False, request_id=None):
    if not isinstance(name, str) or name not in NAMES | {'undo', 'sessions-list', 'sessions-save', 'audit-local'} or not isinstance(args, dict):
        raise ValueError('工具参数无效')
    if name in NAMES:
        schema = next(t['function']['parameters'] for t in TOOLS if t['function']['name'] == name)
        if any(k not in schema['properties'] for k in args) or any(k not in args for k in schema['required']):
            raise ValueError('工具参数缺失或不受支持')
        for key, value in args.items():
            spec = schema['properties'][key]
            if spec['type'] == 'string' and (not isinstance(value, str) or len(value) > spec.get('maxLength', 160)):
                raise ValueError('文本参数无效')
            if spec['type'] == 'integer' and (type(value) is not int or value < spec.get('minimum', 0)):
                raise ValueError('数值参数无效')
    with accounts.transaction() as db:
        kind, account, _ = accounts.identity(db, install, token, ip)
        if name == 'audit-local':
            tool_name = args.get('tool')
            status = args.get('status')
            elapsed = args.get('elapsedMs')
            if (kind not in ('account', 'install') or not isinstance(tool_name, str) or tool_name not in NAMES
                    or status not in ('success', 'failed', 'cancelled', 'undone', 'running', 'confirm')
                    or type(elapsed) is not int or not 0 <= elapsed <= 900_000
                    or not isinstance(request_id, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,100}', request_id)):
                raise ValueError('工具审计记录无效')
            result = args.get('result', {})
            if (not isinstance(result, dict) or len(json.dumps(result, ensure_ascii=False)) > 3500 or
                    set(result) - {'bookId', 'wordCount', 'addedCount', 'source', 'errorType'}):
                raise ValueError('工具审计结果无效')
            write_audit(db, account, request_id, tool_name, status, elapsed, result, int(accounts.clock()))
            return {'recorded': True}
        if kind != 'account':
            raise AccountError(401, 'SESSION_REQUIRED', '请先登录使用云端工具')
        init_schema(db)
        if name == 'sessions-list':
            requested = args.get('profile', True)
            if not isinstance(requested, bool):
                raise ValueError('会话范围无效')
            if requested is True:
                trial = accounts.study_profile_trial(db, account)
                if not accounts.can_use_study_profile(db, account) and not trial['anyRemaining'] and trial['chat']['used'] <= 0:
                    raise AccountError(403, 'STUDY_SUBSCRIPTION_REQUIRED', '请登录拥有学习档案权益的账号')
            rows = db.execute('SELECT payload FROM agent_sessions WHERE account=? ORDER BY updated DESC LIMIT 60', (account,))
            sessions = [json.loads(row[0]) for row in rows]
            sessions = [item for item in sessions if item.get('profile', True) is requested]
            return {'sessions': sessions[:30]}
        if name == 'sessions-save':
            session = args.get('session')
            if not isinstance(session, dict) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', str(session.get('id', ''))):
                raise ValueError('会话格式无效')
            profile = session.get('profile', True)
            if not isinstance(profile, bool):
                raise ValueError('会话范围无效')
            if profile:
                trial = accounts.study_profile_trial(db, account)
                if not accounts.can_use_study_profile(db, account) and not trial['anyRemaining'] and trial['chat']['used'] <= 0:
                    raise AccountError(403, 'STUDY_SUBSCRIPTION_REQUIRED', '请登录拥有学习档案权益的账号')
            raw = json.dumps(session, ensure_ascii=False)
            if len(raw) > 100000:
                raise ValueError('会话内容过长')
            db.execute('INSERT OR REPLACE INTO agent_sessions VALUES (?,?,?,?)', (account, session['id'], raw, int(accounts.clock())))
            db.execute('DELETE FROM agent_sessions WHERE account=? AND id NOT IN (SELECT id FROM agent_sessions WHERE account=? ORDER BY updated DESC LIMIT 30)', (account, account))
            return {'saved': True}
        own = [{'id': row[0], 'name': row[1], 'words': json.loads(row[2]), 'writable': True}
               for row in db.execute('SELECT id,name,words FROM agent_books WHERE account=?', (account,))]
        books = [*public_books(), *own]
        if name == 'undo':
            action = db.execute('SELECT book,before_words,after_words,undone FROM agent_actions WHERE account=? AND id=?', (account, args.get('actionId'))).fetchone()
            if not action or action[3]:
                raise ValueError('撤销记录不存在或已撤销')
            current = db.execute('SELECT words FROM agent_books WHERE account=? AND id=?', (account, action[0])).fetchone()
            if not current or current[0] != action[2]:
                raise ValueError('词书已有后续修改，请先撤销后续操作')
            if action[1] is None:
                db.execute('DELETE FROM agent_books WHERE account=? AND id=?', (account, action[0]))
            else:
                db.execute('UPDATE agent_books SET words=? WHERE account=? AND id=?', (action[1], account, action[0]))
            db.execute('UPDATE agent_actions SET undone=1 WHERE account=? AND id=?', (account, args.get('actionId')))
            return {'undone': True, 'bookId': action[0], 'words': json.loads(action[1]) if action[1] else None}
        if name == 'list_wordbooks':
            return {'books': [{k: v for k, v in b.items() if k != 'words'} | {'count': len(b['words'])} for b in books]}
        if name in ('get_study_profile', 'get_study_stats', 'save_learning_preference'):
            raise ValueError('请使用学习档案授权接口')
        if name in ('create_wordbook', 'add_words_to_wordbook'):
            if confirmed is not True:
                raise ValueError('请先在界面确认词书修改')
            if not isinstance(request_id, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,100}', request_id):
                raise ValueError('操作标识无效')
            prior = db.execute('SELECT book,undone FROM agent_actions WHERE account=? AND id=?', (account, request_id)).fetchone()
            if prior:
                if prior[1]:
                    raise ValueError('此操作已撤销，不能重复提交')
                return {'bookId': prior[0], 'actionId': request_id, 'alreadyApplied': True}
            accounts.limit(db, 'agent-write', account, int(accounts.clock()) // 86400 * 86400, 100)
            words = words_arg(args.get('words', []))
            if name == 'create_wordbook':
                title = args.get('name')
                if not isinstance(title, str) or not 1 <= len(title.strip()) <= 80:
                    raise ValueError('词书名称须为 1 到 80 字')
                if len(own) >= 100:
                    raise ValueError('云端词书数量已达上限')
                book_id, before = 'agent-' + secrets.token_hex(12), None
                after = json.dumps(words)
                db.execute('INSERT INTO agent_books VALUES (?,?,?,?)', (account, book_id, title.strip(), after))
            else:
                if not words:
                    raise ValueError('请选择要加入的单词')
                book_id = args.get('bookId')
                row = db.execute('SELECT words FROM agent_books WHERE account=? AND id=?', (account, book_id)).fetchone()
                if not row:
                    raise AccountError(404, 'BOOK_NOT_FOUND', '词书不存在或不可修改')
                before = row[0]
                combined = list(dict.fromkeys([*json.loads(before), *words]))
                if len(combined) > 20000:
                    raise ValueError('词书最多包含 20000 个词')
                after = json.dumps(combined)
                db.execute('UPDATE agent_books SET words=? WHERE account=? AND id=?', (after, account, book_id))
            db.execute('INSERT INTO agent_actions(account,id,book,before_words,after_words) VALUES (?,?,?,?,?)', (account, request_id, book_id, before, after))
            return {'bookId': book_id, 'actionId': request_id, 'words': words, 'added': len(json.loads(after)) - len(json.loads(before or '[]'))}
        if name == 'get_wordbook':
            book = next((b for b in books if b['id'] == args.get('bookId')), None)
            offset = args.get('offset', 0)
            if not book or type(offset) is not int or offset < 0:
                raise ValueError('词书或页码无效')
            page = book['words'][offset:offset + 100]
            return {**book, 'words': page, 'entries': vocabulary.lookup(page) if vocabulary else {}, 'total': len(book['words']), 'nextOffset': offset + 100 if offset + 100 < len(book['words']) else None}
        query = args.get('query' if name == 'search_words' else 'word', '')
        if not isinstance(query, str) or not 1 <= len(query.strip()) <= 160:
            raise ValueError('请输入查询词')
        query = query.strip().lower()
        words = list(dict.fromkeys(w for b in books for w in b['words'] if query in w))[:30] if name == 'search_words' else [query]
        if name == 'search_words' and vocabulary:
            words = list(dict.fromkeys([*vocabulary.search(query), *words]))[:30]
        entries = vocabulary.lookup(words) if vocabulary else {}
        if name == 'search_words':
            return {'words': [{'word': w, 'entry': entries.get(w)} for w in words]}
        return {'word': query, 'entry': entries.get(query), 'source': '云端词库'}
