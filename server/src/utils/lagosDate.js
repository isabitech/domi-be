// Nigeria is UTC+1 all year. Returns the calendar day there as YYYY-MM-DD.
export const lagosDay = (date = new Date()) => new Date(date.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);

export const isCalendarDay = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
