import { Navigate } from 'react-router-dom';
import { isDoctor } from '../lib/roles';
import { HomePage } from './HomePage';
import { useMe } from './meContext';

export function RoleHome() {
  const me = useMe();
  const doctorOnly = isDoctor(me) && !me?.memberships.some(m => ['nurse', 'health_worker'].includes(m.role));
  return doctorOnly ? <Navigate to="/doctor" replace /> : <HomePage />;
}
