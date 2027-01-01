// Share the same projection between the bundled viewer and downloaded customer copies.
const availability = {
  Available: '#68ae94',
  Reserved: '#e5b653',
  Sold: '#c56362',
  'On hold': '#9284bf',
};
const statuses = Object.keys(availability);
const fields = ['number', 'size', 'facing', 'price', 'status', 'details'];
const formatSize = (values, unit = 'm') => values.map((v) => v + ' ' + unit).join(' × ');
const plotLookup = (n) =>
  String(n ?? '')
    .trim()
    .replace(/^~/, '')
    .trim()
    .toUpperCase()
    .replace(/^0+(?=\d+$)/, '');
function detailOf(row, override = row.publicDetails) {
  const source = {
    number: String(row.number ?? ''),
    size: row.size ? formatSize(row.size, row.unit) : '',
  };
  const result = Object.fromEntries(
    fields.map((k) => [k, typeof override?.[k] === 'string' ? override[k] : source[k] || ''])
  );
  if (!statuses.includes(result.status)) result.status = 'Available';
  return result;
}
function savedValues(plan, input) {
  const edits = {};
  for (const row of plan.plots) {
    const v = input?.[row.uid];
    if (typeof v?.number === 'string' && typeof v?.size === 'string') {
      edits[row.uid] = { ...detailOf(row, v), dismissed: !!v.dismissed };
    }
  }
  return edits;
}
function recordsFor(plan, edits) {
  const saved = plan.plots.map((row) => detailOf(row, edits[row.uid]));
  const used = new Set(saved.map((p) => plotLookup(p.number)).filter(Boolean));
  return plan.plots.map((row, i) => {
    const value = saved[i],
      edit = edits[row.uid];
    // Live and downloaded viewers receive only the visible number hint.
    const hint = row.suggestNumber ?? (edit ?? row.publicDetails)?.numberHint;
    const guessed = !edit?.dismissed && !value.number && hint && !used.has(plotLookup(hint));
    const estimated = !edit?.dismissed && !value.size && row.suggestSize;
    const shownNumber = value.number || (guessed ? String(hint) : '');
    const shownSize = value.size || (estimated ? formatSize(row.suggestSize) : '');
    const category = edit ? 3 : !shownNumber || !shownSize ? 2 : guessed || estimated ? 1 : 0;
    return {
      row,
      aiSuggestion: edit?.dismissed ? undefined : row.aiSuggestion,
      ...value,
      method: edit?.method ?? row.method,
      edgeLabels: edit?.edgeLabels ?? row.edgeLabels,
      edgeMetres: edit?.edgeMetres ?? row.edgeMetres,
      ref: 'B' + String(i + 1).padStart(3, '0'),
      label: (guessed ? '~' : '') + shownNumber,
      shownNumber,
      shownSize,
      guessed: !!guessed,
      estimated: !!estimated,
      category,
    };
  });
}
function collision(records, row, number) {
  return Boolean(
    number &&
      records.some((p) => p.row.uid !== row.uid && plotLookup(p.number) === plotLookup(number))
  );
}
function customerPlan(plan, edits = {}) {
  // Explicitly select public fields. Omit the PDF, size estimates and review evidence.
  const copy = {};
  for (const key of [
    'location',
    'pricePerSqFt',
    'northDegrees', 'entrance',
    'mainFrontages',
    'title',
    'scale',
    'total',
    'site',
    'parks',
    'roads',
    'other',
    'asphalt',
    'walks',
    'trees',
    'dashes',
    'plain',
    'raster',
  ]) {
    if (key in plan) copy[key] = plan[key];
  }
  copy.plots = recordsFor(plan, edits).map(({ row, guessed, shownNumber }) => {
    const { shape, inset, anchor, uid } = row;
    const publicDetails = detailOf(row, edits[uid]);
    if (guessed) publicDetails.numberHint = shownNumber;
    const safe = { shape, inset, anchor, uid, number: publicDetails.number, publicDetails };
    if (typeof row.mainRoad === 'boolean') safe.mainRoad = row.mainRoad;
    if (Number.isFinite(row.roadWidthFt) && row.roadWidthFt > 0) safe.roadWidthFt = row.roadWidthFt;
    if (publicDetails.size === detailOf(row).size) {
      for (const k of ['unit', 'size', 'method', 'edgeLabels', 'edgeMetres']) if (k in row) safe[k] = row[k];
    }
    return safe;
  });
  return copy;
}
module.exports = {
  availability,
  statuses,
  detailOf,
  formatSize,
  plotLookup,
  savedValues,
  recordsFor,
  customerPlan,
  collision,
};
