import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import GoogleAdsConnection from './GoogleAdsConnection';
jest.mock('netlify-identity-widget', () => ({ currentUser: () => ({ jwt: async () => 'test-token' }) }));
const connected = { configured:true, connected:true, customerId:'1063728437', connectedAt:'2026-11-29T10:00:00Z', autoSync:false };
test('unconfigured connection offers no misleading connect action', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok:true, json:async()=>({configured:false,connected:false}) });
  render(<MemoryRouter><GoogleAdsConnection/></MemoryRouter>);
  expect(await screen.findByText(/Server setup is needed/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Connect Google Ads'})).toBeNull();
});
test('preview does not import; a successful import enables automatic sync controls', async () => {
  let imported = false;
  global.fetch = jest.fn(async(url,options)=>({ok:true,json:async()=>{
    if(url.endsWith('google-ads-connection')) return {...connected,status:imported?{lastSuccessAt:'2026-11-29T11:00:00Z'}:null};
    const action=JSON.parse(options.body).action;
    if(action==='preview')return {total:1,sample:[{fullName:'Customer',service:'Painting',type:'PHONE_CALL'}]};
    imported=true;return {created:1,updated:0};
  }}));
  render(<MemoryRouter><GoogleAdsConnection/></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button',{name:'Preview leads'}));
  await screen.findByText('1 leads available'); expect(imported).toBe(false);
  expect(screen.getByRole('button',{name:'Enable automatic import'}).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Sync leads now'}));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Enable automatic import'}).disabled).toBe(false));
  expect(screen.getByText(/Imported 1 new leads/)).toBeTruthy();
});
