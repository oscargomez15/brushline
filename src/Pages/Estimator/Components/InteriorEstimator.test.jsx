import React from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {InteriorEstimator} from './InteriorEstimator';
import {computeAreaCalc} from '../calc';
jest.mock('netlify-identity-widget',()=>({currentUser:()=>({jwt:async()=> 'token'})}));
const area={id:'a',name:'Living Room',clientLabel:'Client exact LABEL',length:'12',width:'10',height:'8',paintWalls:true,paintCeiling:false,paintTrim:true,trimLf:'20',trimWidthIn:'3',collapsed:true,addons:[]};
const rates={wallPricePerSqft:'2',ceilingPricePerSqft:'3',baseboardPricePerLf:'4',doorPrice:'150',trimPricePerLf:'5'};
beforeEach(()=>{localStorage.clear();global.fetch=jest.fn().mockImplementation(async(url)=>({ok:true,json:async()=>url.includes('production-rates')?{rates,revision:1}:{url:'/quote/q'}}));});
test('new estimates use shared rates and send exact client labels and trim scope',async()=>{render(<MemoryRouter><InteriorEstimator customer={{firstName:'Test'}} initialAreas={[area]}/></MemoryRouter>);await waitFor(()=>expect(screen.getByRole('button',{name:/Generate Client Quote/}).disabled).toBe(false));fireEvent.click(screen.getByRole('button',{name:/Generate Client Quote/}));await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));const payload=JSON.parse(fetch.mock.calls[1][1].body);expect(payload.estimatorData.pricing.wallPricePerSqft).toBe('2');expect(payload.estimatorData.pricing.trimPricePerLf).toBe('5');expect(payload.scopeItems[0]).toMatchObject({areaName:'Client exact LABEL',scope:['Walls','Trim']});});
test('saved estimates retain their own rates including intentional zero',async()=>{render(<MemoryRouter><InteriorEstimator customer={{}} initialAreas={[area]} initialPricing={{...rates,wallPricePerSqft:'0',trimPricePerLf:'1'}}/></MemoryRouter>);await waitFor(()=>expect(screen.getByRole('button',{name:/Generate Client Quote/}).disabled).toBe(false));fireEvent.click(screen.getByRole('button',{name:/Generate Client Quote/}));await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));expect(JSON.parse(fetch.mock.calls[1][1].body).estimatorData.pricing).toMatchObject({wallPricePerSqft:'0',trimPricePerLf:'1'});});
test('trim is priced by linear footage and excluded when not selected',()=>{const calc=computeAreaCalc({...area,paintWalls:false},{trimRate:5,wallRate:2,ceilingRate:3});expect(calc.trimCost).toBe(100);expect(calc.trimSqft).toBe(5);expect(calc.totalGallons).toBe(1);expect(calc.totalCost).toBe(100);expect(computeAreaCalc({...area,paintTrim:false},{trimRate:5,wallRate:2,ceilingRate:3}).trimCost).toBe(0);});
test('parent draft echoes do not reset areas or continuously re-save',async()=>{const saves=jest.fn();function Parent(){const [draft,setDraft]=React.useState({estimatorData:{areas:[area],pricing:rates}});const onDraftChange=React.useCallback(value=>{saves(value);setDraft(value);},[]);return <InteriorEstimator customer={null} draftData={draft} onDraftChange={onDraftChange}/>;}render(<MemoryRouter><Parent/></MemoryRouter>);await waitFor(()=>expect(saves).toHaveBeenCalledTimes(1));const {act}=require('@testing-library/react');await act(async()=>{await new Promise(resolve=>setTimeout(resolve,600));});expect(saves).toHaveBeenCalledTimes(1);expect(screen.getByText('Client exact LABEL')).toBeTruthy();});

test('perimeter trim uses production width, while legacy manual trim keeps its width',()=>{expect(computeAreaCalc({...area,trimMeasurement:'perimeter'},{trimRate:5,trimWidthIn:6}).trimSqft).toBe(22);expect(computeAreaCalc(area,{trimRate:5,trimWidthIn:6}).trimSqft).toBe(5);});
test('editing replaces an area and private productivity never enters the quote payload',async()=>{render(<MemoryRouter><InteriorEstimator customer={{firstName:'Test'}} initialAreas={[area]}/></MemoryRouter>);await waitFor(()=>expect(screen.getByRole('button',{name:/Generate Client Quote/}).disabled).toBe(false));expect(screen.queryByText('Expand')).toBeNull();fireEvent.click(screen.getByRole('button',{name:'Edit area'}));fireEvent.change(screen.getByLabelText('Client-facing label'),{target:{value:'Renamed room'}});fireEvent.click(screen.getByRole('button',{name:'Save area'}));expect(screen.getAllByRole('button',{name:'Edit area'})).toHaveLength(1);fireEvent.click(screen.getByRole('button',{name:/Generate Client Quote/}));await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));const body=fetch.mock.calls[1][1].body;expect(JSON.parse(body).scopeItems[0].areaName).toBe('Renamed room');expect(body).not.toMatch(/loadedHourlyCost|wallSqftPerHour|crewSize/);});

test('measured interior offers complete Good, Better and Best scopes with increasing prices', async () => {
  render(<MemoryRouter><InteriorEstimator customer={{firstName:'Test'}} initialAreas={[area]}/></MemoryRouter>);
  const submit = screen.getByRole('button', {name:/Generate Client Quote/});
  await waitFor(() => expect(submit.disabled).toBe(false));
  fireEvent.click(screen.getByLabelText('Offer Good / Best packages'));
  fireEvent.click(screen.getByLabelText('Include Better package'));
  for (const tier of ['Better','Best']) {
    fireEvent.change(screen.getByLabelText(tier + ' — complete scope'), {target:{value:tier + ' scope'}});
    fireEvent.change(screen.getByLabelText(tier + ' — total price ($)'), {target:{value:'5000'}});
  }
  expect(submit.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Best — total price ($)'), {target:{value:'6000'}});
  fireEvent.click(submit);
  await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));
  const payload = JSON.parse(fetch.mock.calls[1][1].body);
  expect(payload.scopePackages.map(p=>p.key)).toEqual(['good','better','best']);
  expect(payload.scopePackages[0].scopeItems[0].scope).toEqual(['Walls','Trim']);
  expect(payload.scopePackages[1].lineItems[0].description).toBe('Better scope');
});
