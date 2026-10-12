import { useEffect, useId, useRef, useState } from 'react';
import { MapPin } from 'lucide-react';

export const addressFromParts = parts => [parts.street, parts.unit, parts.city, [parts.state, parts.zip].filter(Boolean).join(' ')].map(value => String(value || '').trim()).filter(Boolean).join(', ');

export function placeAddressParts(components) {
  const part = (type, short = false) => { const item = components.find(component => component.types.includes(type)); return item?.[short ? 'short_name' : 'long_name'] || ''; };
  return {street:[part('street_number'), part('route')].filter(Boolean).join(' '), city:part('locality') || part('sublocality_level_1') || part('postal_town'), state:part('administrative_area_level_1', true), zip:part('postal_code')};
}

export default function ProjectAddressFields() {
  const [address, setAddress] = useState({street:'', unit:'', city:'', state:'FL', zip:''});
  const [suggestions, setSuggestions] = useState([]), [open, setOpen] = useState(false), [active, setActive] = useState(-1);
  const services = useRef(null), request = useRef(0), timer = useRef(null), street = useRef(null);
  const listId = useId();
  useEffect(() => {
    let alive = true;
    const requestState = request;
    const init = () => {
      if (!alive || !window.google?.maps?.places) return;
      services.current = { auto:new window.google.maps.places.AutocompleteService(), places:new window.google.maps.places.PlacesService(document.createElement('div')) };
    };
    let script = document.querySelector('script[data-google-places="true"]');
    if (window.google?.maps?.places) init();
    else if (process.env.REACT_APP_GOOGLE_MAPS_API_KEY) {
      if (!script) {
        script = document.createElement('script');
        script.src = `https://maps.googleapis.com/maps/api/js?key=${process.env.REACT_APP_GOOGLE_MAPS_API_KEY}&libraries=places`;
        script.async = true; script.dataset.googlePlaces = 'true';
        document.head.appendChild(script);
      }
      script.addEventListener('load', init);
    }
    return () => { alive = false; requestState.current++; clearTimeout(timer.current); script?.removeEventListener('load', init); };
  }, []);
  function changeStreet(value) {
    setAddress(current => ({...current, street:value})); setSuggestions([]); setActive(-1); setOpen(true);
    clearTimeout(timer.current); const id = ++request.current;
    if (value.trim().length < 3 || !services.current) return;
    timer.current = setTimeout(() => services.current.auto.getPlacePredictions({input:value, types:['address'], componentRestrictions:{country:'us'}}, predictions => { if (request.current === id) setSuggestions(predictions || []); }), 250);
  }
  function choose(prediction) {
    clearTimeout(timer.current); const id = ++request.current;
    setSuggestions([]); setOpen(false); setActive(-1);
    services.current.places.getDetails({placeId:prediction.place_id, fields:['address_components']}, place => {
      if (request.current !== id || !place?.address_components) return;
      const parsed = placeAddressParts(place.address_components);
      if (parsed.street) setAddress(current => ({...current, ...parsed}));
    });
  }
  const update = key => event => { request.current++; setAddress(current => ({...current, [key]:event.target.value})); };
  return <div className="project-address-fields">
    <input type="hidden" name="address" value={addressFromParts(address)} />
    <div className="project-street-helper" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <label htmlFor={`${listId}-street`}>Street address</label>
      <input ref={street} id={`${listId}-street`} name="addressStreet" value={address.street} onChange={event => changeStreet(event.target.value)} onFocus={() => setOpen(true)} required maxLength={200} autoComplete="address-line1" role="combobox" aria-autocomplete="list" aria-expanded={open && suggestions.length > 0} aria-controls={listId} aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined} onKeyDown={event => {
        if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); }
        if (!open || !suggestions.length) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive(value => (value + (event.key === 'ArrowDown' ? 1 : suggestions.length - 1) + suggestions.length) % suggestions.length); }
        if (event.key === 'Enter' && active >= 0) { event.preventDefault(); choose(suggestions[active]); }
      }} />
      {open && suggestions.length > 0 && <ul id={listId} className="project-address-suggestions" role="listbox" aria-label="Suggested addresses">{suggestions.map((prediction,index) => <li key={prediction.place_id} id={`${listId}-${index}`} role="option" aria-selected={active === index} onMouseDown={event => event.preventDefault()} onClick={() => choose(prediction)} className={active === index ? 'active' : ''}><MapPin size={17} aria-hidden="true" /><span>{prediction.description}</span></li>)}<li className="project-address-attribution" role="presentation">Powered by Google</li></ul>}
    </div>
    <label>Apartment, suite, or unit <span>(optional)</span><input name="addressUnit" value={address.unit} onChange={update('unit')} autoComplete="address-line2" maxLength={60} /></label>
    <div className="project-address-locality">
      <label>City<input name="addressCity" value={address.city} onChange={update('city')} autoComplete="address-level2" required maxLength={100} /></label>
      <label>State<input name="addressState" value={address.state} onChange={update('state')} autoComplete="address-level1" required maxLength={2} pattern="[A-Za-z]{2}" title="Two-letter state code" /></label>
      <label>ZIP code<input name="addressZip" value={address.zip} onChange={update('zip')} autoComplete="postal-code" inputMode="numeric" required maxLength={10} pattern="[0-9]{5}(-[0-9]{4})?" title="Five-digit ZIP code" /></label>
    </div>
  </div>;
}
