/**
 * Tables SQLite de l'onglet Prix. Créées ici à la première utilisation plutôt
 * que dans schema.sql: le module reste autonome et ne touche pas au schéma
 * partagé avec le projet amont.
 *
 * - pricing_settings: chemin de la matrice et association colonne -> produit Play.
 * - price_history: une ligne par pays et par prix réellement envoyé à Play.
 */

import { db } from "@/lib/db";

import type { PriceColumn } from "./matrix";

let ready = false;

function ensureTables(): void {
  if (ready) return;
  db.exec(`
    create table if not exists pricing_settings (
      project_id  text primary key references projects (id) on delete cascade,
      matrix_path text not null default '',
      mapping     text not null default '{}',
      updated_at  text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    create table if not exists price_history (
      id           text primary key,
      project_id   text not null references projects (id) on delete cascade,
      column_name  text not null,
      product_id   text not null,
      option_id    text not null,
      region       text not null,
      currency     text not null,
      old_price    text,
      new_price    text not null,
      applied_at   text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    create index if not exists price_history_project_idx on price_history (project_id, applied_at);
  `);
  ready = true;
}

/** Colonne de la matrice -> "productId:optionId" (base plan ou purchase option).
 *  "" = « Not synced » choisi explicitement; colonne absente = jamais réglée. */
export type PriceMapping = Partial<Record<PriceColumn, string>>;

export type PricingSettings = { matrixPath: string; mapping: PriceMapping };

export function getPricingSettings(projectId: string): PricingSettings {
  ensureTables();
  const row = db
    .prepare("select matrix_path, mapping from pricing_settings where project_id = ?")
    .get(projectId) as { matrix_path: string; mapping: string } | undefined;
  if (!row) return { matrixPath: "", mapping: {} };
  let mapping: PriceMapping = {};
  try {
    mapping = JSON.parse(row.mapping) as PriceMapping;
  } catch {
    mapping = {};
  }
  return { matrixPath: row.matrix_path, mapping };
}

export function savePricingSettings(projectId: string, settings: PricingSettings): void {
  ensureTables();
  db.prepare(
    `insert into pricing_settings (project_id, matrix_path, mapping, updated_at)
     values (?, ?, ?, ?)
     on conflict (project_id) do update set
       matrix_path = excluded.matrix_path, mapping = excluded.mapping, updated_at = excluded.updated_at`
  ).run(projectId, settings.matrixPath, JSON.stringify(settings.mapping), new Date().toISOString());
}

export type PriceHistoryEntry = {
  id: string;
  column: PriceColumn;
  productId: string;
  optionId: string;
  region: string;
  currency: string;
  /** Montant décimal ("17.9"), null si le pays a été ajouté. */
  oldPrice: string | null;
  newPrice: string;
  appliedAt: string;
};

export function recordPriceChanges(
  projectId: string,
  entries: Omit<PriceHistoryEntry, "id" | "appliedAt">[]
): void {
  ensureTables();
  const now = new Date().toISOString();
  const insert = db.prepare(
    `insert into price_history (id, project_id, column_name, product_id, option_id, region, currency, old_price, new_price, applied_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  // Le typage local de better-sqlite3 (global.d.ts) n'expose pas transaction().
  db.exec("begin");
  try {
    for (const e of entries) {
      insert.run(
        crypto.randomUUID(),
        projectId,
        e.column,
        e.productId,
        e.optionId,
        e.region,
        e.currency,
        e.oldPrice,
        e.newPrice,
        now
      );
    }
    db.exec("commit");
  } catch (e) {
    db.exec("rollback");
    throw e;
  }
}

export function listPriceHistory(projectId: string, limit = 500): PriceHistoryEntry[] {
  ensureTables();
  const rows = db
    .prepare(
      `select id, column_name, product_id, option_id, region, currency, old_price, new_price, applied_at
       from price_history where project_id = ? order by applied_at desc, region asc limit ?`
    )
    .all(projectId, limit) as Record<string, string | null>[];
  return rows.map((r) => ({
    id: String(r.id),
    column: r.column_name as PriceColumn,
    productId: String(r.product_id),
    optionId: String(r.option_id),
    region: String(r.region),
    currency: String(r.currency),
    oldPrice: r.old_price,
    newPrice: String(r.new_price),
    appliedAt: String(r.applied_at),
  }));
}
