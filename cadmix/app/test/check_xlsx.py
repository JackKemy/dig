"""xlsx をほかのソフト（openpyxl）で開いて、中身を JSON で出す。
使い方：python3 -I test/check_xlsx.py ファイル.xlsx"""
import json
import sys

import openpyxl


def trim(row):
    """行の後ろの空のセルを落とす（openpyxl は一番長い行に合わせて None で埋めるため）"""
    row = list(row)
    while row and row[-1] is None:
        row.pop()
    return row


wb = openpyxl.load_workbook(sys.argv[1])
print(json.dumps({
    "sheets": wb.sheetnames,
    "rows": {ws.title: [trim(row) for row in ws.iter_rows(values_only=True)] for ws in wb.worksheets},
}, ensure_ascii=False))
