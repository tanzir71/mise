/// <reference lib="webworker" />
/** Resolve the sending client again. A tab can navigate between posting and handling a message. */
export async function ownerWorkerRequest(
  clients: Pick<Clients,'get'>, id: string, origin: string, base: string,
  action: () => Promise<void>, request: 'owner' | 'update' = 'owner',
): Promise<void> {
  try {
    const client = await clients.get(id);
    if (client?.type !== 'window' || client.frameType !== 'top-level') return;
    const url = new URL(client.url);
    if (url.origin !== origin || !base.endsWith('/') || !url.pathname.startsWith(base)) return;
    const path = decodeURIComponent(url.pathname.slice(base.length));
    if (/^\/*(?:s|o|t|me)(?:\/|$)/i.test(path)) return;
    // Paired screens and the customer ledger have explicit Reload controls too.
    if (request !== 'update' && /^\/*(?:k|screen)(?:\/|$)/i.test(path)) return;
    await action();
  } catch { /* An inaccessible client can retry from the owner app. */ }
}

export function claimOwnerClient(clients: Pick<Clients,'get'|'claim'>, id: string, origin: string, base: string) {
  return ownerWorkerRequest(clients,id,origin,base,() => clients.claim());
}
