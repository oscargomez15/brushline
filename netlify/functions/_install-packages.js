function normalizeInstallPackages(payload) {
  if (payload.jobType !== 'general_install' || !payload.scopePackages?.length) return;
  if (!Array.isArray(payload.scopePackages) || payload.scopePackages.length !== 2) throw Error('Provide Good and Best packages.');
  const packages = ['good', 'best'].map(key => {
    const pkg = payload.scopePackages.find(p => p.key === key);
    if (!pkg || !Array.isArray(pkg.lineItems) || !pkg.lineItems.length) throw Error('Each package needs a scope and price.');
    const lineItems = pkg.lineItems.map(item => {
      const price = Number(item.price);
      if (!item.title?.trim() || !item.description?.trim() || !Number.isFinite(price) || price <= 0) throw Error('Each package item needs a description and positive price.');
      return {...item, price, excluded:false};
    });
    const total = Math.round(lineItems.reduce((sum,item)=>sum+item.price,0)*100)/100;
    if (!Number.isFinite(total) || total <= 0) throw Error('Invalid package total.');
    return {key,label:key === 'good' ? 'Good' : 'Best',lineItems,total};
  });
  if (packages[1].total <= packages[0].total) throw Error('Best must cost more than Good.');
  const selected = packages.find(p=>p.key === payload.selectedPackageKey) || packages[0];
  Object.assign(payload,{scopePackages:packages,selectedPackageKey:selected.key,lineItems:selected.lineItems,grandTotal:selected.total,packageBaseTotal:selected.total,paintAdjustment:0,scopeItems:[]});
}
module.exports={normalizeInstallPackages};
