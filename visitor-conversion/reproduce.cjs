const fs = require('node:fs');
const assert = require('node:assert/strict');
const [input, output] = process.argv.slice(2);
if (!input) throw new Error('Usage: node reproduce.cjs online_shoppers_intention.csv [summary.json]');
const [header, ...lines] = fs.readFileSync(input, 'utf8').trim().split(/\r?\n/);
const columns = header.replace(/^\uFEFF/, '').split(',');
const months = ['Feb','Mar','May','June','Jul','Aug','Sep','Oct','Nov','Dec'];
const visitorGroups = ['returning','remaining'];
const depthGroups = ['0','1–4','5–19','20+'];
const blank = () => ({sessions:0, purchases:0});
const asGroups = keys => Object.fromEntries(keys.map(key => [key,blank()]));
const summary = Object.fromEntries(months.map(month => [month,{
  all:blank(), visitor:asGroups(visitorGroups),
  depth:Object.fromEntries(['all',...visitorGroups].map(key=>[key,asGroups(depthGroups)]))
}]));
function add(bucket, bought) {
  bucket.sessions++;
  bucket.purchases += Number(bought);
}
for (const line of lines) {
  const items = line.split(',');
  assert.equal(items.length,columns.length);
  const row = Object.fromEntries(columns.map((column,index) => [column,items[index]]));
  assert(['TRUE','FALSE'].includes(row.Revenue.toUpperCase()));
  assert(['Returning_Visitor','New_Visitor','Other'].includes(row.VisitorType));
  const month = summary[row.Month];
  assert(month,'Unsupported source month: '+row.Month);
  const visitor = row.VisitorType === 'Returning_Visitor' ? 'returning' : 'remaining';
  const count = Number(row.ProductRelated);
  assert(Number.isInteger(count) && count >= 0);
  const depth = count === 0 ? '0' : count < 5 ? '1–4' : count < 20 ? '5–19' : '20+';
  const bought = row.Revenue.toUpperCase() === 'TRUE';
  add(month.all,bought);
  add(month.visitor[visitor],bought);
  add(month.depth.all[depth],bought);
  add(month.depth[visitor][depth],bought);
}
const total = Object.values(summary).reduce((state,{all})=>({
  sessions:state.sessions+all.sessions,purchases:state.purchases+all.purchases
}),blank());
assert.deepEqual(total,{sessions:12330,purchases:1908},'Mismatched UCI source totals');
const rate = record => record.purchases / record.sessions;
function decompose(before, after) {
  const breakdown = visitorGroups.map(group => {
    const a = before.visitor[group], b = after.visitor[group];
    const w0 = a.sessions/before.all.sessions, w1 = b.sessions/after.all.sessions;
    const r0 = rate(a), r1 = rate(b);
    return {group,mix:(w1-w0)*(r0+r1)/2,within:(r1-r0)*(w0+w1)/2};
  });
  const difference = rate(after.all)-rate(before.all);
  assert(Math.abs(difference-breakdown.reduce((sum,x)=>sum+x.mix+x.within,0))<1e-12);
  return {difference,breakdown};
}
for (const before of months) for (const after of months) decompose(summary[before],summary[after]);
if (output) fs.writeFileSync(output,JSON.stringify({months,summary,total})+'\n');
console.table(months.map(month=>({month,...summary[month].all,rate:rate(summary[month].all), returning:rate(summary[month].visitor.returning), remaining:rate(summary[month].visitor.remaining)})));
for(const [a,b] of [['Oct','Nov'],['Nov','Dec'],['Sep','Nov']]) {
  console.log(a,b,JSON.stringify(decompose(summary[a],summary[b])),JSON.stringify(summary[a]),JSON.stringify(summary[b]));
}
