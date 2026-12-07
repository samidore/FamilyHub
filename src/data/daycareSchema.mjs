/** Validates public daycare facts and their provenance before build.
 * Reads: daycare.json values; returns validated records without inferred ratings. */
const keys = (value, required, path) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).length !== required.length || required.some((key) => !(key in value)))
    throw new Error(`${path}: unexpected or missing fields`);
};
const fail = (path, message) => { throw new Error(`${path}: ${message}`); };
const string = (value, path) => {
  if (typeof value !== 'string' || !value.trim()) fail(path, 'expected non-empty text');
};
const nullableText = (value, path) => { if (value !== null) string(value, path); };
const choice = (value, options, path) => { if (!options.includes(value)) fail(path, 'invalid status'); };
const date = (value, path) => {
  string(value, path);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value).toISOString().slice(0, 10) !== value)
    fail(path, 'invalid date');
};
const number = (value, path) => {
  if (value !== null && (!Number.isInteger(value) || value < 0)) fail(path, 'expected non-negative integer or null');
};
const https = (value, path) => {
  string(value, path);
  let url;
  try { url = new URL(value); } catch { fail(path, 'invalid URL'); }
  if (url.protocol !== 'https:' || url.username || url.password) fail(path, 'expected public HTTPS URL');
};
function refs(value, sources, path, requiredKind) {
  if (!Array.isArray(value) || new Set(value).size !== value.length) fail(path, 'expected unique source IDs');
  if (value.some((id) => !sources.some((source) => source.id === id))) fail(path, 'unknown source ID');
  if (requiredKind && !value.some((id) => sources.find((source) => source.id === id)?.kind === requiredKind))
    fail(path, `requires ${requiredKind} evidence`);
}
function fact(value, sources, path, extra = []) {
  keys(value, ['summary', 'sources', ...extra], path);
  nullableText(value.summary, path);
  refs(value.sources, sources, path);
  if (value.summary === null && value.sources.length) fail(path, 'unknown facts cannot claim supporting sources');
  if (value.summary !== null && !value.sources.length) fail(path, 'non-empty facts require source evidence');
}
function validateSources(sources, path) {
  if (!Array.isArray(sources) || !sources.length) fail(path, 'expected sources');
  const ids = new Set();
  for (const source of sources) {
    keys(source, ['id', 'label', 'url', 'kind', 'checkedDate'], path);
    for (const key of ['id', 'label']) string(source[key], path);
    if (ids.has(source.id)) fail(path, 'duplicate source ID');
    ids.add(source.id);
    https(source.url, path);
    choice(source.kind, ['provider', 'regulator', 'directory'], path);
    date(source.checkedDate, path);
  }
}
function validateSchedule(item, path) {
  fact(item.halfDay, item.sources, path, ['status', 'minAgeMonths', 'maxAgeMonths', 'schedule']);
  const half = item.halfDay;
  choice(half.status, ['published', 'lead', 'unknown', 'not-offered', 'conflicting'], path);
  number(half.minAgeMonths, path);
  number(half.maxAgeMonths, path);
  nullableText(half.schedule, path);
  if (half.minAgeMonths !== null && half.maxAgeMonths !== null && half.maxAgeMonths < half.minAgeMonths)
    fail(path, 'invalid age range');
  if (half.status === 'published') {
    if (half.minAgeMonths === null || !half.schedule || !half.summary) fail(path, 'published half day needs age and hours');
    refs(half.sources, item.sources, path, 'provider');
  }
  if (half.status === 'not-offered') refs(half.sources, item.sources, path, 'provider');
  fact(item.camera, item.sources, path, ['status']);
  choice(item.camera.status, ['parent-live', 'legacy-live', 'request-only', 'staff-only', 'unknown'], path);
  if (item.camera.status !== 'unknown') {
    if (!item.camera.summary) fail(path, 'camera status needs explanation');
    refs(item.camera.sources, item.sources, path, 'provider');
  }
}
function validateLicensing(item, path) {
  const license = item.licensing;
  fact(license, item.sources, path, ['id', 'capacity', 'status', 'inspectionStatus', 'findings']);
  nullableText(license.id, path);
  number(license.capacity, path);
  choice(license.status, ['official-listed', 'unverified'], path);
  choice(license.inspectionStatus, ['official-history', 'reports-pending'], path);
  if (license.status === 'official-listed') {
    if (!license.id) fail(path, 'official listing needs license ID');
    refs(license.sources, item.sources, path, 'regulator');
  }
  if (!Array.isArray(license.findings)) fail(path, 'expected findings');
  for (const finding of license.findings) {
    keys(finding, ['date', 'type', 'summary', 'resolution', 'sources'], path);
    date(finding.date, path);
    choice(finding.type, ['complaint', 'inspection'], path);
    string(finding.summary, path);
    nullableText(finding.resolution, path);
    refs(finding.sources, item.sources, path, 'regulator');
  }
  if ((license.inspectionStatus === 'official-history') !== (license.findings.length > 0))
    fail(path, 'inspection history must match retrieved official findings');
}
export function parseDaycares(value) {
  if (!Array.isArray(value) || !value.length) fail('daycare', 'expected records');
  const ids = new Set();
  value.forEach((item, index) => {
    const path = `daycare[${index}]`;
    keys(item, ['id', 'name', 'town', 'address', 'phone', 'officialUrl', 'verifiedDate', 'focus',
      'assessment', 'halfDay', 'camera', 'dimensions', 'licensing', 'questions', 'sources'], path);
    for (const key of ['id', 'name', 'town', 'address']) string(item[key], path);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id) || ids.has(item.id)) fail(path, 'invalid or duplicate ID');
    ids.add(item.id);
    nullableText(item.phone, path);
    if (item.officialUrl !== null) https(item.officialUrl, path);
    date(item.verifiedDate, path);
    choice(item.focus, ['reference', 'verify-schedule', 'verify-care', 'half-day', 'older', 'research'], path);
    keys(item.assessment, ['reason', 'tradeoff', 'nextStep'], path);
    Object.values(item.assessment).forEach((text) => string(text, path));
    validateSources(item.sources, path);
    validateSchedule(item, path);
    const dimensions = ['activities', 'teachers', 'indoor', 'outdoor', 'food', 'care', 'screens', 'cost', 'availability'];
    keys(item.dimensions, dimensions, path);
    dimensions.forEach((key) => fact(item.dimensions[key], item.sources, `${path}.${key}`));
    validateLicensing(item, path);
    if (!Array.isArray(item.questions) || !item.questions.length) fail(path, 'expected follow-up questions');
    item.questions.forEach((question) => string(question, path));
  });
  return value;
}
