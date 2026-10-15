import {render, screen, fireEvent, act} from '@testing-library/react';
import '@testing-library/jest-dom';
import AutoCarousel from './AutoCarousel';

let desktopQuery;
beforeEach(()=>{
  window.matchMedia=jest.fn(query=>{
    const media={matches:query.includes('981'),addEventListener:jest.fn((event,listener)=>{media.change=listener;}),removeEventListener:jest.fn()};
    if(query.includes('981')) desktopQuery=media;
    return media;
  });
});
test('desktop exposes several cards, navigates without empty space, and returns to one on mobile',()=>{
  const {container}=render(<AutoCarousel label="services" autoPlay={false}>{[1,2,3,4].map(n=><a key={n} href="#test">Service {n}</a>)}</AutoCarousel>);
  const visible=()=>[...container.querySelectorAll('.home-carousel-slide[aria-hidden="false"]')].map(e=>e.textContent);
  expect(visible()).toEqual(['Service 1','Service 2']);
  fireEvent.click(screen.getByRole('button',{name:'Next services'}));
  expect(visible()).toEqual(['Service 2','Service 3']);
  fireEvent.click(screen.getByRole('button',{name:'Next services'}));
  expect(visible()).toEqual(['Service 3','Service 4']);
  fireEvent.click(screen.getByRole('button',{name:'Next services'}));
  expect(visible()).toEqual(['Service 1','Service 2']);
  act(()=>{desktopQuery.matches=false;desktopQuery.change();});
  expect(visible()).toEqual(['Service 1']);
  expect(container.querySelector('.home-carousel-track').style.transform).toBe('translateX(-0%)');
  expect(container.querySelector('.home-carousel-slide[aria-hidden="true"]')).toHaveAttribute('inert');
});
test('review desktop count is three and all-fitting services need no arrows',()=>{
  const {container,unmount}=render(<AutoCarousel label="reviews" desktopItems={3}>{[1,2,3,4].map(n=><p key={n}>Review {n}</p>)}</AutoCarousel>);
  expect(container.querySelectorAll('.home-carousel-slide[aria-hidden="false"]')).toHaveLength(3);
  unmount();
  render(<AutoCarousel label="services" autoPlay={false}><p>Interior</p><p>Exterior</p></AutoCarousel>);
  expect(screen.queryByRole('button',{name:'Next services'})).not.toBeInTheDocument();
});
