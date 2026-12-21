import { useEffect, useState } from 'react';
import { loadCompanyRadar, type RadarDataset } from '@jobs/lib/radar/radarIndex';

export function useCompanyRadar() {
  const [dataset, setDataset] = useState<RadarDataset | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void loadCompanyRadar()
      .then((data) => {
        if (active) setDataset(data);
      })
      .catch(() => {
        if (active) setError('The company list couldn’t load.');
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  return {
    dataset,
    error,
    retry: () => {
      setError('');
      setAttempt((n) => n + 1);
    },
  };
}
