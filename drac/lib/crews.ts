/**
 * Live crew board from the backend (GET /api/v1/crews). Roster (shift, skill, max jobs) comes from
 * Data_Pack crews.csv; the load comes from open cases. A crew becomes free again when its case is closed
 * or escalated. The backend checks this again on every assignment and has the final word.
 */
export type CrewState = "available" | "busy" | "off_shift";

export interface CrewJob {
  case_id: string;
  dma_id: string;
  status: string;
}

export interface Crew {
  crew_id: string;
  crew_name: string;
  crew_type: string;
  shift: string;
  shift_start: string;
  shift_end: string;
  on_shift: boolean;
  roster_status: string;
  status: CrewState;
  max_jobs: number;
  active_jobs: number;
  jobs_left: number;
  jobs: CrewJob[];
  reason: string;
}

export interface CrewsResponse {
  sim_now: string;
  crews: Crew[];
}

export const CREW_STATE_LABEL: Record<CrewState, string> = {
  available: "Free",
  busy: "Busy",
  off_shift: "Off shift",
};

export function crewTypeLabel(t: string): string {
  return t.replace(/_/g, " ");
}
