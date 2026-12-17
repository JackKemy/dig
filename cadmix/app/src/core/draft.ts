import type { CadmixDocument, Entity, ForeignItem, Layer, MepElement, PipeSystem, Port, Sheet } from './types';

type MapKey = 'entities' | 'mep' | 'ports';
type ListKey = 'layers' | 'sheets' | 'systems';

/**
 * 図面の書き写し係。元の図面には手を付けず、変える物だけを写して新しい図面を作る。
 * - 図形・部材・接続口の表は、初めて書き換える時に表だけ浅く写す（中身は同じ物を指したまま）
 * - 1つの物は、初めて書き換える時にだけ写す（ent/mep/port/layer… で受け取った物は自由に書き換えてよい）
 * - 読むだけなら d.doc を見る
 * こうすると、大きな下図があっても、線1本を足す手間は小さいまま。
 */
export class Draft {
  private out: CadmixDocument;
  private ownMaps = new Set<MapKey | ListKey>();
  private owned = new Set<object>();

  constructor(base: CadmixDocument) {
    this.out = { ...base, project: { ...base.project } };
  }

  /** 今の形（読むだけ。書き換えは ent() などで受け取った物に） */
  get doc(): CadmixDocument { return this.out; }

  private map<K extends MapKey>(k: K): CadmixDocument[K] {
    if (!this.ownMaps.has(k)) { this.out[k] = { ...this.out[k] } as CadmixDocument[K]; this.ownMaps.add(k); }
    return this.out[k];
  }
  private list<K extends ListKey>(k: K): CadmixDocument[K] {
    if (!this.ownMaps.has(k)) { this.out[k] = [...this.out[k]] as CadmixDocument[K]; this.ownMaps.add(k); }
    return this.out[k];
  }
  private own<T extends object>(table: Record<string, T>, id: string): T | undefined {
    const v = table[id];
    if (!v || this.owned.has(v)) return v;
    const c = structuredClone(v);
    this.owned.add(c);
    table[id] = c;
    return c;
  }
  private ownIn<T extends { id: string }>(arr: T[], id: string): T | undefined {
    const i = arr.findIndex((x) => x.id === id);
    if (i < 0) return undefined;
    if (this.owned.has(arr[i]!)) return arr[i];
    const c = structuredClone(arr[i]!);
    this.owned.add(c);
    arr[i] = c;
    return c;
  }

  ent(id: string): Entity | undefined { return this.out.entities[id] && this.own(this.map('entities'), id); }
  mep(id: string): MepElement | undefined { return this.out.mep[id] && this.own(this.map('mep'), id); }
  port(id: string): Port | undefined { return this.out.ports[id] && this.own(this.map('ports'), id); }
  layer(id: string): Layer | undefined { return this.ownIn(this.list('layers'), id); }
  sheet(id: string): Sheet | undefined { return this.ownIn(this.list('sheets'), id); }
  system(id: string): PipeSystem | undefined { return this.ownIn(this.list('systems'), id); }

  addEnt(e: Entity): void { this.owned.add(e); this.map('entities')[e.id] = e; }
  addMep(e: MepElement): void { this.owned.add(e); this.map('mep')[e.id] = e; }
  addPort(p: Port): void { this.owned.add(p); this.map('ports')[p.id] = p; }
  addLayer(l: Layer): void { this.owned.add(l); this.list('layers').push(l); }
  /** 相手の CAD の情報を足す（並びは初めて足す時に写す） */
  addForeign(items: ForeignItem[]): void {
    if (!items.length) return;
    this.out.foreign = (this.out.foreign ?? []).concat(items);
  }
  delEnt(id: string): void { if (this.out.entities[id]) delete this.map('entities')[id]; }
  delMep(id: string): void { if (this.out.mep[id]) delete this.map('mep')[id]; }
  delPort(id: string): void { if (this.out.ports[id]) delete this.map('ports')[id]; }

  /** 仕上げ。touch=true なら更新日時を新しくする */
  done(touch = true): CadmixDocument {
    if (touch) this.out.project.updatedAt = new Date().toISOString();
    return this.out;
  }
}
