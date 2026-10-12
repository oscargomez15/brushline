import {render, screen, fireEvent, act, waitFor} from '@testing-library/react';
import '@testing-library/jest-dom';
import ProjectAddressFields, {addressFromParts, placeAddressParts} from './ProjectAddressFields';
const components = [
  {types:['street_number'],long_name:'123'}, {types:['route'],long_name:'Main Street'},
  {types:['locality'],long_name:'Naples'}, {types:['administrative_area_level_1'],short_name:'FL'},
  {types:['postal_code'],long_name:'34102'},
];
test('structured addresses preserve unit in the booking address',()=>{
  expect(addressFromParts({...placeAddressParts(components),unit:'Suite 4'})).toBe('123 Main Street, Suite 4, Naples, FL 34102');
});
test('keyboard selection fills separate fields without replacing the unit',async()=>{
  jest.useFakeTimers();
  window.google={maps:{places:{AutocompleteService:function(){this.getPlacePredictions=(request,callback)=>callback([{place_id:'one',description:'123 Main Street, Naples, FL'}]);},PlacesService:function(){this.getDetails=(request,callback)=>callback({address_components:components});}}}};
  const {container}=render(<ProjectAddressFields />);
  fireEvent.change(screen.getByLabelText(/Apartment/),{target:{value:'Suite 4'}});
  const street=screen.getByRole('combobox');
  fireEvent.change(street,{target:{value:'123 Main'}});
  act(()=>jest.advanceTimersByTime(300));
  fireEvent.keyDown(street,{key:'ArrowDown'});
  fireEvent.keyDown(street,{key:'Enter'});
  await waitFor(()=>expect(screen.getByLabelText('City')).toHaveValue('Naples'));
  expect(screen.getByLabelText('State')).toHaveValue('FL');
  expect(screen.getByLabelText('ZIP code')).toHaveValue('34102');
  expect(container.querySelector('input[name="address"]')).toHaveValue('123 Main Street, Suite 4, Naples, FL 34102');
  delete window.google; jest.useRealTimers();
});
