"use server";

import { revalidatePath } from "next/cache";

import { getProject as dbGetProject } from "@/lib/db";
import { parseProject } from "@/lib/db/parse";
import {
  applyColumn,
  errorMessage,
  loadCatalog,
  loadMatrixState,
  resolveMatrixPath,
  simulate,
  splitRef,
  type ApplyResult,
  type Catalog,
  type MatrixState,
  type Simulation,
} from "@/lib/pricing";
import { getPricingSettings, savePricingSettings } from "@/lib/pricing/db";
import { PRICE_COLUMNS, type PriceColumn } from "@/lib/pricing/matrix";

function playProjectExists(projectId: string): boolean {
  const project = parseProject(dbGetProject(projectId) ?? {});
  return Boolean(project.id) && project.store === "playstore";
}

/** Enregistre le chemin de la matrice (même illisible, pour afficher l'erreur) et la relit. */
export async function saveMatrixPath(
  projectId: string,
  matrixPath: string
): Promise<{ error?: string; matrix?: MatrixState }> {
  if (!playProjectExists(projectId)) return { error: "Google Play project not found." };
  const trimmed = matrixPath.trim();
  if (trimmed) {
    try {
      resolveMatrixPath(trimmed);
    } catch (e) {
      return { error: errorMessage(e) };
    }
  }
  const settings = getPricingSettings(projectId);
  savePricingSettings(projectId, { ...settings, matrixPath: trimmed });
  return { matrix: await loadMatrixState(trimmed) };
}

/** Relit la matrice sur le disque (elle a pu changer dans le dépôt de l'app). */
export async function reloadMatrix(projectId: string): Promise<MatrixState> {
  return loadMatrixState(getPricingSettings(projectId).matrixPath);
}

/**
 * Associe une colonne de la matrice à un produit Play. "" est gardé tel quel:
 * « Not synced » choisi par l'utilisateur, que le préremplissage ne doit plus
 * remplacer (une colonne absente du mapping, elle, n'a jamais été réglée).
 */
export async function saveColumnMapping(
  projectId: string,
  column: PriceColumn,
  ref: string
): Promise<{ error?: string }> {
  if (!playProjectExists(projectId)) return { error: "Google Play project not found." };
  if (!PRICE_COLUMNS.includes(column)) return { error: "Unknown column." };
  if (ref && !splitRef(ref)) return { error: `'${ref}' is not a productId:optionId pair.` };
  const settings = getPricingSettings(projectId);
  const mapping = { ...settings.mapping, [column]: ref };
  savePricingSettings(projectId, { ...settings, mapping });
  return {};
}

export async function fetchPlayCatalog(projectId: string): Promise<{ error?: string; catalog?: Catalog }> {
  try {
    return { catalog: await loadCatalog(projectId) };
  } catch (e) {
    return { error: errorMessage(e) };
  }
}

/** Simulation: lit Play et la matrice, n'écrit rien. */
export async function simulatePrices(projectId: string): Promise<Simulation> {
  try {
    return await simulate(projectId);
  } catch (e) {
    return { products: [], error: errorMessage(e) };
  }
}

export async function applyPrices(
  projectId: string,
  column: PriceColumn,
  fingerprint: string
): Promise<{ error?: string; result?: ApplyResult }> {
  try {
    const result = await applyColumn(projectId, column, fingerprint);
    revalidatePath(`/projects/${projectId}/prices`);
    return { result };
  } catch (e) {
    const message = errorMessage(e);
    console.error(`[prices] project=${projectId} ${column}: ${message}`);
    return { error: message };
  }
}
