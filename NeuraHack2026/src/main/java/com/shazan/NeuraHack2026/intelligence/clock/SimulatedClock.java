package com.shazan.NeuraHack2026.intelligence.clock;

import java.time.Instant;
import java.util.Objects;

/**
 * The only source of "now" for the engine. All data is from Nov-Dec 2025, so the system
 * time is never used.
 */
public class SimulatedClock {

    /** 2025-12-01T18:00:00Z = 00:00 Dhaka on 2 Dec. */
    public static final Instant DEFAULT_NOW = Instant.parse("2025-12-01T18:00:00Z");

    private volatile Instant now;

    public SimulatedClock() {
        this(DEFAULT_NOW);
    }

    public SimulatedClock(Instant now) {
        this.now = Objects.requireNonNull(now);
    }

    public Instant now() {
        return now;
    }

    public void set(Instant now) {
        this.now = Objects.requireNonNull(now);
    }

    public void reset() {
        this.now = DEFAULT_NOW;
    }
}
