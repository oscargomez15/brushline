import React from 'react';
import {render,screen,fireEvent} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import EstimateFollowUps from './EstimateFollowUps';
jest.mock('netlify-identity-widget',()=>({currentUser:()=>({jwt:async()=> 'token'})}));
const data={items:[{id:'q',clientName:'Client',daysWaiting:3,grandTotal:1000,sentAt:'2026-11-25T12:00:00Z'}],unknownSentCount:1};
test('shows overdue client and records reply without sending email',async()=>{global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>data}).mockResolvedValueOnce({ok:true,json:async()=>({ok:true})});render(<MemoryRouter><EstimateFollowUps/></MemoryRouter>);await screen.findByText('Client');fireEvent.click(screen.getByRole('button',{name:'Client replied'}));await screen.findByText('No estimate follow-ups due right now.');expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({id:'q',action:'replied'});expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer token');});
test('failure preserves reminder and reports error',async()=>{global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>data}).mockResolvedValueOnce({ok:false,json:async()=>({error:'Save failed'})});render(<MemoryRouter><EstimateFollowUps/></MemoryRouter>);await screen.findByText('Client');fireEvent.click(screen.getByRole('button',{name:'Followed up'}));await screen.findByRole('alert');expect(screen.getByText('Client')).toBeTruthy();});
