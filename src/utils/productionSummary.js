const SURFACES=[['Walls','wallSqft','wallSqftPerHour','wallCost','sq ft'],['Ceilings','ceilingSqft','ceilingSqftPerHour','ceilingCost','sq ft'],['Doors','doorCount','doorsPerHour','doorCost','doors'],['Baseboards','baseboardLf','baseboardLfPerHour','baseboardCost','linear ft'],['Trim','trimLf','trimLfPerHour','trimCost','linear ft']];
function productionSummary(calcs,rates,paintCost,materialsCharge){
 const hourly=rates.loadedHourlyCost!==''&&rates.loadedHourlyCost!=null&&Number.isFinite(Number(rates.loadedHourlyCost))&&Number(rates.loadedHourlyCost)>=0?Number(rates.loadedHourlyCost):null;
 const rows=SURFACES.map(([label,quantityKey,rateKey,chargeKey,unit])=>{const quantity=calcs.reduce((s,c)=>s+(c[quantityKey]||0),0),charge=calcs.reduce((s,c)=>s+(c[chargeKey]||0),0);const rate=Number(rates[rateKey]);const hours=quantity===0?0:Number.isFinite(rate)&&rate>0?quantity/rate:null;return {label,quantity,unit,rate:rate>0?rate:null,hours,charge,laborCost:hours===null||hourly===null?null:hours*hourly};}).filter(r=>r.quantity>0);
 const complete=rows.every(r=>r.hours!==null);const hours=complete?rows.reduce((s,r)=>s+r.hours,0):null;
 const crew=Number(rates.crewSize),crewHours=hours!==null&&Number.isInteger(crew)&&crew>0?hours/crew:null;
 const laborCost=hours!==null&&hourly!==null?hours*hourly:null;
 const extras=calcs.reduce((s,c)=>s+(c.addonsTotal||0),0);
 return {rows,hours,crewHours,laborCost,paintCost,costSubtotal:laborCost===null?null:laborCost+paintCost,extras,materialsCharge,clientTotal:rows.reduce((s,r)=>s+r.charge,0)+extras+materialsCharge};
}
module.exports={productionSummary};
