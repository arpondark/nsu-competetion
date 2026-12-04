package com.shazan.NeuraHack2026.backend.intel;

import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.fusion.RiskType;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RunResult;
import com.shazan.NeuraHack2026.intelligence.role.Evidence;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.util.*;

@Component
public class PythonRankingAdapter {
    RunResult adapt(String runId, JsonNode result, Instant now, Instant computedAt, long durationMs,
                    Map<String, Boolean> toggles, Set<String> dmaIds) {
        List<DmaAssessment> ranking = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        boolean unavailable = "unavailable".equals(result.path("source_health").path("ranking").asString());
        for (JsonNode row : result.path("ranked_queue")) {
            String id = row.path("dma_id").asString();
            if (!dmaIds.contains(id) || !seen.add(id) || row.path("rank").asInt() != ranking.size() + 1
                    || !row.path("priority_score").isNumber()) {
                throw new PythonIntelligenceClient.Unavailable("python_invalid_queue");
            }
            ranking.add(assessment(row, result.path("source_health").path("by_dma").path(id), computedAt));
        }
        if (unavailable ? !ranking.isEmpty() : !seen.equals(dmaIds)) {
            throw new PythonIntelligenceClient.Unavailable("python_invalid_queue");
        }
        return new RunResult(runId, now, result.path("policy_versions").path("engine").asString(),
                durationMs, toggles, List.copyOf(ranking));
    }

    private DmaAssessment assessment(JsonNode row, JsonNode health, Instant computedAt) {
        JsonNode action = row.path("recommended_action");
        String code = action.path("code").asString();
        String actionText = action.path("description").asString();
        String lane = "verify_reported_service".equals(code) ? "service_concern" : "physical_loss";
        String skill = text(row.path("crew_eligibility").path("required_skill"));
        String crewId = text(row.path("suggested_crew_id"));
        DmaAssessment.CrewSuggestion suggestion = skill == null && crewId == null ? null :
                new DmaAssessment.CrewSuggestion(crewId, skill, text(row.path("crew_recommendation_reason")));
        Map<String, Map<String, Object>> roles = new LinkedHashMap<>();
        Map<String, Double> scores = new LinkedHashMap<>();
        JsonNode source = row.path("intelligence").path("source_assessments");
        for (String role : List.of("temporal", "hydraulic", "citizen")) {
            JsonNode sourceRole = source.path(role);
            String status = text(health.path(role).path("data_status"));
            Double score = number(sourceRole.path("current_score"));
            if (sourceRole.isMissingNode() && "current".equals(status)) {
                score = number(health.path(role).path("original_score"));
            }
            String publicName = role.equals("citizen") ? "reports" : role;
            scores.put(switch (role) {
                case "citizen" -> "complaint";
                case "temporal" -> "water_anomaly";
                default -> role;
            }, score);
            Map<String, Object> roleView = new LinkedHashMap<>();
            roleView.put("score", score);
            roleView.put("status", score != null ? "OK" :
                    "worker_unavailable".equals(status) || status == null ? "UNAVAILABLE" : "DEGRADED");
            roleView.put("data_status", status);
            roleView.put("observed_at", text(health.path(role).path("observed_at")));
            roleView.put("details", sourceRole.isMissingNode() ? health.path(role) : sourceRole);
            roles.put(publicName, roleView);
        }
        scores.put("urgency", number(row.path("priority_components").path("work_order_urgency").path("score")));
        scores.put("impact", number(row.path("priority_components").path("potential_impact").path("score")));
        List<Evidence> evidence = new ArrayList<>();
        row.path("evidence").forEach(item -> evidence.add(evidence(item)));
        Map<String, Object> freshness = new LinkedHashMap<>();
        freshness.put("metrics_observed_at", text(health.path("temporal").path("observed_at")));
        freshness.put("pressure_observed_at", text(health.path("hydraulic").path("observed_at")));
        JsonNode sensors = health.path("pressure_sensors");
        String feed = "none";
        Instant lastLive = null;
        for (JsonNode sensor : sensors) {
            String status = sensor.path("feed_status").asString();
            if ("offline".equals(status) || "stale".equals(status) && !"offline".equals(feed)
                    || "live".equals(status) && "none".equals(feed)) {
                feed = status;
            }
            Instant seen = instant(sensor.path("last_live_at"));
            if (seen != null && (lastLive == null || seen.isAfter(lastLive))) {
                lastLive = seen;
            }
        }
        freshness.put("pressure_feed", feed);
        freshness.put("pressure_last_live_at", lastLive);
        freshness.put("python", health);
        Instant basis = instant(health.path("temporal").path("observed_at"));
        if (basis == null) {
            basis = instant(health.path("hydraulic").path("observed_at"));
        }
        String level = row.path("confidence").path(lane).asString("unavailable");
        String english = "%s is ranked %d with priority %s. Confidence is %s. %s".formatted(
                row.path("dma_name").asString(), row.path("rank").asInt(), row.path("priority_score").asString(), level,
                actionText);
        String bangla = "%s এলাকার তদন্তের অবস্থান %d, অগ্রাধিকার %s। প্রমাণ যাচাই করুন। %s".formatted(
                row.path("dma_name").asString(), row.path("rank").asInt(), row.path("priority_score").asString(), actionText);
        return new DmaAssessment(row.path("dma_id").asString(), row.path("dma_name").asString(), row.path("rank").asInt(),
                row.path("priority_score").asDouble(), (Double) null, level,
                strings(row.path("confidence_reasons").path(lane)), riskType(code), row.path("review_required").asBoolean(),
                actionText, skill, suggestion, scores, roles, List.copyOf(evidence), List.of(), strings(row.path("limitations")),
                List.of("Review evidence and confirm any field assignment."), freshness, basis,
                Map.of("en", english, "bn", bangla), "operational_fallback".equals(row.path("ranking_mode").asString()),
                row.path("policy_version").asString(), computedAt, row);
    }

