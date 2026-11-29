import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import EstimatePipeline from './EstimatePipeline';
jest.mock('netlify-identity-widget', () => ({ currentUser: () => ({ jwt: async () => 'token' }) }));
const job = {id:'q1',quoteNumber:'Q1',clientName:'Customer',grandTotal:5000,stage:'sent',revision:0,nextAction:'',followUpDate:'',notes:'',lostReason:''};
const response = (data,ok=true)=>({ok,json:async()=>data});
function mount(){render(<MemoryRouter><EstimatePipeline /></MemoryRouter>);}
test('stage changes save with authentication and move the card to the destination',async()=>{
 global.fetch=jest.fn().mockResolvedValueOnce(response({items:[job]})).mockResolvedValueOnce(response({item:{...job,stage:'verbal',revision:1}}));mount();
 fireEvent.change(await screen.findByLabelText('Stage for Customer'),{target:{value:'verbal'}});
 await screen.findByText('Customer saved in Verbal Yes.');
 expect(within(screen.getByRole('region',{name:'Verbal Yes'})).getByText('Customer')).toBeTruthy();
 expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({id:'q1',stage:'verbal',revision:0});expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer token');
});
test('failed save retains the original stage; hold opens a details dialog',async()=>{
 global.fetch=jest.fn().mockResolvedValueOnce(response({items:[job]})).mockResolvedValueOnce(response({error:'Conflict: refresh the board'},false));mount();
 fireEvent.change(await screen.findByLabelText('Stage for Customer'),{target:{value:'discussing'}});await screen.findByRole('alert');
 expect(screen.getByLabelText('Stage for Customer').value).toBe('sent');
 fireEvent.change(screen.getByLabelText('Stage for Customer'),{target:{value:'on_hold'}});
 expect(screen.getByRole('dialog',{name:'Pipeline details'})).toBeTruthy();expect(screen.getByLabelText('Follow-up date').required).toBe(true);expect(screen.getByLabelText('Reason for hold').required).toBe(true);
});
test('each stage pages at 20 cards and search covers hidden cards',async()=>{
 global.fetch=jest.fn().mockResolvedValue(response({items:Array.from({length:21},(_,i)=>({...job,id:`q${i}`,clientName:`Client ${i}`}))}));mount();await screen.findByText('Client 0');expect(screen.queryByText('Client 20')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Next'}));expect(screen.getByText('Client 20')).toBeTruthy();fireEvent.change(screen.getByLabelText('Search pipeline'),{target:{value:'Client 0'}});expect(screen.getByText('Client 0')).toBeTruthy();
});
test('dragging a handle into another column saves the destination stage', async()=>{
 const { act } = require('@testing-library/react');
 window.PointerEvent = class extends MouseEvent { constructor(type, props) { super(type, props); Object.defineProperty(this, 'isPrimary', {value:true}); } };
 const rect = jest.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(){const label=this.getAttribute('aria-label');const x=label==='Discussing / Revising'?400:label==='Estimate Sent'?100:0;return {x,y:0,left:x,top:0,right:x+250,bottom:600,width:250,height:600,toJSON(){}};});
 global.fetch=jest.fn().mockResolvedValueOnce(response({items:[job]})).mockResolvedValueOnce(response({item:{...job,stage:'discussing',revision:1}}));mount();
 const handle=await screen.findByRole('button',{name:'Drag Customer'});
 fireEvent.pointerDown(handle,{clientX:120,clientY:100,button:0,bubbles:true});
 fireEvent.pointerMove(document,{clientX:450,clientY:100,bubbles:true});
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,30));});
 fireEvent.pointerMove(document,{clientX:460,clientY:100,bubbles:true});
 fireEvent.pointerUp(document,{clientX:460,clientY:100,bubbles:true});
 await screen.findByText('Customer saved in Discussing / Revising.');
 expect(JSON.parse(fetch.mock.calls[1][1].body).stage).toBe('discussing');rect.mockRestore();delete window.PointerEvent;
});

const productionJob = {...job,stage:'ready',scheduledDate:'',crew:'',startedAt:null,completedAt:null,payment:{label:'Unpaid',paid:0,balance:5000,unbilled:1,invoices:[],fullyPaid:false},changeOrders:[]};
test('cards start compact and reveal details on demand',async()=>{
 global.fetch=jest.fn().mockResolvedValue(response({items:[job]}));const {container}=render(<MemoryRouter><EstimatePipeline /></MemoryRouter>);await screen.findByText('Customer');const details=container.querySelector('details');expect(details.open).toBe(false);fireEvent.click(within(details).getByText('Details'));expect(details.open).toBe(true);expect(screen.getByRole('combobox',{name:'Stage for Customer'})).toBeTruthy();
});
test('production scheduling asks for date and crew then saves through Jobs endpoint',async()=>{
 global.fetch=jest.fn().mockResolvedValueOnce(response({items:[productionJob]})).mockResolvedValueOnce(response({item:{...productionJob,stage:'scheduled',crew:'Crew A',scheduledDate:'2026-12-01',revision:1}}));render(<MemoryRouter><EstimatePipeline production /></MemoryRouter>);
 fireEvent.change(await screen.findByLabelText('Stage for Customer'),{target:{value:'scheduled'}});fireEvent.change(screen.getByLabelText('Scheduled date'),{target:{value:'2026-12-01'}});fireEvent.change(screen.getByLabelText('Assigned crew'),{target:{value:'Crew A'}});fireEvent.click(screen.getByRole('button',{name:'Save details'}));await screen.findByText('Customer saved in Scheduled.');expect(fetch.mock.calls[1][0]).toBe('/.netlify/functions/job-pipeline');expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({stage:'scheduled',crew:'Crew A',scheduledDate:'2026-12-01'});
});
test('unpaid job cannot be closed by moving a card',async()=>{
 global.fetch=jest.fn().mockResolvedValue(response({items:[{...productionJob,stage:'completed',startedAt:'2026-11-01',completedAt:'2026-11-02'}]}));render(<MemoryRouter><EstimatePipeline production /></MemoryRouter>);fireEvent.change(await screen.findByLabelText('Stage for Customer'),{target:{value:'closed'}});await screen.findByRole('alert');expect(fetch).toHaveBeenCalledTimes(1);expect(screen.getByLabelText('Stage for Customer').value).toBe('completed');
});
test('automatically closed paid cards are locked but details remain editable',async()=>{
 global.fetch=jest.fn().mockResolvedValue(response({items:[{...productionJob,stage:'closed',payment:{...productionJob.payment,label:'Paid in Full',fullyPaid:true,paid:5000,balance:0}}]}));const {container}=render(<MemoryRouter><EstimatePipeline production /></MemoryRouter>);await screen.findByText('Customer');expect(within(screen.getByRole('region',{name:'Closed / Paid'})).getByText('Customer')).toBeTruthy();expect(screen.getByRole('button',{name:'Drag Customer'}).disabled).toBe(true);fireEvent.click(container.querySelector('summary'));expect(screen.getByRole('combobox',{name:'Stage for Customer'}).disabled).toBe(true);expect(screen.getByRole('button',{name:'Edit details'}).disabled).toBe(false);expect(screen.getByText('Paid in Full').className).toContain('ep-payment-paid');
});
