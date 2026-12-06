'use strict';
// Vendor opzoeken in de (offline meegeleverde) IEEE OUI-database.
let db = null;

/** Bit 1 van het eerste octet = lokaal beheerd adres (bijv. privé-wifi-adres van iPhone/Android/Windows). */
function isPrivateMac(mac) {
  const hex = String(mac || '').replace(/[^0-9A-Fa-f]/g, '');
  return hex.length === 12 && (parseInt(hex.slice(0, 2), 16) & 0x02) !== 0;
}

function lookupVendor(mac) {
  if (!mac) return '';
  const hex = mac.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  if (hex.length !== 12) return '';
  if (isPrivateMac(mac)) return ''; // geen fabrikant: de interface toont hiervoor een vertaalde tekst
  if (!db) {
    try {
      db = require('oui-data');
    } catch (_) {
      db = {};
    }
  }
  const entry = db[hex.slice(0, 6)];
  return entry ? String(entry).split('\n')[0].trim() : '';
}

module.exports = { lookupVendor, isPrivateMac };
