// Extracts the full Deriv public catalog into data/deriv-catalog.json:
//   - contracts_list  (contract categories and their contract types)
//   - active_symbols  (every underlying market: market, submarket, name, pip size, ...)
//   - contracts_for   (per underlying: available contract types, barriers, duration limits)
//
// Usage: node scripts/extract-catalog.mjs
// Needs outbound access to wss://api.derivws.com (no token required).

import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchActiveSymbols, fetchContractsFor, fetchContractsList } from '../src/deriv.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outPath = resolve(root, 'data/deriv-catalog.json');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

let contractsList, symbols;
try {
  contractsList = await fetchContractsList();
  symbols = await fetchActiveSymbols();
} catch (err) {
  console.error(`Could not reach the Deriv public API: ${err.message}`);
  console.error('Run this from a machine with internet access to api.derivws.com.');
  process.exit(1);
}
console.log(`contracts_list: ${contractsList.length} categories`);
console.log(`active_symbols: ${symbols.length} underlyings`);

const contractsFor = {};
let failed = [];
for (const [i, s] of symbols.entries()) {
  const sym = s.underlying_symbol;
  try {
    contractsFor[sym] = await fetchContractsFor(sym);
  } catch (err) {
    failed.push(sym);
    console.warn(`contracts_for ${sym} failed: ${err.message}`);
  }
  if ((i + 1) % 10 === 0) console.log(`  ${i + 1}/${symbols.length}`);
  await pause(120); // be gentle with the public endpoint
}

await mkdir(dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify({
  fetchedAt: new Date().toISOString(),
  source: 'wss://api.derivws.com/trading/v1/options/ws/public',
  contractsList,
  activeSymbols: symbols,
  contractsFor,
  failed,
}, null, 2));
console.log(`wrote ${outPath} (${Object.keys(contractsFor).length} symbols, ${failed.length} failed)`);
