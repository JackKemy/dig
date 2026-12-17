// 試験用の IFC を、その場で作る（ほかのソフトの IFC のように Pset_CADMIX の無い物）
/** n 本の管をジグザグにつなぎ、曲がり角ごとにエルボ（.BEND.）を置いた IFC4（mm）。大きなファイルの速さを見るため */
export function zigzagIfc(n: number): string {
  const L: string[] = [
    'ISO-10303-21;', 'HEADER;', "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;',
    '#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);', '#2=IFCUNITASSIGNMENT((#1));', "#3=IFCPROJECT('p',$,'P',$,$,$,$,$,#2);",
  ];
  let id = 10;
  const P = (i: number) => [Math.floor((i + 1) / 2) * 1000, Math.floor(i / 2) * 1000];
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) { const [x, y] = P(i); pts.push(id); L.push(`#${id++}=IFCCARTESIANPOINT((${x}.,${y}.,0.));`); }
  for (let i = 0; i < n; i++) {
    const pl = id++, sd = id++, sr = id++, ps = id++;
    L.push(`#${pl}=IFCPOLYLINE((#${pts[i]},#${pts[i + 1]}));`, `#${sd}=IFCSWEPTDISKSOLID(#${pl},57.,$,$,$);`,
      `#${sr}=IFCSHAPEREPRESENTATION($,'Body','AdvancedSweptSolid',(#${sd}));`, `#${ps}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${sr}));`,
      `#${id++}=IFCPIPESEGMENT('s${i}',$,'Pipe',$,$,$,#${ps},$,.RIGIDSEGMENT.);`);
  }
  for (let i = 1; i < n; i++) {
    const ax = id++, lp = id++;
    L.push(`#${ax}=IFCAXIS2PLACEMENT3D(#${pts[i]},$,$);`, `#${lp}=IFCLOCALPLACEMENT($,#${ax});`, `#${id++}=IFCPIPEFITTING('f${i}',$,'Elbow',$,$,#${lp},$,$,.BEND.);`);
  }
  L.push('ENDSEC;', 'END-ISO-10303-21;');
  return L.join('\n');
}
