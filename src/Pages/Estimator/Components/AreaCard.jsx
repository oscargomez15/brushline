import React from 'react';
export default function AreaCard({area,calc,onEdit,onRemove,fmtMoney,dragHandleProps}){
 const scope=[['paintWalls','Walls'],['paintCeiling','Ceiling'],['paintDoors','Doors'],['paintBaseboard','Baseboards'],['paintTrim','Trim']].filter(([key])=>area[key]).map(([,label])=>label);
 return <div className="area-card is-collapsed"><div className="area-card-header"><div className="area-card-title"><div className="area-name">{area.clientLabel||area.name||'Unnamed Area'}</div><p>{scope.join(' · ')}</p><div className="area-sub"><span>Area price: <strong>{fmtMoney(calc.totalCost)}</strong></span></div></div><div className="area-card-actions"><button type="button" className="collapse-area-btn" onClick={onEdit}>Edit area</button><button type="button" className="remove-area-btn delete" onClick={onRemove}>Remove</button><button type="button" className="drag-handle" title="Drag to reorder" {...dragHandleProps}>☰</button></div></div></div>;
}
