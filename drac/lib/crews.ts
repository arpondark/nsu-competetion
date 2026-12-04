/**
 * Crew roster copied from Data_Pack/samples/crews.csv (the backend has no crews endpoint).
 * The backend still checks shift and availability on every assignment and has the final word.
 */
export interface Crew {
  id: string;
  name: string;
  type: string;
  shiftStart: string;
  shiftEnd: string;
  status: "available" | "busy" | "off_shift";
  maxJobs: number;
}

export const CREWS: Crew[] = [
  { id: "CREW-N1", name: "Night Acoustic Crew 1", type: "acoustic_survey", shiftStart: "2025-12-01T16:00:00Z", shiftEnd: "2025-12-02T02:00:00Z", status: "available", maxJobs: 2 },
  { id: "CREW-N2", name: "Night Repair Crew 1", type: "excavation_repair", shiftStart: "2025-12-01T16:00:00Z", shiftEnd: "2025-12-02T02:00:00Z", status: "busy", maxJobs: 1 },
  { id: "CREW-D1", name: "Day Acoustic Crew 1", type: "acoustic_survey", shiftStart: "2025-12-01T02:00:00Z", shiftEnd: "2025-12-01T12:00:00Z", status: "off_shift", maxJobs: 2 },
  { id: "CREW-D2", name: "Mirpur Pressure Survey Team", type: "pressure_survey", shiftStart: "2025-12-01T02:00:00Z", shiftEnd: "2025-12-01T12:00:00Z", status: "off_shift", maxJobs: 2 },
  { id: "CREW-D3", name: "Meter Audit Team", type: "meter_audit", shiftStart: "2025-12-01T02:00:00Z", shiftEnd: "2025-12-01T12:00:00Z", status: "off_shift", maxJobs: 3 },
];

export function onShift(c: Crew, nowIso: string): boolean {
  const now = Date.parse(nowIso);
  return now >= Date.parse(c.shiftStart) && now < Date.parse(c.shiftEnd);
}
