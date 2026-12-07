/** Filters public evidence without turning unknowns or missing scores into rankings.
 * Reads: record-derived filter fields; returns a visibility decision. */
export function matchesDaycare(item, filters) {
  const query = (filters.q || '').trim().toLocaleLowerCase();
  if (query && !item.search.includes(query)) return false;
  if (filters.town && item.town !== filters.town) return false;
  if (filters.half && item.half !== filters.half) return false;
  if (filters.camera && item.camera !== filters.camera) return false;
  if (filters.focus && item.focus !== filters.focus) return false;
  if (filters.age) {
    const age = Number(filters.age);
    if (item.half !== 'published' || item.minAge === null || age < item.minAge) return false;
    if (item.maxAge !== null && age > item.maxAge) return false;
  }
  return true;
}
