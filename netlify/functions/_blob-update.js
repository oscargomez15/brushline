// Conditional writes for JSON records in Netlify Blobs: read with the etag, write back only if nobody changed the record
// meanwhile (a webhook and the customer's return check, Oscar recording a payment by hand), else re-read and re-apply.
const { getStore } = require("@netlify/blobs");

// A store with strong consistency, so the etag read is the latest write (eventual reads could keep a stale etag and
// make every conditional write fail).
function strongStore(name, siteID, token) {
  return getStore({ name, siteID, token, consistency: "strong" });
}

// Netlify Blobs 10.x setJSON() drops onlyIfMatch/onlyIfNew: it spreads the conditions into the request options instead
// of passing them as `conditions` (dist/main.cjs, Store.setJSON), so no if-match / if-none-match header is sent and the
// write is unconditional. set() passes them. Every conditional JSON write therefore goes through set() with the JSON
// text; get(key, { type: "json" }) still parses it.
function setJSONIf(store, key, value, { onlyIfMatch, onlyIfNew, metadata } = {}) {
  const opts = {};
  if (onlyIfMatch) opts.onlyIfMatch = onlyIfMatch;
  else if (onlyIfNew) opts.onlyIfNew = true;
  if (metadata && Object.keys(metadata).length) opts.metadata = metadata;
  return store.set(key, JSON.stringify(value), opts);
}

/**
 * Reads `key` with its etag, calls `change(current)` and writes the result only if the record is unchanged since the
 * read; on a conflict it reads again and calls `change` on the newer record. `change` returns `{ value, extra? }` to
 * write, or null to leave the record alone. Resolves `{ value, changed, extra, previous }`.
 */
async function updateWithEtag(store, key, change, attempts = 5) {
  for (let i = 0; i < attempts; i += 1) {
    const found = typeof store.getWithMetadata === "function" ? await store.getWithMetadata(key, { type: "json" }) : null;
    const current = found ? found.data : await store.get(key, { type: "json" });
    const next = await change(current);
    if (!next) return { value: current, changed: false, previous: current };
    const conditions = found?.etag ? { onlyIfMatch: found.etag } : current ? {} : { onlyIfNew: true };
    const res = await setJSONIf(store, key, next.value, { ...conditions, metadata: found?.metadata });
    if (!res || res.modified !== false) return { value: next.value, changed: true, extra: next.extra, previous: current };
  }
  throw new Error("Could not save: the record kept changing");
}

module.exports = { strongStore, updateWithEtag, setJSONIf };
