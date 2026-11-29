import React from 'react';
import '../Styling/CrmLoading.css';

export default function CrmLoading({ title = 'workspace', compact = false }) {
  return <div className={`crm-loading${compact ? ' crm-loading-compact' : ''}`} role="status" aria-live="polite">
    <div className="crm-loading-art" aria-hidden="true"><span className="crm-loading-swipe"/><span className="crm-loading-roller"/><i/><i/><i/></div>
    <span>Loading {title.toLowerCase()}<span className="crm-loading-dots" aria-hidden="true"><b>.</b><b>.</b><b>.</b></span></span>
  </div>;
}
