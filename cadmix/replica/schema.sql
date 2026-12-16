-- CAD MIX：サーバーのデータベース（販売・共有の段階で使う。最初の範囲では作らない）
-- 使う前に、費用（例：Supabase の無料枠を超えた場合）をオーナーに伝えて許可をもらうこと。
-- 図面の中身は .cadmix（JSON）のままファイル置き場に保管し、ここには「誰の・どの物件の・どの版か」だけを置く。
-- アクセスの決まり：Postgres の行ごとの制限（RLS）。会社（org）の仲間だけが見られる。
-- 時刻はすべて timestamptz（UTC）。お金は扱わない（決済は Stripe 側で持つ）。

create extension if not exists pgcrypto;

-- 会社（自社・販売先）
create table orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan text not null default 'free' check (plan in ('free','standard','pro')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 会社の仲間（利用者 ↔ 会社）。user_id は認証サービス（auth.users）の id
create table org_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  user_id uuid not null,
  role text not null default 'member' check (role in ('owner','admin','member','viewer')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, user_id)
);
create index on org_members (user_id);

-- 物件（現場）
create table projects (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  name text not null,
  site text,
  archived boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on projects (org_id, updated_at desc);

-- 図面（1物件に複数）
create table drawings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  current_version_id uuid,               -- drawing_versions を作った後に設定（下で外部キーを追加）
  locked_by uuid,                         -- 編集中の人（同時編集の競合を防ぐ簡易ロック）
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on drawings (org_id);
create index on drawings (project_id, updated_at desc);

-- 図面の版（保存のたびに1行。中身はファイル置き場）
create table drawing_versions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  drawing_id uuid not null references drawings(id) on delete cascade,
  version_no integer not null check (version_no > 0),
  format_version integer not null,        -- CadmixDocument.formatVersion
  storage_path text not null,             -- ファイル置き場の場所
  size_bytes bigint not null check (size_bytes >= 0),
  sha256 text not null,
  source text not null default 'cadmix' check (source in ('cadmix','import-dxf','import-jww','import-ifc','ai')),
  note text,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (drawing_id, version_no)         -- 同じ版番号が2回できない（2人が同時に保存しても片方は失敗する）
);
create index on drawing_versions (org_id);
alter table drawings
  add constraint drawings_current_version_fk
  foreign key (current_version_id) references drawing_versions(id) on delete set null;

-- 部品マスタ（会社ごとに追加・変更できる。org_id が null のものは CAD MIX 標準）
create table parts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references orgs(id) on delete cascade,
  code text not null,                     -- 例：VP-DV-L90-75
  kind text not null check (kind in ('pipe','fitting','valve','fixture','equipment')),
  material text not null,                 -- 例：VP, HIVP, SGP-VA
  sizes text[] not null,                  -- 例：{75A} / {100A,75A}
  maker text,
  attrs jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index parts_code_unique on parts (coalesce(org_id, '00000000-0000-0000-0000-000000000000'::uuid), code);
create index on parts (kind, material);

-- updated_at を自動で更新
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger t_orgs     before update on orgs             for each row execute function touch_updated_at();
create trigger t_members  before update on org_members      for each row execute function touch_updated_at();
create trigger t_projects before update on projects         for each row execute function touch_updated_at();
create trigger t_drawings before update on drawings         for each row execute function touch_updated_at();
create trigger t_versions before update on drawing_versions for each row execute function touch_updated_at();
create trigger t_parts    before update on parts            for each row execute function touch_updated_at();

-- 行ごとの制限（RLS）：自分が仲間になっている会社のものだけ
create or replace function is_member(target uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from org_members m where m.org_id = target and m.user_id = auth.uid())
$$;
create or replace function can_edit(target uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from org_members m where m.org_id = target and m.user_id = auth.uid()
                 and m.role in ('owner','admin','member'))
$$;

alter table orgs enable row level security;
alter table org_members enable row level security;
alter table projects enable row level security;
alter table drawings enable row level security;
alter table drawing_versions enable row level security;
alter table parts enable row level security;

create policy orgs_read     on orgs             for select using (is_member(id));
create policy members_read  on org_members      for select using (is_member(org_id));
create policy projects_read on projects         for select using (is_member(org_id));
create policy projects_edit on projects         for all    using (can_edit(org_id)) with check (can_edit(org_id));
create policy drawings_read on drawings         for select using (is_member(org_id));
create policy drawings_edit on drawings         for all    using (can_edit(org_id)) with check (can_edit(org_id));
create policy versions_read on drawing_versions for select using (is_member(org_id));
create policy versions_add  on drawing_versions for insert with check (can_edit(org_id));
create policy parts_read    on parts            for select using (org_id is null or is_member(org_id));
create policy parts_edit    on parts            for all    using (org_id is not null and can_edit(org_id))
                                                           with check (org_id is not null and can_edit(org_id));
-- 会社と仲間の追加・削除は、サーバー側の管理用の処理（service role）だけが行う。
