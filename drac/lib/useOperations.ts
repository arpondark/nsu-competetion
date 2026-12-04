"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { fetchDmaDetail, fetchDmas, fetchPriorities } from "./api";
import { POLL_INTERVAL_MS, queryKeys } from "./queries";
import { makeAreas } from "./operations";

export function useOperations() {
  const priorities = useQuery({ queryKey: queryKeys.priorities, queryFn: fetchPriorities, refetchInterval: POLL_INTERVAL_MS });
  const directory = useQuery({ queryKey: ["dma-directory"], queryFn: fetchDmas });
  const ids = [...(directory.data?.keys() ?? [])];
  const details = useQueries({
    queries: ids.map((id) => ({ queryKey: queryKeys.dma(id), queryFn: () => fetchDmaDetail(id), refetchInterval: POLL_INTERVAL_MS })),
  });
  const records = details.flatMap((result) => result.data ? [result.data] : []);
  const items = priorities.data?.items ?? [];
  return { priorities, directory, details, records, items, areas: makeAreas(directory.data, items, records) };
}
