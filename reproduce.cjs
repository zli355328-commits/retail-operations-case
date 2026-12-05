const fs = require('node:fs');
const zlib = require('node:zlib');
const assert = require('node:assert/strict');
const workbook = fs.readFileSync(process.argv[2]);
const files = new Map();
let end = workbook.length - 22;
while (end >= 0 && workbook.readUInt32LE(end) !== 0x06054b50) end--;
assert(end >= 0, 'Invalid workbook ZIP');
for (let i = 0, position = workbook.readUInt32LE(end + 16); i < workbook.readUInt16LE(end + 10); i++) {
  assert.equal(workbook.readUInt32LE(position), 0x02014b50);
  const nameLength = workbook.readUInt16LE(position + 28);
  const name = workbook.toString('utf8', position + 46, position + 46 + nameLength);
  const offset = workbook.readUInt32LE(position + 42);
  const data = offset + 30 + workbook.readUInt16LE(offset + 26) + workbook.readUInt16LE(offset + 28);
  files.set(name, {data, size: workbook.readUInt32LE(position + 20), method: workbook.readUInt16LE(position + 10)});
  position += 46 + nameLength + workbook.readUInt16LE(position + 30) + workbook.readUInt16LE(position + 32);
}
function member(name) {
  const {data, size, method} = files.get(name);
  const bytes = workbook.subarray(data, data + size);
  return (method === 8 ? zlib.inflateRawSync(bytes) : bytes).toString('utf8');
}
const decode = value => value.replace(/&(amp|lt|gt|quot|apos);/g, (_, entity) => ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})[entity]);
const strings = [...member('xl/sharedStrings.xml').matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)]
  .map(([, item]) => [...item.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(match => decode(match[1])).join(''));
const rows = member('xl/worksheets/sheet1.xml');
const orders = new Map();
const firstSeen = new Map();
const skuNames = new Map();
let sourceRows = -1;
let includedRows = 0;
for (const [, sourceRow] of rows.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
  sourceRows++;
  if (!sourceRows) continue;
  const row = {};
  for (const [, attrs, value] of sourceRow.matchAll(/<c\b([^>]*?)(?<!\/)>(?:(?!<\/?c\b).)*?<v>([^<]*)<\/v>(?:(?!<\/?c\b).)*?<\/c>/g)) {
    const col = attrs.match(/\br="([A-H])\d+"/)?.[1];
    if (col) row[col] = attrs.includes('t="s"') ? strings[Number(value)] : value;
  }
  const {A:invoice, B:sku, C:description, D:quantity, E:serial, F:price, G:customer, H:country} = row;
  if (country !== 'United Kingdom' || !/^\d+$/.test(invoice ?? '') || !/^\d{5}[A-Z]*$/.test(sku ?? '') || !(+quantity > 0 && +price > 0)) continue;
  const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(+serial) * 86400000).toISOString().slice(0,10);
  const cents = Math.round(+quantity * +price * 100);
  includedRows++;
  if (customer && (!firstSeen.has(customer) || date < firstSeen.get(customer))) firstSeen.set(customer,date);
  if (description && !skuNames.has(sku)) skuNames.set(sku,description);
  if (!orders.has(invoice)) orders.set(invoice, {date,customer,skus:new Map(),value:0});
  const order = orders.get(invoice);
  assert.equal(order.date,date);
  assert.equal(order.customer,customer);
  order.value += cents;
  order.skus.set(sku, (order.skus.get(sku) ?? 0) + cents);
}
assert.equal(sourceRows, 541909);
const basketAudit = [...orders.values()]
  .filter(order => order.date.startsWith('2011-06') && order.skus.has('22502'))
  .map(order => [order.date, order.skus.get('22502'), order.customer ? firstSeen.get(order.customer).slice(0,7) : null])
  .sort((a,b) => b[1] - a[1]);
console.log('June SKU 22502 largest invoice lines (date, pence, customer first observed month):', basketAudit.slice(0,3));
const months = {};
const empty = () => ({orders:0,sales:0,buyers:new Set(),skus:{}});
for (const {date,customer,skus,value} of orders.values()) {
  const month = date.slice(0,7);
  if (month === '2011-12') continue;
  months[month] ??= {all:empty(),first:empty(),repeat:empty(),unknown:empty()};
  const cohort = !customer ? 'unknown' : firstSeen.get(customer).slice(0,7) === month ? 'first' : 'repeat';
  for (const group of ['all',cohort]) {
    const current = months[month][group];
    current.orders++;
    current.sales += value;
    if (customer) current.buyers.add(customer);
    for (const [sku,cents] of skus) {
      current.skus[sku] ??= [0,0];
      current.skus[sku][0] += cents;
      current.skus[sku][1]++;
    }
  }
}
for (const [month,groups] of Object.entries(months)) {
  for (const metric of ['orders','sales']) assert.equal(groups.all[metric],groups.first[metric]+groups.repeat[metric]+groups.unknown[metric],month);
  for (const entry of Object.values(groups)) {
    assert.equal(Object.values(entry.skus).reduce((sum, [cents]) => sum + cents,0),entry.sales);
    entry.buyers = entry.buyers.size;
  }
}
assert.equal(Object.keys(months).length,12);
fs.writeFileSync(process.argv[3],JSON.stringify({months,skuNames:Object.fromEntries(skuNames),sourceRows,includedRows}));
console.table(Object.fromEntries(Object.entries(months).map(([month, groups]) => [month,
  Object.fromEntries(Object.entries(groups).map(([key,{orders,sales,buyers}]) => [key,[orders,sales/100,buyers].join(' / ')]))])));
