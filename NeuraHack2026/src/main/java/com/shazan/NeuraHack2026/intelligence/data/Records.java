package com.shazan.NeuraHack2026.intelligence.data;

import java.time.Instant;
import java.util.List;

/**
 * Clean, typed source rows the engine reads. Ingest has already done format cleaning.
 * Note: there is deliberately no ground-truth field here; the engine must never see it.
 */
public final class Records {

    private Records() {
    }

    public record Dma(String dmaId, String name, String zoneCode, double centroidLat, double centroidLon,
                      Integer populationEst, Double pipeKmEst, String parentDmaId) {
    }

    /** Consumption and inflow may be null (e.g. the holdout injection carries night flow only). */
    public record MetricRow(String dmaId, Instant ts, Double meteredConsumptionKl, Double nightFlowKlH,
                            Double inflowKl, List<String> dataQualityFlags, boolean synthetic, String source) {

        public boolean hasFlag(String flag) {
            return dataQualityFlags != null && dataQualityFlags.contains(flag);
        }

        public Double apparentLoss() {
            return (inflowKl == null || meteredConsumptionKl == null) ? null : inflowKl - meteredConsumptionKl;
        }
    }

    /** Flags-only overlay (Scenario C): applies to the latest metric row at or before {@code ts}. */
    public record FlagOverlay(String dmaId, Instant ts, List<String> dataQualityFlags) {
    }

    public record SensorFeed(String sensorId, String dmaId, String feedStatus, Instant lastLiveAt, Instant effectiveAt) {
        public SensorFeed(String sensorId, String dmaId, String feedStatus, Instant lastLiveAt) {
            this(sensorId, dmaId, feedStatus, lastLiveAt, null);
        }
    }

    public record PressureEvent(String eventId, String dmaId, Instant tsStart, Instant tsEnd, String severity,
                                double pressureKpa, String sensorId, String feedStatus) {
    }

    public record CitizenReport(String reportId, Instant ts, String channel, String text, String language,
                                String landmark, String dmaIdHint, Double lat, Double lon, String duplicateOf) {
    }

    public record WorkOrder(String woId, String dmaId, Instant openedAt, String type, String status,
                            String priorityHint, Double slaHoursRemaining, String assigneeRole,
                            Instant closedAt, String resolutionCode, String notes) {
    }

    public record CriticalSite(String siteId, String name, String siteType, String dmaId, double lat, double lon) {
    }

    public record Crew(String crewId, String crewName, String crewType, String assigneeRole, String shift,
                       Instant shiftStart, Instant shiftEnd, String status, String baseZoneCode,
                       int maxJobsPerShift) {
    }

    public record Landmark(String landmarkId, String landmark, List<String> aliases, String dmaId,
                           double lat, double lon) {
    }
}
