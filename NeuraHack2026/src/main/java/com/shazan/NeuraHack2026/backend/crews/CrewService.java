package com.shazan.NeuraHack2026.backend.crews;

import com.shazan.NeuraHack2026.backend.persistence.CaseRepository;
import com.shazan.NeuraHack2026.backend.persistence.CaseRepository.CaseRecord;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.intelligence.data.Records.Crew;
import com.shazan.NeuraHack2026.intelligence.ranking.CrewMatcher;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.*;

/**
 * Live crew availability. The roster (crews.csv) gives shift, skill and max jobs; the open cases give
 * the current load. A crew is busy while it holds max_jobs_per_shift unclosed cases and becomes free
 * again as soon as one of them is closed (or escalated back to the supervisor).
 *
 * A roster status of "busy" means the crew is tied up by work outside this platform: it stays busy.
 */
@Service
public class CrewService {

    public static final String AVAILABLE = "available";
    public static final String BUSY = "busy";
    public static final String OFF_SHIFT = "off_shift";

    /** One active job of a crew. */
    public record ActiveJob(String caseId, String dmaId, String status) {
    }

    /** A crew as the console sees it right now. */
    public record CrewLive(String crewId, String crewName, String crewType, String shift, Instant shiftStart,
                           Instant shiftEnd, boolean onShift, String rosterStatus, String status, int maxJobs,
                           int activeJobs, int jobsLeft, List<ActiveJob> jobs, String reason) {
    }

    private final DataStore store;
    private final CaseRepository cases;

    public CrewService(DataStore store, CaseRepository cases) {
        this.store = store;
        this.cases = cases;
    }

    public List<CrewLive> live(Instant now) {
        Map<String, List<ActiveJob>> jobs = activeJobs();
        return store.crews().stream()
                .sorted(Comparator.comparing(Crew::crewId))
                .map(c -> toLive(c, jobs.getOrDefault(c.crewId(), List.of()), now))
                .toList();
    }

    public Optional<CrewLive> live(String crewId, Instant now) {
        return store.crew(crewId).map(c -> toLive(c, activeJobs().getOrDefault(c.crewId(), List.of()), now));
    }

    /**
     * The roster handed to the engine, with today's load applied: max jobs becomes the jobs left and a
     * full crew is marked busy, so the engine never suggests a crew that cannot take the job.
     */
    public List<Crew> forEngine(List<Crew> roster, Instant now) {
        Map<String, List<ActiveJob>> jobs = activeJobs();
        return roster.stream().map(c -> {
            CrewLive l = toLive(c, jobs.getOrDefault(c.crewId(), List.of()), now);
            String status = OFF_SHIFT.equals(l.status()) ? c.status() : l.status();
            return new Crew(c.crewId(), c.crewName(), c.crewType(), c.assigneeRole(), c.shift(), c.shiftStart(),
                    c.shiftEnd(), status, c.baseZoneCode(), Math.max(0, l.jobsLeft()));
        }).toList();
    }

    private Map<String, List<ActiveJob>> activeJobs() {
        Map<String, List<ActiveJob>> m = new HashMap<>();
        for (CaseRecord c : cases.activeWithCrew()) {
            m.computeIfAbsent(c.assignedCrewId(), k -> new ArrayList<>())
                    .add(new ActiveJob(c.caseId(), c.dmaId(), c.status()));
        }
        return m;
    }

    private static CrewLive toLive(Crew c, List<ActiveJob> jobs, Instant now) {
        boolean onShift = CrewMatcher.onShift(c, now);
        int used = jobs.size();
        boolean externallyBusy = BUSY.equals(c.status());
        int left = externallyBusy ? 0 : Math.max(0, c.maxJobsPerShift() - used);
        String status;
        String reason;
        if (!onShift || OFF_SHIFT.equals(c.status())) {
            status = OFF_SHIFT;
            reason = "Not on shift now";
        } else if (externallyBusy) {
            status = BUSY;
            reason = "Busy with work outside this platform (crews.csv)";
        } else if (left == 0) {
            status = BUSY;
            reason = "All " + c.maxJobsPerShift() + " job slot" + (c.maxJobsPerShift() == 1 ? "" : "s")
                    + " in use; free again when a case is closed";
        } else {
            status = AVAILABLE;
            reason = left + " of " + c.maxJobsPerShift() + " job slot" + (c.maxJobsPerShift() == 1 ? "" : "s") + " free";
        }
        return new CrewLive(c.crewId(), c.crewName(), c.crewType(), c.shift(), c.shiftStart(), c.shiftEnd(), onShift,
                c.status(), status, c.maxJobsPerShift(), used, OFF_SHIFT.equals(status) ? 0 : left, List.copyOf(jobs),
                reason);
    }
}
