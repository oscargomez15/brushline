import React,{useState} from 'react';
import CrmModal from '../../../Components/CrmModal';
import {AREA_OPTIONS} from '../constants';
import AreaScope from './AreaConditions';
import '../../../Styling/AreaWizard.css';
export default function AreaWizard({initialArea,onSave,onClose}){
 const [area,setArea]=useState({...initialArea,clientLabel:initialArea.clientLabel??initialArea.name??''}),[step,setStep]=useState(0),[error,setError]=useState('');
 const update=(key,value)=>setArea(old=>({...old,[key]:value}));const number=key=>Number(area[key])||0;const L=number('length'),W=number('width'),H=number('height');
 function next(e){e.preventDefault();setError('');if(step===0&&(!area.name.trim()||!area.clientLabel.trim())){setError('Choose an area and enter the exact client label.');return;}
 if(step===1&&['length','width','height'].some(key=>!Number.isFinite(Number(area[key]))||Number(area[key])<=0)){setError('Enter a positive length, width, and height.');return;}
 if(step<2){setStep(step+1);return;}
 if(!['paintWalls','paintCeiling','paintDoors','paintBaseboard','paintTrim'].some(key=>area[key])){setError('Select at least one surface to paint.');return;}
 if(area.paintDoors&&(!Number.isInteger(Number(area.doorCount))||number('doorCount')<1||number('doorWidthIn')<=0||number('doorHeightIn')<=0)){setError('Enter the door count and positive door dimensions.');return;}
 if(area.paintTrim&&(number('trimLf')<=0||number('trimWidthIn')<=0)){setError('Enter positive trim length and width.');return;}
 onSave({...area,collapsed:true});}
 const input=(key,label,unit='ft')=><label>{label} ({unit})<input type="number" min="0" step={key==='doorCount'?'1':'any'} value={area[key]??''} onChange={e=>update(key,e.target.value)}/></label>;
 return <CrmModal label="Add painting area" onDismiss={onClose} onClick={onClose}><form className="area-wizard" onSubmit={next}><header><span>Step {step+1} of 3</span><h2>{['Area & client label','Measurements & calculations','Surfaces to paint'][step]}</h2></header><ol className="area-wizard-steps">{['Area','Measurements','Surfaces'].map((label,i)=><li key={label} aria-current={step===i?'step':undefined}>{i+1}. {label}</li>)}</ol>{error&&<p role="alert">{error}</p>}
 {step===0&&<><label>Area type<select value={area.name} onChange={e=>update('name',e.target.value)}><option value="">Choose an area</option>{[...new Set([...AREA_OPTIONS,'Other',...(area.name?[area.name]:[])])].map(name=><option key={name}>{name}</option>)}</select></label><label>Client-facing label<input maxLength={150} value={area.clientLabel} placeholder="e.g., Upstairs guest bedroom" onChange={e=>update('clientLabel',e.target.value)}/></label><p>This label will appear exactly as entered on the client’s estimate.</p><div className="area-label-preview">Client preview: <strong>{area.clientLabel||'Your area label'}</strong></div></>}
 {step===1&&<><div className="area-wizard-grid"><div>{input('length','Length')}{input('width','Width')}{input('height','Height')}{input('doorCount','Door count','doors')}{input('doorWidthIn','Door width','in')}{input('doorHeightIn','Door height','in')}{input('trimLf','Trim length','linear ft')}{input('trimWidthIn','Trim width','in')}</div><section className="area-formulas" aria-live="polite"><h3>Calculated measurements</h3><p>Walls: 2 × ({L} + {W}) × {H} = <strong>{(2*(L+W)*H).toFixed(2)} sq ft</strong></p><p>Ceiling: {L} × {W} = <strong>{(L*W).toFixed(2)} sq ft</strong></p><p>Baseboard: 2 × ({L} + {W}) = <strong>{(2*(L+W)).toFixed(2)} linear ft</strong></p><p>Doors (both sides): count × width ÷ 12 × height ÷ 12 × 2 = <strong>{(number('doorCount')*number('doorWidthIn')/12*number('doorHeightIn')/12*2).toFixed(2)} sq ft</strong></p><p>Trim: length × width ÷ 12 = <strong>{(number('trimLf')*number('trimWidthIn')/12).toFixed(2)} sq ft</strong></p><small>Gross rectangular room measurements; openings are not deducted. Only the surfaces selected next will be priced.</small></section></div></>}
 {step===2&&<><p><strong>{area.clientLabel}</strong> · {L} × {W} × {H} ft</p><AreaScope area={area} onUpdate={update}/><p>Pricing comes from the Production Rates saved with this estimate.</p></>}
 <footer><button type="button" onClick={onClose}>Cancel</button>{step>0&&<button type="button" onClick={()=>{setError('');setStep(step-1);}}>Back</button>}<button type="submit">{step===2?'Add area':'Next'}</button></footer></form></CrmModal>;
}
