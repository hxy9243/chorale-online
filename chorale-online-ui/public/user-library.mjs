const draftPrefix = 'chorale-online.draft.';
const bookmarkPrefix = 'chorale-online.bookmark.';
const archivePrefix = 'chorale-online.archive.';

function keysWithPrefix(prefix) {
  try { return Object.keys(localStorage).filter((key) => key.startsWith(prefix)); }
  catch { return []; }
}

export function bookmarkedScores() {
  return keysWithPrefix(bookmarkPrefix).map((key) => key.slice(bookmarkPrefix.length));
}

export function setBookmarked(id, bookmarked) {
  try {
    const key = bookmarkPrefix + id;
    if (bookmarked) localStorage.setItem(key, '1');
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
