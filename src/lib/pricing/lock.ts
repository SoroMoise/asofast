/**
 * File d'attente par clé: deux envois de prix d'un même projet ne se croisent
 * jamais. Chaque envoi relit le produit puis réécrit TOUS ses base plans: deux
 * envois simultanés sur deux base plans d'un même abonnement feraient revenir
 * le second sur les prix du premier.
 *
 * Gardée sur globalThis: en dev, un module peut être chargé plusieurs fois.
 */

const globalLocks = globalThis as typeof globalThis & {
  __asofastPriceLocks?: Map<string, Promise<unknown>>;
};
const locks = (globalLocks.__asofastPriceLocks ??= new Map<string, Promise<unknown>>());

export async function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.catch(() => undefined);
  locks.set(key, tail);
  try {
    return await run;
  } finally {
    if (locks.get(key) === tail) locks.delete(key);
  }
}
