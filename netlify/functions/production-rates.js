const {getStore}=require('@netlify/blobs');
const {DEFAULT_RATES,validateRates}=require('../../src/utils/productionRates');
const json=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
exports.handler=async(event,context)=>{
 if(!context?.clientContext?.user)return json(401,{error:'Please log in first.'});
 if(!['GET','POST'].includes(event.httpMethod))return json(405,{error:'Method not allowed'});
 try{const options={siteID:process.env.NETLIFY_SITE_ID,token:process.env.NETLIFY_AUTH_TOKEN};if(!options.siteID||!options.token)return json(503,{error:'Production rates unavailable.'});const store=getStore('production_rates',options);const previous=await store.getWithMetadata('interior',{type:'json',consistency:'strong'});
 if(event.httpMethod==='GET')return json(200,{rates:{...DEFAULT_RATES,...previous?.data.rates},revision:previous?.data.revision||0});
 let body,rates;try{body=JSON.parse(event.body||'{}');rates=validateRates(body.rates);}catch(e){return json(400,{error:e.message});}
 if(!Number.isInteger(body.revision)||body.revision!==(previous?.data.revision||0))return json(409,{error:'Rates changed in another session. Refresh before saving.'});
 const saved={rates,revision:body.revision+1,updatedAt:new Date().toISOString(),updatedBy:context.clientContext.user.sub};const result=await store.setJSON('interior',saved,previous?{onlyIfMatch:previous.etag}:{onlyIfNew:true});if(!result.modified)return json(409,{error:'Rates changed in another session. Refresh before saving.'});return json(200,saved);
 }catch(e){console.error('production-rates failed',e);return json(500,{error:'Unable to load or save production rates.'});}
};
