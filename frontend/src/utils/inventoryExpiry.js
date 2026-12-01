import { getInventoryItemCodeForStockRow } from './inventoryStock';

const EXPIRY_OVERRIDE_VERSION = 'med-expiry-2027-03-08';

const parseInventoryExpiryDate = (value) => {
  if (!value) return null;
  if (typeof value.toDate === 'function') {
    const date = value.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  const dateText = String(value).trim();
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText);
  const date = dateOnlyMatch
    ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
    : new Date(dateText);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const getDaysUntilInventoryExpiry = (value, today = new Date()) => {
  const expiryDate = parseInventoryExpiryDate(value);
  if (!expiryDate) return null;

  const expiryDay = new Date(
    expiryDate.getFullYear(),
    expiryDate.getMonth(),
    expiryDate.getDate()
  );
  const currentDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((expiryDay.getTime() - currentDay.getTime()) / 86400000);
};

export const isInventoryExpiryWithinDays = (value, days = 30, today = new Date()) => {
  const daysUntilExpiry = getDaysUntilInventoryExpiry(value, today);
  return daysUntilExpiry !== null && daysUntilExpiry >= 0 && daysUntilExpiry <= days;
};

export const getExpiryDateForInventoryCode = (itemCode) => {
  const match = /^MED-(\d+)$/.exec(itemCode || '');
  if (!match) return null;

  const codeNumber = Number(match[1]);
  if ([1, 2, 4, 5].includes(codeNumber)) return '2027-03-08';
  if (codeNumber === 3) return '2026-12-25';
  if (codeNumber >= 6 && codeNumber <= 10) return '2027-05-08';
  return null;
};

export const getInventoryExpiryDateForStockRow = (item, stockRow) => {
  const itemCode = getInventoryItemCodeForStockRow(item, stockRow);
  const itemExpiryDate = item.expiryDate && item.expiryDate !== '—'
    ? item.expiryDate
    : null;

  if (!stockRow.packageUnit) {
    return itemExpiryDate || getExpiryDateForInventoryCode(itemCode) || '—';
  }

  return item.packageExpiryDates?.[stockRow.packageUnit] ||
    getExpiryDateForInventoryCode(itemCode) ||
    itemExpiryDate ||
    '—';
};

export const getMissingInventoryExpiryUpdates = (item) => {
  const updates = {};

  if (!item.expiryDate || item.expiryDate === '—') {
    const itemExpiryDate = getExpiryDateForInventoryCode(item.itemCode);
    if (itemExpiryDate) updates.expiryDate = itemExpiryDate;
  }

  if (item.bottleStock) {
    for (const [packageUnit, itemCode] of Object.entries(item.packageItemCodes || {})) {
      if (item.packageExpiryDates?.[packageUnit]) continue;

      const expiryDate = getExpiryDateForInventoryCode(itemCode);
      if (expiryDate) updates[`packageExpiryDates.${packageUnit}`] = expiryDate;
    }
  }

  return updates;
};

export const getInventoryExpiryUpdates = (item) => {
  const updates = getMissingInventoryExpiryUpdates(item);
  if (item.expiryDateOverrideVersion === EXPIRY_OVERRIDE_VERSION) return updates;

  let hasConfiguredCode = false;
  const itemExpiryDate = getExpiryDateForInventoryCode(item.itemCode);
  if (itemExpiryDate && item.expiryDateSource !== 'production') {
    if (item.expiryDate !== itemExpiryDate) {
      hasConfiguredCode = true;
      updates.expiryDate = itemExpiryDate;
    }
  }

  for (const [packageUnit, itemCode] of Object.entries(item.packageItemCodes || {})) {
    const expiryDate = getExpiryDateForInventoryCode(itemCode);
    if (!expiryDate) continue;

    if (item.packageExpiryDateSources?.[packageUnit] === 'production') continue;
    if (item.packageExpiryDates?.[packageUnit] !== expiryDate) {
      hasConfiguredCode = true;
      updates[`packageExpiryDates.${packageUnit}`] = expiryDate;
    }
  }

  if (hasConfiguredCode) {
    updates.expiryDateOverrideVersion = EXPIRY_OVERRIDE_VERSION;
  }

  return updates;
};
