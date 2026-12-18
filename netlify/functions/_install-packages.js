function normalizeInstallPackages(payload) {
  if (!payload.scopePackages?.length) return;
  const list = payload.scopePackages;
  if (!Array.isArray(list)) throw Error('Invalid package list.');
  if (payload.jobType === 'interior' && list.every(p => ['walls_only', 'walls_ceilings', 'full'].includes(p.key))) return;
  if (![2, 3].includes(list.length)) throw Error('Provide Good and Best, with optional Better.');
  const keys = list.length === 3 ? ['good', 'better', 'best'] : ['good', 'best'];
  const packages = keys.map(key => {
    const pkg = payload.scopePackages.find(p => p.key === key);
    if (key === 'good' && pkg?.measured && ['interior', 'exterior'].includes(payload.jobType)) {
      const total = Math.round(Number(payload.grandTotal) * 100) / 100;
      if (!Array.isArray(payload.scopeItems) || !payload.scopeItems.length || !Number.isFinite(total) || total <= 0) throw Error('Good requires a measured scope and positive price.');
      return { key, label: 'Good', total, measured: true, scopeItems: payload.scopeItems, lineItems: [] };
    }
    if (!pkg || !Array.isArray(pkg.lineItems) || !pkg.lineItems.length) throw Error('Each package needs a scope and price.');
    const lineItems = pkg.lineItems.map(item => {
      const price = Number(item.price);
      if (!item.title?.trim() || !item.description?.trim() || !Number.isFinite(price) || price <= 0) throw Error('Each package item needs a description and positive price.');
      return {...item, price, excluded:false};
    });
    const total = Math.round(lineItems.reduce((sum,item)=>sum+item.price,0)*100)/100;
    if (!Number.isFinite(total) || total <= 0) throw Error('Invalid package total.');
    return {key,label:key === 'good' ? 'Good' : key === 'better' ? 'Better' : 'Best',lineItems,total};
  });
  if (packages.some((pkg, i) => i > 0 && pkg.total <= packages[i-1].total)) throw Error('Each upgrade must cost more than the previous package.');
  const selected = packages.find(p=>p.key === payload.selectedPackageKey) || packages[0];
  Object.assign(payload,{scopePackages:packages,selectedPackageKey:selected.key,lineItems:selected.lineItems,grandTotal:selected.total,packageBaseTotal:selected.total,paintAdjustment:0,scopeItems:selected.scopeItems || []});
}
module.exports={normalizeInstallPackages};
