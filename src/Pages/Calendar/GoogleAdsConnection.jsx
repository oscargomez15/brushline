import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import netlifyIdentity from 'netlify-identity-widget';
import CrmLoading from '../../Components/CrmLoading';

async function request(endpoint, body) {
  const jwt = await netlifyIdentity.currentUser()?.jwt();
  if (!jwt) throw Error('Please sign in again.');
  const response = await fetch('/.netlify/functions/' + endpoint, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || 'Google Ads is unavailable.');
  return data;
}
const callbackMessages = {
  connected: 'Google Ads connected. Preview your leads, then run the first import.',
  account_access: 'Google sign-in succeeded, but account access could not be verified. Check production API access and permissions for the configured Ads account.',
  permissions: 'Google did not grant offline Ads access. Reconnect and grant the requested permissions.',
  cancelled: 'Google authorization was cancelled.',
  expired: 'This connection request expired. Start again.',
  invalid: 'This connection request could not be verified. Start again.',
  changed: 'The connection changed in another session. Refresh before reconnecting.',
  failed: 'Google Ads could not connect. Check server configuration and try again.',
};
export default function GoogleAdsConnection() {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [preview, setPreview] = useState(null);
  const callback = new URLSearchParams(window.location.search).get('adsConnection');
  useEffect(() => { let live = true; request('google-ads-connection').then(value => { if (live) setData(value); }).catch(e => { if (live) setError(e.message); }); return () => { live = false; }; }, []);
  async function act(action) {
    setBusy(true); setError(''); setMessage('');
    try {
      if (action === 'connect') { const result = await request('google-ads-connection', { action }); window.location.assign(result.url); return; }
      if (action === 'preview') { setPreview(await request('google-ads-sync', { action })); return; }
      if (action === 'sync') {
        const result = await request('google-ads-sync', { action });
        localStorage.removeItem('brushlineDashboardStats');
        setMessage(`Imported ${result.created} new leads and refreshed ${result.updated}. Deleted leads stay deleted.`);
      } else if (action === 'automatic') {
        await request('google-ads-connection', { action, enabled: !data.autoSync });
        setMessage(data.autoSync ? 'Automatic importing paused.' : 'Automatic importing enabled every 15 minutes.');
      } else {
        const result = await request('google-ads-connection', { action });
        setPreview(null); setMessage(result.warning || 'Disconnected. Previously imported leads remain in your CRM.');
      }
      setData(await request('google-ads-connection'));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  const tested = data?.status?.lastSuccessAt && data.status.lastSuccessAt >= data.connectedAt;
  return <section className="calendar-panel google-ads-panel" aria-labelledby="google-ads-title">
    <span className="calendar-status">{data?.connected ? 'Connected' : 'Connection needed'}</span>
    <h2 id="google-ads-title">Google Ads / Local Services</h2>
    <p>Bring calls and message inquiries into <Link to="/crm/leads">Leads</Link>, labeled Google LSA. This connection imports lead data; it does not change your ads or budget.</p>
    {callbackMessages[callback] && <p role="status" className={callback === 'connected' ? 'calendar-success' : 'calendar-error'}>{callbackMessages[callback]}</p>}
    {error && <p role="alert" className="calendar-error">{error}</p>}
    {message && <p role="status" className="calendar-success">{message}</p>}
    {!data && !error && <CrmLoading title="Google Ads connection" compact />}
    {data && !data.configured && <p>Server setup is needed before connecting. Your Google Ads credentials must be configured by the CRM administrator.</p>}
    {data?.configured && <>
      <dl><div><dt>Advertising account</dt><dd>{data.accountName || 'Brushline'} · {data.customerId}</dd></div><div><dt>Automatic import</dt><dd>{data.autoSync ? 'Every 15 minutes' : 'Off'}</dd></div><div><dt>Last successful import</dt><dd>{data.status?.lastSuccessAt ? new Date(data.status.lastSuccessAt).toLocaleString() : 'Not imported yet'}</dd></div></dl>
      {data.status?.error && <p role="alert" className="calendar-error">Last import: {data.status.error}</p>}
      <div className="google-ads-actions"><button disabled={busy} onClick={() => act('connect')}>{data.connected ? 'Reconnect Google Ads' : 'Connect Google Ads'}</button>
      {data.connected && <><button className="calendar-secondary" disabled={busy} onClick={() => act('preview')}>Preview leads</button><button disabled={busy} onClick={() => act('sync')}>{busy ? 'Please wait…' : 'Sync leads now'}</button><button className="calendar-secondary" disabled={busy || (!data.autoSync && !tested)} onClick={() => act('automatic')}>{data.autoSync ? 'Pause automatic import' : 'Enable automatic import'}</button></>}</div>
      <p>Imports the last 90 days across Local Services campaigns in this account, including migrated pay-per-lead campaigns. Existing CRM notes and statuses are preserved. Run a successful manual import before enabling automatic importing.</p>
      {preview && <div className="google-ads-preview"><h3>{preview.total} leads available</h3><p>Preview only—these records have not been imported by this preview.</p>{preview.sample.length ? <ul>{preview.sample.map((lead, index) => <li key={index}><strong>{lead.fullName}</strong> · {lead.service} · {lead.type.replace(/_/g, ' ').toLowerCase()}</li>)}</ul> : <p>No leads were returned for the last 90 days.</p>}</div>}
      {data.connected && <details><summary>Disconnect Google Ads</summary><p>Stops future imports and revokes this app’s Google authorization. Imported leads remain.</p><button className="calendar-secondary" disabled={busy} onClick={() => act('disconnect')}>Disconnect and revoke access</button></details>}
    </>}
  </section>;
}
