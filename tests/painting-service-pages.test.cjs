const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {pages,BASE,graph,cities}=require('../src/data/publicSeo');
test('interior and exterior service/city pages have distinct rendered content, canonical URLs and service data',()=>{
for(const kind of ['interior','exterior']){
const label=kind[0].toUpperCase()+kind.slice(1);
for(const [slug,city] of [['',null],...Object.entries(cities)]){
const route='/'+kind+'-painting'+(slug?'/'+slug.replace(/-painter$/,''):'');
const html=fs.readFileSync('build'+route+'.html','utf8');
assert.ok(pages[route]);assert.ok(html.includes('href="'+BASE+route+'"'));assert.ok(html.includes(city?label+' Painter in '+city+', FL':label+' Painting in Southwest Florida'));
assert.ok(html.includes(kind==='interior'?'Walls &amp; ceilings':'Fascia, soffits'));
assert.equal(graph(route)['@graph'].find(n=>n['@type']==='Service').serviceType,label+' painting');
for(const citySlug of Object.keys(cities))assert.ok(html.includes('href="/'+kind+'-painting/'+citySlug.replace(/-painter$/,'')+'"'));
assert.ok(!html.includes('<video'));
}
}
});
test('painting cards link to detail pages without item lists, and Gallery is absent from navigation',()=>{
const html=fs.readFileSync('build/painting.html','utf8');
assert.ok(html.includes('href="/interior-painting"'));assert.ok(html.includes('href="/exterior-painting"'));
assert.ok(!html.includes('class="painting-services-list"'));
for(const name of ['Navigation','Hamburger'])assert.ok(!/>Gallery</.test(fs.readFileSync('src/Components/'+name+'.jsx','utf8')));
});
