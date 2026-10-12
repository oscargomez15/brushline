import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import EstimateScheduleStep from './EstimateScheduleStep';
const slot = {date:'2026-10-20', start:'2026-10-20T13:00:00.000Z', end:'2026-10-20T13:45:00.000Z'};
const details = {name:'Test Client', email:'client@example.com', phone:'2395550100', address:'123 Test St, Naples', service:'painting'};
const response = (body, ok = true, status = 200) => ({ok, status, json:async()=>body});
afterEach(() => { jest.restoreAllMocks(); });
test('confirmation submits selected live slot and CRM lead details', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(response({bookingToken:'signed'})).mockResolvedValueOnce(response({slots:[slot]})).mockResolvedValueOnce(response({appointmentBooked:true}));
  const confirmed = jest.fn();
  render(<EstimateScheduleStep details={details} onConfirmed={confirmed} onRequest={()=>{}} onBack={()=>{}} onBusy={()=>{}} />);
  fireEvent.click(await screen.findByRole('button',{name:'9:00 AM'}));
  fireEvent.click(screen.getByRole('button',{name:'Confirm free estimate'}));
  await waitFor(()=>expect(confirmed).toHaveBeenCalled());
  const body = JSON.parse(global.fetch.mock.calls[2][1].body);
  expect(body).toMatchObject({bookingToken:'signed', start:slot.start, confirmed:true, lead:{fullName:details.name, address:details.address, service:'painting'}});
});
test('lost confirmation locks selection and retries the same session and time', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(response({bookingToken:'signed'})).mockResolvedValueOnce(response({slots:[slot]})).mockRejectedValueOnce(new TypeError('Network interrupted')).mockResolvedValueOnce(response({appointmentBooked:true}));
  const confirmed = jest.fn();
  render(<EstimateScheduleStep details={details} onConfirmed={confirmed} onRequest={()=>{}} onBack={()=>{}} onBusy={()=>{}} />);
  fireEvent.click(await screen.findByRole('button',{name:'9:00 AM'}));
  fireEvent.click(screen.getByRole('button',{name:'Confirm free estimate'}));
  fireEvent.click(await screen.findByRole('button',{name:'Retry confirmation'}));
  await waitFor(()=>expect(confirmed).toHaveBeenCalled());
  expect(global.fetch.mock.calls[2][1].body).toBe(global.fetch.mock.calls[3][1].body);
});
test('unavailable calendar offers callback without invented times', async () => {
  global.fetch = jest.fn().mockResolvedValue(response({error:'Calendar unavailable'},false,503));
  const request = jest.fn();
  render(<EstimateScheduleStep details={details} onConfirmed={()=>{}} onRequest={request} onBack={()=>{}} onBusy={()=>{}} />);
  await screen.findByRole('alert');
  expect(screen.queryByRole('group',{name:'Available estimate times'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Ask us to call instead'}));
  expect(request).toHaveBeenCalledWith(details);
});
