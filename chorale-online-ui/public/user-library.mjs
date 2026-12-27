const draftPrefix = 'chorale-online.draft.';
const bookmarkPrefix = 'chorale-online.bookmark.';
const archivePrefix = 'chorale-online.archive.';
const orderKey = 'chorale-online.library.order';

function keysWithPrefix(prefix) {
  try { return Object.keys(localStorage).filter((key) => key.startsWith(prefix)); }
  catch { return []; }
}

export function bookmarkedScores() {
  return keysWithPrefix(bookmarkPrefix).map((key) => key.slice(bookmarkPrefix.length));
}

export function bookmarkedScoreTimes() {
  const times = new Map();
  for (const key of keysWithPrefix(bookmarkPrefix)) {
    const id = key.slice(bookmarkPrefix.length);
    try {
      const value = Number(localStorage.getItem(key));
      times.set(id, Number.isFinite(value) && value > 1 ? value : 0);
    } catch { times.set(id, 0); }
  }
  return times;
}

export function setBookmarked(id, bookmarked) {
  try {
    const key = bookmarkPrefix + id;
    if (bookmarked) localStorage.setItem(key, String(Date.now()));
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}

export function findDraft(id) {
  try {
    const draft = JSON.parse(localStorage.getItem(draftPrefix + id));
    return draft?.id === id && typeof draft.abc === 'string' ? draft : null;
  } catch { return null; }
}

export function savedDrafts() {
  return keysWithPrefix(draftPrefix).map((key) => findDraft(key.slice(draftPrefix.length)))
    .filter(Boolean).sort((a, b) => b.updated - a.updated);
}

export function newDraft({ score = null, name = '' } = {}) {
  return { id: score ? `score-${score}` : crypto.randomUUID(), score, name, abc: '', updated: 0 };
}

export function saveDraft(draft) {
  try {
    localStorage.setItem(draftPrefix + draft.id, JSON.stringify(draft));
    return true;
  } catch { return false; }
}

export function removeLibraryDraft(id) {
  if (!id) return false;
  const draft = findDraft(id);
  try {
    const storage = localStorage;
    if (draft?.score) storage.removeItem(bookmarkPrefix + draft.score);
    if (draft?.archive) storage.removeItem(archivePrefix + draft.archive);
    storage.removeItem(draftPrefix + id);
    return true;
  } catch { return false; }
}

export function findArchiveRecord(id) {
  if (!id) return null;
  try {
    const record = JSON.parse(localStorage.getItem(archivePrefix + id));
    return record?.id === id && typeof record.title === 'string' ? record : null;
  } catch { return null; }
}

export function savedArchiveRecords() {
  return keysWithPrefix(archivePrefix).map((key) => findArchiveRecord(key.slice(archivePrefix.length)))
    .filter(Boolean).sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
}

export function saveArchiveRecord(record) {
  if (!record?.id) return false;
  try {
    const entry = { ...record, savedAt: Date.now() };
    localStorage.setItem(archivePrefix + record.id, JSON.stringify(entry));
    return true;
  } catch { return false; }
}

export function removeArchiveRecord(id) {
  if (!id) return false;
  try {
    localStorage.removeItem(archivePrefix + id);
    return true;
  } catch { return false; }
}

export function migrateTabDrafts() {
  try {
    const key = 'chorale-online-abc-v2';
    const legacy = JSON.parse(sessionStorage.getItem(key));
    if (!legacy?.abc) return;
    const entries = Object.entries(legacy.abc).filter(([, abc]) => typeof abc === 'string');
    const migrated = entries.every(([id, abc]) => {
      const score = id === 'free' ? null : id;
      const draftId = score ? `score-${score}` : 'legacy-draft';
      const updated = id === legacy.last ? 1 : 0;
      return findDraft(draftId) || saveDraft({ id: draftId, score, abc, name: '', updated });
    });
    if (migrated) sessionStorage.removeItem(key);
  } catch { /* Browser storage may be unavailable. */ }
}

export function savedLibraryOrder() {
  try {
    const parsed = JSON.parse(localStorage.getItem(orderKey));
    return Array.isArray(parsed) ? parsed.filter((key) => typeof key === 'string') : [];
  } catch { return []; }
}

export function saveLibraryOrder(order) {
  try {
    localStorage.setItem(orderKey, JSON.stringify([...new Set(order)]));
    return true;
  } catch { return false; }
}

export function moveLibraryOrder(order, sourceKey, targetKey, placement = 'before') {
  if (!sourceKey || !targetKey || sourceKey === targetKey) return order;
  const list = [...new Set(order)];
  const sourceIndex = list.indexOf(sourceKey);
  if (sourceIndex === -1 || !list.includes(targetKey)) return order;
  list.splice(sourceIndex, 1);
  const targetIndex = list.indexOf(targetKey);
  const insertAt = placement === 'after' ? targetIndex + 1 : targetIndex;
  list.splice(insertAt, 0, sourceKey);
  return list;
}

export function mergeLibraryItems({ drafts = [], bookmarks = [], archives = [], bookmarkTimes = null, order = [] } = {}) {
  const coveredScores = new Set();
  const coveredArchives = new Set();
  const items = [];

  for (const draft of drafts) {
    if (draft.score) coveredScores.add(draft.score);
    if (draft.archive) coveredArchives.add(draft.archive);
    items.push({
      key: `draft:${draft.id}`,
      kind: 'draft',
      fallbackKey: draft.score ? `score:${draft.score}` : draft.archive ? `archive:${draft.archive}` : null,
      timestamp: Number.isFinite(draft.updated) ? draft.updated : 0,
      data: draft,
    });
  }
  for (const score of bookmarks) {
    if (coveredScores.has(score.id)) continue;
    const rawTime = bookmarkTimes instanceof Map ? bookmarkTimes.get(score.id) : score.bookmarkedAt;
    items.push({
      key: `score:${score.id}`,
      kind: 'bookmark',
      fallbackKey: null,
      timestamp: Number.isFinite(rawTime) ? rawTime : 0,
      data: score,
    });
  }
  for (const record of archives) {
    if (coveredArchives.has(record.id)) continue;
    items.push({
      key: `archive:${record.id}`,
      kind: 'archive',
      fallbackKey: null,
      timestamp: Number.isFinite(record.savedAt) ? record.savedAt : 0,
      data: record,
    });
  }

  const orderIndex = new Map(order.map((key, index) => [key, index]));
  const positionFor = (item) => orderIndex.get(item.key)
    ?? (item.fallbackKey ? orderIndex.get(item.fallbackKey) : undefined);
  return items.sort((a, b) => {
    const aPos = positionFor(a);
    const bPos = positionFor(b);
    if (aPos !== undefined && bPos !== undefined) return aPos - bPos;
    if (aPos !== undefined) return 1;
    if (bPos !== undefined) return -1;
    return b.timestamp - a.timestamp;
  });
}
