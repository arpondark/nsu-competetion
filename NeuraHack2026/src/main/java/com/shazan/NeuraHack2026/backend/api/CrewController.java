package com.shazan.NeuraHack2026.backend.api;

import com.shazan.NeuraHack2026.backend.crews.CrewService;
import com.shazan.NeuraHack2026.backend.crews.CrewService.CrewLive;
import com.shazan.NeuraHack2026.intelligence.clock.SimulatedClock;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.List;

/** Live crew board: shift, job slots used / left and the cases each crew is working. */
@RestController
@RequestMapping("/api/v1/crews")
public class CrewController {

    public record CrewsResponse(Instant simNow, List<CrewLive> crews) {
    }

    private final CrewService crews;
    private final SimulatedClock clock;

    public CrewController(CrewService crews, SimulatedClock clock) {
        this.crews = crews;
        this.clock = clock;
    }

    @GetMapping
    public CrewsResponse list() {
        Instant now = clock.now();
        return new CrewsResponse(now, crews.live(now));
    }
}
