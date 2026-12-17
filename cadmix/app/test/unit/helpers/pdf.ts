// 試験用の小さな PDF（線・文字「事務所」・回転・パスワード付き・画像だけ）を、その場で作る
/** 試験用の小さな PDF を作る。pages の content は PDF の描く命令 */
/** image：ページに小さな画像（/Im1、灰色 1×1）を持たせる（スキャンした図のような、絵だけの PDF を作るため） */
export function makePdf(pages: { content: string; rotate?: number; box?: [number, number]; image?: boolean }[], opts: { encrypt?: boolean } = {}): Uint8Array {
  const objs: string[] = [];
  const add = (body: string) => { objs.push(body); return objs.length; };
  const catalog = add(''); // 後で埋める
  const pagesId = add('');
  const toUni = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange 3 beginbfchar <0001> <4E8B> <0002> <52D9> <0003> <6240> endbfchar endcmap CMapName currentdict /CMap defineresource pop end end';
  const cmap = add(`<< /Length ${toUni.length} >>\nstream\n${toUni}\nendstream`);
  const cid = add('<< /Type /Font /Subtype /CIDFontType2 /BaseFont /TestGothic /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor << /Type /FontDescriptor /FontName /TestGothic /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >> /DW 1000 >>');
  const font = add(`<< /Type /Font /Subtype /Type0 /BaseFont /TestGothic /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${cmap} 0 R >>`);
  const img = pages.some((p) => p.image) ? add('<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\nA\nendstream') : 0;
  const kids: number[] = [];
  for (const p of pages) {
    const s = add(`<< /Length ${p.content.length} >>\nstream\n${p.content}\nendstream`);
    const [w, h] = p.box ?? [1190.55, 841.89];
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${w} ${h}] ${p.rotate ? `/Rotate ${p.rotate} ` : ''}/Resources << /Font << /F1 ${font} 0 R >>${p.image ? ` /XObject << /Im1 ${img} 0 R >>` : ''} >> /Contents ${s} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const enc = opts.encrypt ? add(`<< /Filter /Standard /V 1 /R 2 /O <${'ab'.repeat(32)}> /U <${'cd'.repeat(32)}> /P -4 >>`) : 0;
  let out = '%PDF-1.7\n';
  const offs: number[] = [];
  objs.forEach((b, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${b}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R${enc ? ` /Encrypt ${enc} 0 R /ID [<${'01'.repeat(16)}> <${'01'.repeat(16)}>]` : ''} >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

