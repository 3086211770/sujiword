"""公共词条查找。用户私有词书由应用本地存储处理。"""

from contextlib import closing
import json
import sqlite3
import threading
import time
import unicodedata

from vocabulary import normalize

_INDEX_LOCK = threading.Lock()
_INDEX_CACHE = {}


def _extract_fields(raw_entry):
    try:
        data = json.loads(raw_entry)
    except ValueError:
        return '', '', '', ''
    meanings = '\n'.join(
        str(item.get('meaning', '')).lower()
        for item in (data.get('senses') or [])
        if isinstance(item, dict)
    )
    mnemonic = data.get('mnemonic') if isinstance(data.get('mnemonic'), dict) else {}
    roots = '\n'.join(str(item).lower() for item in (mnemonic.get('roots') or []))
    phrases = '\n'.join(
        f"{item.get('en', '')}\t{item.get('zh', '')}".lower()
        for item in (data.get('phrases') or [])
        if isinstance(item, dict)
    )
    examples = '\n'.join(
        f"{item.get('en', '')}\t{item.get('zh', '')}".lower()
        for item in (data.get('examples') or [])
        if isinstance(item, dict)
    )
    return meanings, roots, phrases, examples


def _file_sig(path):
    try:
        st = path.stat()
        return (st.st_mtime_ns, st.st_size)
    except OSError:
        return None


def _get_search_index(vocabulary):
    main_sig = _file_sig(vocabulary.path)
    wal_sig = _file_sig(vocabulary.path.with_name(vocabulary.path.name + '-wal'))
    sig = (main_sig, wal_sig) if main_sig is not None else None
    with _INDEX_LOCK:
        cached = _INDEX_CACHE.get(vocabulary.path)
        if cached and sig is not None and cached[0] == sig:
            return cached[1]
        with closing(vocabulary.connect()) as db:
            count = db.execute('SELECT COUNT(*) FROM vocabulary').fetchone()[0]
            if cached and sig is None and cached[0] == (None, count):
                return cached[1]
            rows = db.execute('SELECT word, entry FROM vocabulary ORDER BY word').fetchall()
        items = [(word, *_extract_fields(raw)) for word, raw in rows]
        _INDEX_CACHE[vocabulary.path] = (sig if sig is not None else (None, count), items)
        return items


def _terms(value, maximum, exact=False):
    if not isinstance(value, list) or not 1 <= len(value) <= maximum:
        raise ValueError('词典检索参数无效')
    if any(not isinstance(item, str) or not 1 <= len(item.strip()) <= 160 for item in value):
        raise ValueError('词典检索词无效')
    if exact:
        return list(dict.fromkeys(normalize(item) for item in value))
    return list(dict.fromkeys(unicodedata.normalize('NFKC', item).strip().lower() for item in value))


def lookup(vocabulary, data):
    if not isinstance(data, dict) or set(data) not in ({'words'}, {'queries'}, {'queries', 'limit'}):
        raise ValueError('词典检索参数无效')
    if 'words' in data:
        words = _terms(data['words'], 64, exact=True)
        entries = vocabulary.lookup(words)
        return [entries[word] for word in words if word in entries]
    terms = _terms(data['queries'], 12)
    limit = data.get('limit', 12)
    if type(limit) is not int or not 1 <= limit <= 30:
        raise ValueError('词典检索上限无效')
    found = {}
    items = _get_search_index(vocabulary)
    for term in terms:
        if not term:
            continue
        # 词形和释义优先，构词、搭配及例句作为补充证据。
        for word, meanings, roots, phrases, examples in items:
            if word == term:
                score = 12
            elif word.startswith(term):
                score = 9
            elif term in meanings:
                score = 7
            elif term in roots:
                score = 6
            elif term in word:
                score = 5
            elif term in phrases:
                score = 4
            elif term in examples:
                score = 2
            else:
                continue
            if word not in found or score > found[word]:
                found[word] = score
    ordered = sorted(found.items(), key=lambda item: (-item[1], item[0]))[:limit]
    if not ordered:
        return []
    entries = vocabulary.lookup([word for word, _ in ordered])
    return [entries[word] for word, _ in ordered if word in entries]


def ready(root, vocabulary):
    if vocabulary is None or not vocabulary.path.is_file():
        return {'ready': False}
    try:
        release = json.loads((root / 'public-vocabulary-release.json').read_bytes())
    except (OSError, ValueError):
        release = {}
    return {'ready': True, 'version': release.get('version'), 'total': release.get('total')}


def serve_lookup(handler, vocabulary, limit, encode):
    if vocabulary is None:
        return handler.error(503, '公共词库暂不可用')
    if not limit.acquire(timeout=1.5):
        return handler.error(429, '词库查询繁忙，请稍后重试')
    try:
        length = int(handler.headers.get('Content-Length', '0'))
        if not 0 < length <= 16_000:
            return handler.error(400, '词典检索请求无效')
        handler.connection.settimeout(5)
        data = json.loads(handler.rfile.read(length))
        stream = isinstance(data, dict) and data.pop('stream', False)
        if type(stream) is not bool or stream and 'words' not in data:
            return handler.error(400, '词典流式参数无效')
        entries = lookup(vocabulary, data)
    except (OSError, ValueError, RecursionError):
        return handler.error(400, '词典检索请求无效')
    except sqlite3.Error:
        return handler.error(503, '公共词库暂不可用')
    finally:
        limit.release()
    if not stream:
        return handler.send_data(200, encode({'entries': entries}))
    handler.close_connection = True
    handler.send_response(200)
    handler.send_header('Content-Type', 'application/x-ndjson; charset=utf-8')
    handler.send_header('Cache-Control', 'no-store')
    handler.send_header('X-Accel-Buffering', 'no')
    handler.send_header('Connection', 'close')
    handler.end_headers()
    try:
        for index, entry in enumerate(entries):
            if index:
                # 每个请求由独立线程送出，等待期间查询名额和数据库连接已释放。
                time.sleep(0.035)
            handler.wfile.write(encode({'entry': entry}) + b'\n')
            handler.wfile.flush()
        handler.wfile.write(encode({'done': True}) + b'\n')
        handler.wfile.flush()
    except OSError:
        return
