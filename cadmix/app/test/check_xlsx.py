"""xlsx をほかのソフト（openpyxl）で開いて、中身を JSON で出す。
使い方：python3 -I test/check_xlsx.py ファイル.xlsx"""
import json
import sys
import warnings

import openpyxl


def trim(row):
    """行の後ろの空のセルを落とす（openpyxl は一番長い行に合わせて None で埋めるため）"""
    row = list(row)
    while row and row[-1] is None:
        row.pop()
    return row


with warnings.catch_warnings(record=True) as caught:
    warnings.simplefilter("always")
    wb = openpyxl.load_workbook(sys.argv[1])
print(json.dumps({
    "warnings": [str(w.message) for w in caught],
    "sheets": wb.sheetnames,
    "rows": {ws.title: [trim(row) for row in ws.iter_rows(values_only=True)] for ws in wb.worksheets},
}, ensure_ascii=False))
