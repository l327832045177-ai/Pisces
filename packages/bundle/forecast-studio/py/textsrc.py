# -*- coding: utf-8 -*-
"""通用数据文件解析：把 .txt/.csv/.tsv 摊成「列 + 行 + 按基准日锁定的有效数据窗口」。

支持：
1. 逗号 / 制表符 / 分号 / 竖线分隔表格；
2. 空格对齐多列数值文件（含标准 33 列全年天文潮表：YYYYMMDD + 00~23时逐时潮位 + 4组高低潮时与潮位）；
3. 传入 `--date YYYY-MM-DD` 时，自动在全文件中检索 [D-2天 .. D+7天] 时间窗口内的全部行返回，避免 365 行常驻文件只看前 5 行导致漏数。

用法:
  python textsrc.py <file> [--date YYYY-MM-DD] [--full] [--columns]
"""
import csv
import datetime as dt
import io
import json
import os
import re
import sys

MAX_ROWS = 10000


def sniff_delimiter(sample):
    counts = {',': sample.count(','), '\t': sample.count('\t'),
              ';': sample.count(';'), '|': sample.count('|')}
    best = max(counts, key=counts.get)
    return best if counts[best] > 0 else None


def to_number(text):
    t = str(text).strip().replace('，', '').replace(',', '')
    if not t:
        return None
    try:
        return float(t)
    except ValueError:
        return None


def read_text(path):
    raw = open(path, 'rb').read()
    for enc in ('utf-8-sig', 'utf-8', 'gb18030', 'big5'):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode('utf-8', errors='replace')


def numeric_ratio(cells):
    nums = sum(1 for c in cells if to_number(c) is not None)
    return nums / max(1, len(cells))


def parse_delimited_table(text, delim):
    rows = []
    reader = csv.reader(io.StringIO(text), delimiter=delim)
    for row in reader:
        cells = [c.strip() for c in row]
        if not any(cells):
            continue
        rows.append(cells)
        if len(rows) >= MAX_ROWS:
            break
    if not rows:
        return [], []
    has_header = numeric_ratio(rows[0]) < 0.5
    if has_header:
        columns = rows[0]
        body = rows[1:]
    else:
        columns = ['第%d列' % (i + 1) for i in range(len(rows[0]))]
        body = rows
    width = len(columns)
    body = [(r + [''] * width)[:width] for r in body[:MAX_ROWS]]
    return columns, body


def is_tide_time_token(tok):
    s = str(tok).strip()
    if s in ('-', '--', '---', '----', '/'):
        return True
    if re.match(r'^\d{1,2}:\d{2}$', s):
        return True
    return False


def is_tide_val_token(tok):
    s = str(tok).strip()
    if s in ('-', '--', '---', '----', '/'):
        return True
    return to_number(s) is not None


