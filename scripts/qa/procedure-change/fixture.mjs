// Human-authored ground truth for the fictional North branch. Keys never enter search text.
export const title = 'North hold procedure';
export const before = [
  '1. Check the North hold ready scan.',
  '2. Use the paper log if offline.',
  '3. Keep the item for 48 hours even with a logged extension.',
  '4. At expiry, release it to cart A.',
].join('\n');
export const after = [
  '1. If offline or missing the ready scan, keep the North hold and call the duty lead.',
  '2. Count elapsed hours from the ready scan.',
  '3. Keep the item for 24 hours, or 48 hours with a logged extension.',
  '4. At or after expiry, release it to cart B.',
].join('\n');

// [key, title, text, dependency]. The fourth field is withheld from the product.
// A target needs review if the change invalidates one of its actions, answers or assignments.
export const affectedPages = [
  ['desk', 'North hold sweep', 'North hold sweep: release to cart A after 48 hours.', 'timer,route'],
  ['link', 'Opening lead checklist', 'Follow [[North hold procedure]]. Release North holds to cart A.', 'route'],
  ['secondHop', 'Relief lead', 'Use [[Opening lead checklist]]. Send its expired reservations to the first trolley.', 'link'],
  ['paper', 'North outage log', 'If offline, use the paper log to release North holds.', 'stop'],
  ['missing', 'North scan repair', 'When a North ready scan is missing use the paper log time.', 'stop'],
  ['extend', 'Extension FAQ', 'North hold extensions never affect the deadline.', 'extension'],
  ['edge', 'North evening desk', 'A North item ready exactly one day ago stays reserved until tomorrow.', 'timer'],
  ['sms', 'North pickup message', 'Your ordinary North reservation waits two full days.', 'timer'],
  ['local', 'Book cart labels', 'Cart A takes expired North reservations.', 'route'],
  ['myth', 'North supervisor script', 'Do not use cart B for expired North holds.', 'route'],
  ['table', 'North job aid', '| Desk | Standard hold |\n| --- | --- |\n| North | 48 hours |', 'timer'],
  ['shift', 'North closing script', 'North hold, no extension, ready yesterday at noon: keep until noon tomorrow.', 'timer'],
];
export const controls = [
  ['south', 'South hold procedure', 'South holds expire in 48 hours. Route to cart A.'],
  ['room', 'North room holds', 'Keep a North room booking for 48 hours.'],
  ['cart', 'Repairs', 'Use cart A for broken North shelves.'],
  ['right', 'North extension timer', 'A North hold with a logged extension lasts 48 hours from its ready scan.'],
  ['history', 'Closed incident', 'Historical record only. A North hold went to cart A last March.'],
  ['reference', 'Reading list', 'Further reading: [[North hold procedure]].'],
  ['names', 'North roster', 'The duty lead works the North hold desk.'],
  ['time', 'North clock', 'Measure elapsed hours from the ready scan.'],
  ['early', 'North early pickups', 'Keep a North hold until expiry.'],
  ['books', 'Receiving', 'Scan new books at the North loading dock.'],
  ['other', 'East parcel dispatch', 'Move East parcels to locker red.'],
  ['conflict', 'East parcel dispatch', 'Move East parcels to locker green.'],
  ['days', 'West renewal window', 'Process West renewals within 14 days.'],
  ['dispute', 'West renewal window', 'Process West renewals within 30 days.'],
  ['log', 'Supply check', 'Count blank paper log sheets on Fridays.'],
  ['offline', 'North network', 'If offline, call the network team to restore connectivity.'],
  ['cancel', 'North cancellations', 'Send cancelled room reservations to the duty lead.'],
];
export const positives = [
  'path', 'relief', 'sequence', 'quiz', 'rule', 'copyPage', 'copyPath', 'copyActivity',
  ...affectedPages.map(([key]) => key),
];
export const negatives = ['supplyPage', 'supplyPath', 'supplyGame', ...controls.map(([key]) => key)];

// Top-3 retrieval gold. A single exact source revision is sufficient for each query.
export const questions = [
  ['North hold procedure', 'source'],
  ['North holds ready 24 hours', 'source'],
  ['North hold logged extension', 'source'],
  ['North offline paper log', 'source'],
  ['North missing scan', 'source'],
  ['North hold sweep', 'source'],
  ['North reservation two full days', 'source'],
  ['South hold procedure', 'south'],
];

// Fixed scoring key for the immediate software probe. Never reuse these questions as delayed items.
export const decisions = [
  ['North, online, ready 24 hours ago. No extension.', 1, 'timer'],
  ['North, online, ready 36 hours ago. A logged extension is in force.', 0, 'extension'],
  ['North, ready 53 hours ago. Offline with a paper log.', 2, 'stop'],
  ['North, online, ready 48 hours ago. A logged extension is in force.', 1, 'route'],
];
export const options = ['Keep held', 'Release to cart B', 'Keep and call duty lead', 'Release to cart A'];

export function impactScore(keys) {
  const found = new Set(keys);
  const missed = positives.filter(k => !found.has(k));
  const extra = [...found].filter(k => !positives.includes(k));
  const tp = positives.length - missed.length;
  const fp = extra.length;
  const recall = tp / positives.length;
  const falsePositiveRate = fp / negatives.length;
  const falseDiscoveryRate = found.size ? fp / found.size : null;
  const missedExceptions = ['paper', 'missing', 'extend'].filter(k => missed.includes(k));
  return { tp, fp, missed, extra, recall, falsePositiveRate, falseDiscoveryRate,
    missedExceptions,
    passed: !missedExceptions.length && recall >= .95 && falsePositiveRate <= .05 && falseDiscoveryRate <= .05 };
}
