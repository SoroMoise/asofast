/**
 * Appels Android Publisher pour les prix: lecture du catalogue (abonnements et
 * produits ponctuels), lecture d'un produit, version des régions, PATCH.
 * Port des appels de app-factory/scripts/pricing/play-price-sync.py, avec ses
 * pièges notés en commentaire.
 *
 * Le jeton vient de `accessToken` (clé de compte de service du projet): rien
 * ici ne lit, n'affiche ni ne journalise la clé.
 */

import { fetchWithTimeout, NetworkError } from "@/lib/publish/http";

import type { OneTimeProduct, Subscription } from "./plan";

const API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";

/** Réponse non-OK de Google, avec un message qui dit quoi faire. */
export class PlayPricingError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

/** Texte de la réponse de Google: `error.message` du JSON, sinon le corps brut. */
async function googleText(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; status?: string } };
    const message = parsed.error?.message;
    if (message) return parsed.error?.status ? `${parsed.error.status}: ${message}` : message;
  } catch {
    // Corps non JSON (une 404 HTML par exemple): on le rend tel quel, raccourci.
  }
  return raw.replace(/\s+/g, " ").trim().slice(0, 600) || "(empty response)";
}

/** `check()` du script: un statut d'erreur devient un message situé. */
async function failure(res: Response, what: string): Promise<PlayPricingError> {
  const text = await googleText(res);
  if (res.status === 401) {
    return new PlayPricingError(`${what}: Google Play rejected the credentials (401). Google said: ${text}`, 401);
  }
  if (res.status === 403) {
    return new PlayPricingError(
      `${what}: access denied (403). Either the service account is not allowed to manage this app's prices ` +
        "(Play Console > Users and permissions > the service account > grant \"Manage store presence\" on this app, " +
        "then wait a few minutes), or the Google Play Android Developer API is not enabled in its Google Cloud project. " +
        "Play also answers 403 until the app has a closed testing release with its countries selected. " +
        `Google said: ${text}`,
      403
    );
  }
  if (res.status === 404) {
    return new PlayPricingError(
      `${what}: not found (404), check the package name and the product id. Google said: ${text}`,
      404
    );
  }
  return new PlayPricingError(`${what}: HTTP ${res.status}. Google said: ${text}`, res.status);
}

type Call = { method?: "GET" | "POST" | "PATCH"; body?: unknown; label: string };

/**
 * Une requête Play. Les lectures sont retentées sur coupure réseau, 429 et 5xx;
 * une écriture ne l'est que si elle n'est jamais partie.
 */
async function call<T>(token: string, url: string, { method = "GET", body, label }: Call): Promise<T> {
  const init: RequestInit = {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    cache: "no-store",
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  const read = method === "GET";
  for (let attempt = 1; ; attempt += 1) {
    let res: Response;
    try {
      res = await fetchWithTimeout(url, init, { timeoutMs: 30_000, label: `Google Play (${label})` });
    } catch (e) {
      const retry = e instanceof NetworkError && (read || e.neverSent) && attempt < 3;
      if (!retry) throw e;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
      continue;
    }
    if (res.ok) {
      const text = await res.text();
      return (text ? JSON.parse(text) : {}) as T;
    }
    if (read && (res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      continue;
    }
    throw await failure(res, label);
  }
}

function app(packageName: string): string {
  return `${API}/${encodeURIComponent(packageName)}`;
}

async function listAll<T>(
  token: string,
  url: string,
  key: string,
  label: string
): Promise<T[]> {
  const items: T[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({ pageSize: "100" });
    if (pageToken) query.set("pageToken", pageToken);
    const page = await call<Record<string, unknown>>(token, `${url}?${query}`, { label });
    items.push(...((page[key] as T[] | undefined) ?? []));
    pageToken = typeof page.nextPageToken === "string" && page.nextPageToken ? page.nextPageToken : undefined;
  } while (pageToken);
  return items;
}

export function listSubscriptions(token: string, packageName: string): Promise<Subscription[]> {
  return listAll<Subscription>(token, `${app(packageName)}/subscriptions`, "subscriptions", "listing subscriptions");
}

/** Lecture sous `oneTimeProducts` (casse mixte). L'ancien endpoint inappproducts
 *  répond 403 « Please migrate to the new publishing API » pour un produit à
 *  purchase options. */
export function listOneTimeProducts(token: string, packageName: string): Promise<OneTimeProduct[]> {
  return listAll<OneTimeProduct>(
    token,
    `${app(packageName)}/oneTimeProducts`,
    "oneTimeProducts",
    "listing one-time products"
  );
}

export function getSubscription(token: string, packageName: string, productId: string): Promise<Subscription> {
  return call<Subscription>(token, `${app(packageName)}/subscriptions/${encodeURIComponent(productId)}`, {
    label: `GET subscription ${productId}`,
  });
}

export function getOneTimeProduct(token: string, packageName: string, productId: string): Promise<OneTimeProduct> {
  return call<OneTimeProduct>(token, `${app(packageName)}/oneTimeProducts/${encodeURIComponent(productId)}`, {
    label: `GET one-time product ${productId}`,
  });
}

/** Version des régions la plus récente, lue à chaque passage comme le script. */
export async function latestRegionsVersion(token: string, packageName: string): Promise<string> {
  const res = await call<{ regionVersion?: { version?: string } }>(
    token,
    `${app(packageName)}/pricing:convertRegionPrices`,
    { method: "POST", body: { price: { currencyCode: "USD", units: "1" } }, label: "convertRegionPrices" }
  );
  const version = res.regionVersion?.version;
  if (!version) throw new Error("Google Play returned no regions version (convertRegionPrices).");
  return version;
}

export async function patchSubscription(
  token: string,
  packageName: string,
  productId: string,
  body: Record<string, unknown>,
  regionsVersion: string
): Promise<void> {
  const query = new URLSearchParams({ updateMask: "basePlans", "regionsVersion.version": regionsVersion });
  await call(token, `${app(packageName)}/subscriptions/${encodeURIComponent(productId)}?${query}`, {
    method: "PATCH",
    body,
    label: `PATCH subscription ${productId}`,
  });
}

export async function patchOneTimeProduct(
  token: string,
  packageName: string,
  productId: string,
  body: Record<string, unknown>,
  regionsVersion: string
): Promise<void> {
  const query = new URLSearchParams({ updateMask: "purchaseOptions", "regionsVersion.version": regionsVersion });
  // Play lit sous oneTimeProducts mais n'accepte le PATCH que sous `onetimeproducts`
  // en minuscules: la casse mixte répond une 404 HTML.
  await call(token, `${app(packageName)}/onetimeproducts/${encodeURIComponent(productId)}?${query}`, {
    method: "PATCH",
    body,
    label: `PATCH one-time product ${productId}`,
  });
}
