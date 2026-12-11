// A deliberate capability boundary: no generic client write method and no removal operation.
export function assertTorrentOperationAllowed(operation) {
  if (!['inspect', 'submit-with-unlimited-seeding', 'copy-to-library'].includes(operation)) {
    throw new Error(`Torrent operation forbidden by permanent retention policy: ${operation}`);
  }
}

export function torrentLifecyclePlan(event) {
  if (!['imported', 'upgraded', 'failed', 'unmonitored', 'duplicate', 'rejected', 'removed-from-library'].includes(event)) {
    throw new Error('Unknown lifecycle event');
  }
  return Object.freeze({ event, torrentAction: 'retain', sourceAction: 'retain', stopSeeding: false });
}

export function validatePolicy(policy) {
  if (policy.mode !== 'dry-run' || policy.torrentRetention !== 'forever' ||
      policy.deleteTorrent !== false || policy.deleteSourceFiles !== false ||
      policy.stopSeedingAfterImport !== false || policy.importMode !== 'copy' ||
      policy.overwriteExistingFiles !== false || policy.automaticallySpendFreeleechWedges !== false ||
      [policy.ratioLimit, policy.seedingTimeLimit, policy.inactiveSeedingTimeLimit].some(x => x !== -1)) {
    throw new Error('Pilot policy must preserve torrents and source files indefinitely, use copy-only imports, and remain dry-run');
  }
}
