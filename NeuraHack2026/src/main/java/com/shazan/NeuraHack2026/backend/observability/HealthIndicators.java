package com.shazan.NeuraHack2026.backend.observability;

import com.shazan.NeuraHack2026.backend.intel.IntelligenceService;
import com.shazan.NeuraHack2026.backend.intel.PythonIntelligenceClient;
import org.springframework.beans.factory.annotation.Value;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RoleToggles;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.Map;
import java.util.TreeMap;

/** Custom /actuator/health parts: "intelligence" (last run) and "roles" (disabled / failing roles). */
@Configuration
public class HealthIndicators {

    @Bean
    public HealthIndicator pythonHealthIndicator(PythonIntelligenceClient python,
                                                   @Value("${app.intelligence-provider}") String provider) {
        return () -> {
            if ("legacy".equals(provider)) return Health.up().withDetail("provider", "legacy").build();
            return (python.isHealthy() ? Health.up() : Health.down()).build();
        };
    }

    @Bean
    public HealthIndicator intelligenceHealthIndicator(IntelligenceService intel) {
        return () -> {
            Map<String, Object> d = intel.health();
            if (intel.latest().isEmpty()) {
                return Health.down().withDetails(d).withDetail("reason", "no ranking computed yet").build();
            }
            return (intel.lastRunOk() ? Health.up() : Health.down()).withDetails(d).build();
        };
    }

    @Bean
    public HealthIndicator rolesHealthIndicator(IntelligenceService intel, RoleToggles toggles) {
        return () -> {
            Map<String, Object> details = new TreeMap<>();
            details.put("enabled", toggles.snapshot());
            Map<String, Map<String, Integer>> counts = new TreeMap<>();
            intel.latest().ifPresent(l -> l.run().ranking().forEach(a -> a.roles().forEach((role, v) ->
                    counts.computeIfAbsent(role, k -> new TreeMap<>()).merge(String.valueOf(v.get("status")), 1, Integer::sum))));
            details.put("last_status_counts", counts);
            boolean degraded = toggles.snapshot().containsValue(false)
                    || counts.values().stream().anyMatch(m -> m.containsKey("UNAVAILABLE") || m.containsKey("DEGRADED"));
            // Degraded roles are reported, but the service itself stays UP (per-DMA degraded mode).
            return Health.up().withDetail("state", degraded ? "DEGRADED" : "OK").withDetails(details).build();
        };
    }
}
