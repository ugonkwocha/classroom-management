'use client';

import useSWR from 'swr';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import type { SeasonOption } from '@/types';

export function useSeasons() {
  const { data, error, isLoading, mutate } = useSWR<SeasonOption[]>('/api/seasons', async (url: string) => {
    const response = await fetchWithAuth(url);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Failed to load seasons');
    return result;
  });
  return { seasons: data || [], error, isLoading, mutate };
}
