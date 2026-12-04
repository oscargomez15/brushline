import '../Styling/PublicLoading.css';

export default function PublicLoading({ label = 'Loading page…' }) {
  return <div className="public-loading" role="status" aria-live="polite"><span className="public-loading-indicator" aria-hidden="true" />{label}</div>;
}
