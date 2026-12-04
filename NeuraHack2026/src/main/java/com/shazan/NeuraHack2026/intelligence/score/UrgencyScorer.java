package com.shazan.NeuraHack2026.intelligence.score;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.data.DataSnapshot;
import com.shazan.NeuraHack2026.intelligence.data.Records.WorkOrder;
import com.shazan.NeuraHack2026.intelligence.explain.Fmt;
import com.shazan.NeuraHack2026.intelligence.role.Evidence;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

/**
 * Work-order / SLA urgency. Review-type work orders (meter audit, connection review) add urgency
 * but are described only as tasks, never as findings.
 */
public class UrgencyScorer {

    private final IntelligenceProperties.Urgency cfg;

    public UrgencyScorer(IntelligenceProperties.Urgency cfg) {
        this.cfg = cfg;
    }

    public ScoreResult score(String dmaId, DataSnapshot data) {
        double best = 0;
        List<Evidence> ev = new ArrayList<>();
        for (WorkOrder w : data.workOrders(dmaId)) {
            if ("closed".equals(w.status())) {
                ev.add(Evidence.note("WO_CLOSED", w.woId() + " " + label(w.type()) + " closed"
                        + (w.closedAt() == null ? "" : " at " + Fmt.dayTime(w.closedAt())), List.of(w.woId())));
                continue;
            }
            double sla = w.slaHoursRemaining() == null ? Double.MAX_VALUE : w.slaHoursRemaining();
            double tier = sla <= 24 ? cfg.getSla24() : sla <= 48 ? cfg.getSla48() : sla <= 72 ? cfg.getSla72() : cfg.getSlaLater();
            double ageDays = w.openedAt() == null ? 0 : Duration.between(w.openedAt(), data.now()).toMinutes() / 1440.0;
            double s = Math.min(100, tier + Math.min(cfg.getMaxAgeBonus(), Math.max(ageDays, 0)));
            best = Math.max(best, s);
            String text = w.woId() + " " + label(w.type()) + " " + w.status() + " " + (long) Math.floor(Math.max(ageDays, 0))
                    + " days" + (w.slaHoursRemaining() == null ? "" : ", " + Fmt.num(w.slaHoursRemaining()) + " SLA hours left")
                    + (w.assigneeRole() == null ? "" : ", assignee " + w.assigneeRole());
            ev.add(new Evidence("WO_OPEN", text, "sla_hours_remaining", w.slaHoursRemaining(), null, null, "h",
                    List.of(w.woId()), w.openedAt()));
        }
        return new ScoreResult(Fmt.round1(best), ev);
    }

    /** Soft labels only: a review category is never presented as a finding. */
    public static String label(String type) {
        return switch (type) {
            case "illegal_connection_review" -> "connection review task";
            case "meter_audit" -> "meter audit task";
            default -> type;
        };
    }
}
