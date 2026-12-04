package com.shazan.NeuraHack2026.intelligence.role.hydraulic;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.data.Records.PressureEvent;
import com.shazan.NeuraHack2026.intelligence.data.Records.SensorFeed;
import com.shazan.NeuraHack2026.intelligence.explain.Fmt;
import com.shazan.NeuraHack2026.intelligence.role.*;

import java.time.Duration;
import java.time.Instant;
import java.util.*;

/**
 * Module 2: hydraulic stress as a rule score over recent pressure events, with the role status
 * driven by how reliable the sensor feed is. (NOT VERIFIED weights; tune during validation.)
 */
public class HydraulicRole implements IntelligenceRole {

    public static final String VERSION = "hydraulic-v1";
    public static final String FEED_LIVE = "live";
    public static final String FEED_STALE = "stale";
    public static final String FEED_OFFLINE = "offline";
    public static final String FEED_NONE = "none";

    private final IntelligenceProperties.Hydraulic cfg;

    public HydraulicRole(IntelligenceProperties.Hydraulic cfg) {
        this.cfg = cfg;
    }

    @Override
    public String name() {
        return Role.HYDRAULIC;
    }

    /** Feed status for a DMA: Scenario C file first, else the latest event's feed_status, else none. */
    public static FeedInfo feedInfo(String dmaId, EvalContext ctx) {
        Optional<SensorFeed> explicit = ctx.data().sensorFeed(dmaId);
        if (explicit.isPresent()) {
            SensorFeed f = explicit.get();
            return new FeedInfo(f.feedStatus(), f.lastLiveAt(), f.sensorId());
        }
        return ctx.data().pressureEvents(dmaId).stream()
                .max(Comparator.comparing(PressureEvent::tsStart))
                .map(e -> new FeedInfo(e.feedStatus() == null ? FEED_LIVE : e.feedStatus(), null, e.sensorId()))
                .orElse(new FeedInfo(FEED_NONE, null, null));
    }

    public record FeedInfo(String status, Instant lastLiveAt, String sensorId) {
    }

    @Override
    public RoleResult evaluate(String dmaId, EvalContext ctx) {
        Instant now = ctx.now();
        FeedInfo feed = feedInfo(dmaId, ctx);
        List<Evidence> ev = new ArrayList<>();
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("feed_status", feed.status());
        details.put("last_live_at", feed.lastLiveAt());
        details.put("sensor_id", feed.sensorId());

        if (FEED_OFFLINE.equals(feed.status())) {
            details.put("sensor_reliability", 0.0);
            ev.add(Evidence.note("FEED_OFFLINE", "Pressure feed offline"
                    + (feed.lastLiveAt() == null ? "" : " since " + Fmt.hhmm(feed.lastLiveAt())), sensorIds(feed)));
            return new RoleResult(name(), RoleStatus.UNAVAILABLE, null, null, ev, details, VERSION);
        }

        double best = -1;
        PressureEvent worst = null;
        for (PressureEvent e : ctx.data().pressureEvents(dmaId)) {
            boolean open = e.tsEnd() == null || e.tsEnd().isAfter(now);
            double base = switch (e.severity()) {
                case "high" -> cfg.getHigh();
                case "medium" -> cfg.getMedium();
                default -> cfg.getLow();
            };
            double s;
            if (open) {
                double hoursOpen = hours(e.tsStart(), now);
                s = base + (hoursOpen > cfg.getLongOpenHours() ? cfg.getLongOpenBonus() : 0);
            } else {
                double since = hours(e.tsEnd(), now);
                if (since > cfg.getRecentEndedHours()) {
                    continue;
                }
                s = base * Math.pow(0.5, since / cfg.getHalfLifeHours());
            }
            s = Math.min(100, s);
            ev.add(eventEvidence(e, open, now));
            if (s > best) {
                best = s;
                worst = e;
            }
        }
        double score = worst == null ? cfg.getNoEvent() : best;
        if (worst == null) {
            ev.add(Evidence.note("NO_PRESSURE_EVENT", FEED_NONE.equals(feed.status())
                    ? "No pressure sensor or recent pressure event in this DMA"
                    : "No recent pressure event (feed " + feed.status() + ")"));
        } else {
            details.put("worst_event_id", worst.eventId());
        }

        RoleStatus status = RoleStatus.OK;
        double reliability = 1.0;
        if (FEED_STALE.equals(feed.status())) {
            status = RoleStatus.DEGRADED;
            reliability = cfg.getStaleReliability();
            ev.add(Evidence.note("FEED_STALE", "Pressure feed stale"
                    + (feed.lastLiveAt() == null ? "" : " since " + Fmt.hhmm(feed.lastLiveAt()))
                    + "; score from last known events", sensorIds(feed)));
        }
        details.put("sensor_reliability", FEED_NONE.equals(feed.status()) ? null : reliability);
        return new RoleResult(name(), status, Fmt.round1(score), null, ev, details, VERSION);
    }

    private Evidence eventEvidence(PressureEvent e, boolean open, Instant now) {
        String text = e.eventId() + " " + e.severity() + ", " + Fmt.num(e.pressureKpa()) + " kPa, "
                + (open ? "open since " + Fmt.hhmm(e.tsStart()) + " (" + Fmt.num(hours(e.tsStart(), now)) + " h)"
                : "ended " + Fmt.dayTime(e.tsEnd()));
        return new Evidence("PRESSURE_EVENT", text, "pressure_kpa", e.pressureKpa(), null, null, "kPa",
                List.of(e.eventId()), e.tsStart());
    }

    private static List<String> sensorIds(FeedInfo f) {
        return f.sensorId() == null ? null : List.of(f.sensorId());
    }

    private static double hours(Instant from, Instant to) {
        return Duration.between(from, to).toMinutes() / 60.0;
    }
}
