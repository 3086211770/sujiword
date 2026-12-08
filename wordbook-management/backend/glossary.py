"""供点词释义使用的只读中英词典，不占模型额度。"""

import argparse
from contextlib import closing
import csv
import os
from pathlib import Path
import re
import sqlite3

from vocabulary import normalize

POS = re.compile(r'^((?:n|adj|adv|v|vi|vt|prep|pron|conj|int|interj|det|art|num|aux|abbr)\.)\s*', re.I)
HAN = re.compile(r'[\u3400-\u9fff]')


def build(source, target):
    target = Path(target).resolve()
    temporary = target.with_suffix('.building')
    with closing(sqlite3.connect(temporary)) as db, open(source, encoding='utf-8-sig', newline='') as handle:
        db.execute('DROP TABLE IF EXISTS glossary')
        db.execute('CREATE TABLE glossary(word TEXT PRIMARY KEY, phonetic TEXT NOT NULL, translation TEXT NOT NULL) WITHOUT ROWID')
        def rows():
            for row in csv.DictReader(handle):
                word = normalize(row.get('word'))
                translation = '\n'.join(line.strip() for line in (row.get('translation') or '').splitlines()
                                        if HAN.search(line) and not line.lstrip().startswith('[网络]'))
                if word and translation:
                    yield word, (row.get('phonetic') or '').strip()[:100], translation[:1200]
        db.executemany('INSERT OR IGNORE INTO glossary VALUES (?,?,?)', rows())
        db.commit()
        count = db.execute('SELECT count(*) FROM glossary').fetchone()[0]
    os.replace(temporary, target)
    return count


def lookup(path, word):
    path = Path(path).resolve()
    if not path.is_file():
        return None
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro&immutable=1', uri=True)) as db:
        row = db.execute('SELECT phonetic,translation FROM glossary WHERE word=?', (word,)).fetchone()
    if row is None:
        return None
    phonetic, translation = row
    senses = []
    for line in translation.splitlines()[:6]:
        mark = POS.match(line)
        senses.append({'pos': mark[1] if mark else '', 'meaning': line[mark.end():] if mark else line})
    return {'word': word, 'phonetic': phonetic, 'senses': senses}


if __name__ == '__main__':
    caller = argparse.ArgumentParser()
    caller.add_argument('csv')
    caller.add_argument('sqlite')
    args = caller.parse_args()
    print(build(args.csv, args.sqlite))
