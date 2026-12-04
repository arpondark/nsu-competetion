package com.shazan.NeuraHack2026.backend.intel;

import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.fusion.FusionEngine;
import com.shazan.NeuraHack2026.intelligence.role.EvalContext;
import com.shazan.NeuraHack2026.intelligence.role.RoleResult;
import com.shazan.NeuraHack2026.intelligence.score.ScoreResult;

import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Fusion engine with a demo switch: after {@code POST /admin/fusion/fail-next}, every fusion call of
 * the next run throws, so the fallback ranker takes over (resilience demo).
 */
public class FailableFusionEngine extends FusionEngine {

    private final AtomicBoolean failNext = new AtomicBoolean(false);
    private volatile boolean failingThisRun;

    public FailableFusionEngine(IntelligenceProperties props) {
        super(props);
    }

    public void armFailNext() {
        failNext.set(true);
    }

    public boolean armed() {
        return failNext.get();
    }

    void beginRun() {
        failingThisRun = failNext.getAndSet(false);
    }

    void endRun() {
        failingThisRun = false;
    }

    @Override
    public DmaAssessment fuse(String dmaId, EvalContext ctx, Map<String, RoleResult> roles, ScoreResult impact,
                              ScoreResult urgency) {
        if (failingThisRun) {
            throw new IllegalStateException("fusion failure forced by admin (fail-next)");
        }
        return super.fuse(dmaId, ctx, roles, impact, urgency);
    }
}
