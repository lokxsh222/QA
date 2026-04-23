/**
 * Time range options and filtering for dashboard charts.
 */

export const DASHBOARD_TIME_RANGES = [
  { value: '1m', label: '1 month' },
  { value: '3m', label: '3 months' },
  { value: '6m', label: '6 months' },
  { value: '1y', label: '1 year' }
];

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Returns the start date (ISO string) for the given range: from (now - range) to now.
 * @param {'1m'|'3m'|'6m'|'1y'} range
 * @returns {string} ISO date string
 */
export function getStartDateForRange(range) {
  const now = Date.now();
  let days;
  switch (range) {
    case '1m':
      days = 30;
      break;
    case '3m':
      days = 90;
      break;
    case '6m':
      days = 180;
      break;
    case '1y':
      days = 365;
      break;
    default:
      days = 90;
  }
  return new Date(now - days * MS_PER_DAY).toISOString();
}

/**
 * Filters items that have created_at >= start of range.
 * @param {Array<{ created_at?: string }>} items
 * @param {string} range - '1m' | '3m' | '6m' | '1y'
 * @returns {Array}
 */
export function filterByTimeRange(items, range) {
  if (!Array.isArray(items)) return [];
  const start = getStartDateForRange(range);
  return items.filter((item) => {
    const createdAt = item.created_at || item.created;
    if (!createdAt) return true;
    return String(createdAt) >= start;
  });
}
