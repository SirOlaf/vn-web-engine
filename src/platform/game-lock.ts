/**
 * Claims the saves of a game for this page, so that a second tab cannot overwrite what the first
 * one records. Returns how to let go of them, or null while another tab has them. Where the browser
 * has no Web Locks, nothing can tell, and the claim succeeds.
 */
export function claimGame(namespace: readonly string[]): Promise<(() => void) | null> {
  const name = `vn-web-engine/game/${namespace.join('/')}`;
  return new Promise((resolve) => {
    const unguarded = (): void => resolve(() => {});
    const {locks} = globalThis.navigator ?? {};
    if (!locks) return unguarded();
    locks
      .request(name, {ifAvailable: true}, async (lock) => {
        if (lock) await new Promise<void>((release) => resolve(release));
        else resolve(null);
      })
      .catch(unguarded);
  });
}