    private Evidence evidence(JsonNode item) {
        String measurement = item.path("measurement").asString();
        String unit = text(item.path("unit"));
        String sourceId = text(item.path("source_id"));
        JsonNode value = item.path("value");
        String displayValue = value.isNull() || value.isMissingNode() ? "unavailable" :
                value.isString() ? value.asString() : value.toString();
        String description = measurement.replace('_', ' ') + ": " + displayValue + (unit == null ? "" : " " + unit);
        return new Evidence(item.path("source").asString("python") + "." + measurement, description,
                measurement, number(value), null, null, unit, sourceId == null ? List.of() : List.of(sourceId),
                instant(item.path("observed_at")));
    }

    private static String riskType(String action) {
        return switch (action) {
            case "meter_billing_review" -> RiskType.DATA_ARTIFACT;
            case "combined_demand_loss_investigation" -> RiskType.SUSPECTED_LEAK_WITH_DEMAND;
            case "investigate_suspected_loss" -> RiskType.SUSPECTED_LEAK;
            case "verify_reported_service" -> RiskType.REPORT_DRIVEN_SUSPICION;
            case "obtain_fresh_pressure" -> RiskType.PRESSURE_ISSUE;
            case "check_demand_context" -> RiskType.DEMAND_SURGE;
            case "routine_monitoring" -> RiskType.NORMAL;
            default -> RiskType.UNCLASSIFIED;
        };
    }

    private static List<String> strings(JsonNode node) {
        List<String> values = new ArrayList<>();
        node.forEach(value -> values.add(value.asString()));
        return List.copyOf(values);
    }

    private static Instant instant(JsonNode node) {
        return node.isString() ? Instant.parse(node.asString()) : null;
    }

    private static String text(JsonNode node) {
        return node.isString() ? node.asString() : null;
    }

    private static Double number(JsonNode node) {
        return node.isNumber() ? node.asDouble() : null;
    }
}
