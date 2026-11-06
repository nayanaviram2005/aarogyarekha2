import { useCallback, useEffect, useState } from 'react';
import type { Api, DoctorLoad } from './types';

export interface DoctorsState { doctors: DoctorLoad[] | null; error: string | null; reload: () => Promise<void> }

export function useDoctors(api: Api | null, facilityId: string | null, refreshKey: unknown = null): DoctorsState {
  const [doctors, setDoctors] = useState<DoctorLoad[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!api || !facilityId) return;
    setError(null);
    try { setDoctors(await api.doctors(facilityId)); } catch (e) { setError((e as Error).message); }
  }, [api, facilityId]);
  useEffect(() => { setDoctors(null); void reload(); }, [reload, refreshKey]);
  return { doctors, error, reload };
}
