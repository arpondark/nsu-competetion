package com.shazan.NeuraHack2026.intelligence.ranking;

import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment.CrewSuggestion;
import com.shazan.NeuraHack2026.intelligence.data.Records.Crew;
import com.shazan.NeuraHack2026.intelligence.explain.Fmt;

import java.time.Duration;
import java.time.Instant;
import java.util.*;

/**
 * Walks the ranked list and suggests an on-shift, available crew of the right type until its
 * max_jobs_per_shift is used up. A suggestion only: it never changes the rank.
 */
public class CrewMatcher {

    public List<DmaAssessment> assign(List<DmaAssessment> ranked, List<Crew> crews, Instant now) {
        Map<String, Integer> used = new HashMap<>();
        List<DmaAssessment> out = new ArrayList<>();
        for (DmaAssessment a : ranked) {
            String type = a.crewTypeNeeded();
            if (type == null) {
                out.add(a.withCrewSuggestion(null));
                continue;
            }
            List<Crew> ofType = crews.stream().filter(c -> type.equals(c.crewType()))
                    .sorted(Comparator.comparing(Crew::crewId)).toList();
            Crew chosen = null;
            for (Crew c : ofType) {
                if (onShift(c, now) && "available".equals(c.status())
                        && used.getOrDefault(c.crewId(), 0) < c.maxJobsPerShift()) {
                    chosen = c;
                    break;
                }
            }
            if (chosen != null) {
                int u = used.merge(chosen.crewId(), 1, Integer::sum);
                int left = chosen.maxJobsPerShift() - u;
                out.add(a.withCrewSuggestion(new CrewSuggestion(chosen.crewId(), type,
                        type.replace('_', ' ') + " crew on " + chosen.shift() + " shift, " + left + " job"
                                + (left == 1 ? "" : "s") + " free after this")));
            } else {
                out.add(a.withCrewSuggestion(new CrewSuggestion(null, type, noCrewReason(type, ofType, used, now))));
            }
        }
        return out;
    }

    public static boolean onShift(Crew c, Instant now) {
        return c.shiftStart() != null && c.shiftEnd() != null && !now.isBefore(c.shiftStart()) && now.isBefore(c.shiftEnd());
    }

    private static String noCrewReason(String type, List<Crew> ofType, Map<String, Integer> used, Instant now) {
        String label = type.replace('_', '-');
        if (ofType.isEmpty()) {
            return "no " + label + " crew in the roster";
        }
        for (Crew c : ofType) {
            if (onShift(c, now) && "available".equals(c.status())) {
                return c.crewId() + " already has " + used.getOrDefault(c.crewId(), 0) + " suggested jobs this shift (max "
                        + c.maxJobsPerShift() + ")";
            }
        }
        // Shifts repeat daily: find the next start after now.
        Instant next = null;
        for (Crew c : ofType) {
            if (c.shiftStart() == null) {
                continue;
            }
            Instant s = c.shiftStart();
            while (!s.isAfter(now)) {
                s = s.plus(Duration.ofDays(1));
            }
            next = next == null || s.isBefore(next) ? s : next;
        }
        boolean busyOnShift = ofType.stream().anyMatch(c -> onShift(c, now) && "busy".equals(c.status()));
        return "no " + label + " crew " + (busyOnShift ? "free" : "on shift") + (next == null ? "" : " until " + Fmt.hhmm(next));
    }
}
