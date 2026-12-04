import { useLocation } from 'react-router-dom';
import FindPageSkeleton from './FindPageSkeleton';
import PublicLoading from './PublicLoading';

export default function RouteLoading() {
  const { pathname } = useLocation();
  return pathname === '/crm' || pathname.startsWith('/crm/')
    ? <FindPageSkeleton title="Page" />
    : <PublicLoading />;
}