def parse_whitespace_table(text):
    """基于列类型签名识别空格对齐多列文件（不写死固定列数，支持前导站名说明行、逐时列与高低潮对自动推断）。"""
    raw_lines = [l.strip() for l in text.splitlines() if l.strip()]
    if not raw_lines:
        return None, None, []

    tokenized_all = [re.split(r'\s+', l) for l in raw_lines[:MAX_ROWS]]
    # 允许文件顶部存在 1~5 行站点/高程说明头（列数明显少于数据体）
    meta_lines = []
    start_idx = 0
    if len(tokenized_all) > 6:
        tail_lens = [len(t) for t in tokenized_all[5:min(25, len(tokenized_all))]]
        body_mode = max(set(tail_lens), key=tail_lens.count)
        if body_mode >= 4:
            while start_idx < min(5, len(tokenized_all)) and len(tokenized_all[start_idx]) < body_mode - 1:
                meta_lines.append(raw_lines[start_idx])
                start_idx += 1

    tokenized = tokenized_all[start_idx:]
    sample = tokenized[:min(15, len(tokenized))]
    lengths = [len(t) for t in sample]
    if not lengths or min(lengths) < 3:
        return None, None, meta_lines

    mode_len = max(set(lengths), key=lengths.count)
    if sum(1 for x in lengths if abs(x - mode_len) <= 1) < len(sample) * 0.8:
        return None, None, meta_lines

    has_header = numeric_ratio(tokenized[0]) < 0.45 and not re.match(r'^\d{8}$|^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$', tokenized[0][0])
    if has_header:
        cols = tokenized[0]
        raw_body = tokenized[1:]
        w = len(cols)
        return cols, [(r + [''] * w)[:w] for r in raw_body], meta_lines

    # 跨全文件均匀抽样（避免全日潮站年初连续 20 天无第二次高低潮全是 '-' 导致漏判列类型）
    stride = max(1, len(tokenized) // 80)
    body_sample = tokenized[::stride][:80]
    first_is_date = all(
        len(t) >= mode_len and re.match(r'^\d{8}$|^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$', t[0])
        for t in body_sample
    )
    if first_is_date and mode_len >= 9:
        # 从末尾向前回溯识别连续的「(时刻 HH:MM | 缺测, 数值 | 缺测)」成对列（含全年缺测 '-' 占位对）
        pair_cnt = 0
        has_any_colon_pair = False
        pos = mode_len - 2
        while pos >= 1:
            col_time_ok = all(is_tide_time_token(t[pos]) for t in body_sample if len(t) > pos)
            col_all_dash = all(str(t[pos]).strip() in ('-', '--', '---', '----', '/') for t in body_sample if len(t) > pos)
            col_has_colon = any(':' in str(t[pos]) for t in body_sample if len(t) > pos)
            col_val_ok = all(is_tide_val_token(t[pos + 1]) for t in body_sample if len(t) > pos + 1)
            if col_time_ok and (col_has_colon or col_all_dash) and col_val_ok:
                if col_has_colon:
                    has_any_colon_pair = True
                pair_cnt += 1
                pos -= 2
            else:
                break

        hourly_cnt = mode_len - 1 - pair_cnt * 2
        if has_any_colon_pair and pair_cnt >= 1 and hourly_cnt in (0, 24):
            cols = ['日期']
            if hourly_cnt == 24:
                cols += ['%02d时' % h for h in range(24)]
            if pair_cnt == 4:
                cols += [
                    '第1次高潮时', '第1次高潮位(cm)',
                    '第1次低潮时', '第1次低潮位(cm)',
                    '第2次高潮时', '第2次高潮位(cm)',
                    '第2次低潮时', '第2次低潮位(cm)',
                ]
            else:
                for p in range(1, pair_cnt + 1):
                    cols += ['极值%d时刻' % p, '极值%d数值' % p]
            return cols, [(t + [''] * mode_len)[:mode_len] for t in tokenized], meta_lines

    cols = ['第%d列' % (i + 1) for i in range(mode_len)]
    return cols, [(r + [''] * mode_len)[:mode_len] for r in tokenized], meta_lines


def parse_lines(text):
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    return ['行'], [[l] for l in lines[:MAX_ROWS]], lines


def summarize(columns, rows):
    numeric = {}
    for i, col in enumerate(columns):
        vals = []
        for r in rows:
            if i < len(r):
                v = to_number(r[i])
                if v is not None:
                    vals.append(v)
        if vals:
            numeric[col] = {'min': min(vals), 'max': max(vals), 'count': len(vals)}
    return numeric


def extract_date_window_rows(rows, base_date_str):
    """提取 [baseDate - 2天 .. baseDate + 7天] 窗口内的匹配行。"""
    m = re.match(r'^(\d{4})-(\d{1,2})-(\d{1,2})$', str(base_date_str or '').strip())
    if not m or not rows:
        return None, []
    base = dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    start = base - dt.timedelta(days=2)
    end = base + dt.timedelta(days=7)

    exact_tokens = set()
    regex_parts = []
    cur = start
    while cur <= end:
        y, mo, d = cur.year, cur.month, cur.day
        exact_tokens.add('%04d%02d%02d' % (y, mo, d))
        exact_tokens.add('%04d-%02d-%02d' % (y, mo, d))
        exact_tokens.add('%04d/%02d/%02d' % (y, mo, d))
        exact_tokens.add('%04d.%02d.%02d' % (y, mo, d))
        exact_tokens.add('%04d-%d-%d' % (y, mo, d))
        exact_tokens.add('%04d/%d/%d' % (y, mo, d))
        exact_tokens.add('%04d年%02d月%02d日' % (y, mo, d))
        exact_tokens.add('%04d年%d月%d日' % (y, mo, d))
        regex_parts.append(r'(?<!\d)%04d[-/.年]?0?%d[-/.月]?0?%d日?(?!\d)' % (y, mo, d))
        cur += dt.timedelta(days=1)

    combined_re = re.compile('|'.join(regex_parts))
    matched = []
    for r in rows:
        first_cell = str(r[0]).strip() if r else ''
        if first_cell in exact_tokens:
            matched.append(r)
            continue
        joined = ' '.join(str(c) for c in r[:4])
        if combined_re.search(joined):
            matched.append(r)
        if len(matched) >= 240:
            break

    win_str = '%s ~ %s' % (start.isoformat(), end.isoformat())
    return win_str, matched


def main():
    if len(sys.argv) < 2:
        print(json.dumps({'error': '缺少文件路径'}, ensure_ascii=False))
        raise SystemExit(1)
    path = sys.argv[1]
    if not os.path.exists(path):
        print(json.dumps({'error': '文件不存在: ' + path}, ensure_ascii=False))
        raise SystemExit(1)

    base_date = ''
    if '--date' in sys.argv:
        idx = sys.argv.index('--date')
        if idx + 1 < len(sys.argv):
            base_date = sys.argv[idx + 1]

    text = read_text(path)
    delim = sniff_delimiter(text[:4000])

    columns, rows, raw_lines, meta_lines = [], [], None, []
    kind = 'table'
    if delim:
        columns, rows = parse_delimited_table(text, delim)
    if not columns or (len(columns) <= 1 and delim is None):
        ws_cols, ws_rows, meta_lines = parse_whitespace_table(text)
        if ws_cols and ws_rows:
            columns, rows = ws_cols, ws_rows
            kind = 'table'
        else:
            columns, rows, raw_lines = parse_lines(text)
            kind = 'lines'

    if '--columns' in sys.argv:
        print(json.dumps({'columns': columns, 'rowCount': len(rows)}, ensure_ascii=False))
        return

    out = {
        'file': os.path.basename(path),
        'kind': kind,
        'delimiter': {',': 'comma', '\t': 'tab', ';': 'semicolon', '|': 'pipe'}.get(delim, 'whitespace' if kind == 'table' else ''),
        'columns': columns,
        'rowCount': len(rows),
        'numeric': summarize(columns, rows),
        'preview': rows[:5],
    }
    if meta_lines:
        out['meta'] = meta_lines

    if base_date:
        win_str, matched = extract_date_window_rows(rows, base_date)
        if matched:
            out['matchedDateWindow'] = win_str
            out['matchedRows'] = matched
        elif len(rows) <= 60:
            out['allRows'] = rows
    elif len(rows) <= 50:
        out['allRows'] = rows

    if '--full' in sys.argv:
        out['rows'] = rows
    elif raw_lines and 'matchedRows' not in out:
        out['text'] = '\n'.join(raw_lines[:60])

    print(json.dumps(out, ensure_ascii=False))


if __name__ == '__main__':
    main()
