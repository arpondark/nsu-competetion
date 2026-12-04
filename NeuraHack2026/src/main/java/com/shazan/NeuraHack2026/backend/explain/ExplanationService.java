package com.shazan.NeuraHack2026.backend.explain;

import com.shazan.NeuraHack2026.backend.common.ApiException;
import com.shazan.NeuraHack2026.backend.intel.IntelligenceService;
import com.shazan.NeuraHack2026.intelligence.api.DmaAssessment;
import com.shazan.NeuraHack2026.intelligence.clock.SimulatedClock;
import com.shazan.NeuraHack2026.intelligence.role.Evidence;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Template explanation first (always available, built from evidence only). If DeepSeek is enabled,
 * it may reword the template; the result is accepted only if {@link NumberGuard} passes. Any failure
 * falls back to the template, and the response always says which kind it is.
 */
@Service
public class ExplanationService {

    private static final Logger log = LoggerFactory.getLogger("explain");

    private final IntelligenceService intel;
    private final DeepSeekClient llm;
    private final SimulatedClock clock;
    private final Map<String, Map<String, Object>> cache = new ConcurrentHashMap<>();
    private volatile String lastError;
    private volatile java.time.Instant lastErrorAt;
    private volatile java.time.Instant lastSuccessAt;
    private static final int CACHE_MAX = 500;

    public ExplanationService(IntelligenceService intel, DeepSeekClient llm, SimulatedClock clock) {
        this.intel = intel;
        this.llm = llm;
        this.clock = clock;
    }

    public Map<String, Object> explain(String dmaId, String lang) {
        String l = lang == null ? "en" : lang.toLowerCase(Locale.ROOT);
        if (!l.equals("en") && !l.equals("bn")) {
            throw ApiException.badRequest("lang must be en or bn");
        }
        IntelligenceService.LatestRanking latest = intel.requireLatest();
        DmaAssessment a = latest.run().forDma(dmaId).orElseThrow(() -> ApiException.notFound("assessment for DMA", dmaId));
        String key = latest.run().runId() + "|" + dmaId + "|" + l;
        Map<String, Object> hit = cache.get(key);
        if (hit != null) {
            return hit;
        }
        // Built outside any lock: a slow model call must not block other explanations.
        Map<String, Object> built = build(a, l);
        // A failed or timed-out call is not cached, so the next request tries the model again.
        if (!Boolean.TRUE.equals(built.get("retryable"))) {
            if (cache.size() >= CACHE_MAX) {
                cache.clear(); // old runs' explanations are never read again
            }
            cache.put(key, built);
        }
        built.remove("retryable");
        return built;
    }

    private Map<String, Object> build(DmaAssessment a, String lang) {
        String template = a.explanation().get(lang);
        String kind = "template";
        String text = template;
        String fallbackReason = null;
        boolean retryable = false;
        if (!llm.enabled()) {
            fallbackReason = "llm disabled (no DEEPSEEK_API_KEY)";
        } else {
            try {
                String reply = llm.complete(systemPrompt(lang), userPrompt(a, template));
                List<String> sources = new ArrayList<>(a.evidence().stream().map(Evidence::text).toList());
                sources.add(template);
                NumberGuard.Verdict v = NumberGuard.check(reply, sources);
                if (v.ok()) {
                    text = reply.trim();
                    kind = "llm";
                    lastSuccessAt = java.time.Instant.now();
                } else {
                    fallbackReason = v.reason();
                }
            } catch (Exception e) {
                fallbackReason = "llm call failed: " + e.getClass().getSimpleName()
                        + (e instanceof java.util.concurrent.TimeoutException ? " (no reply within "
                        + llm.timeoutMs() + " ms; template used, will retry on next request)" : "");
                retryable = true;
            }
            if (fallbackReason != null) {
                lastError = fallbackReason;
                lastErrorAt = java.time.Instant.now();
                log.atWarn().addKeyValue("event", "llm_fallback").addKeyValue("reason", fallbackReason).log("llm_fallback");
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("dma_id", a.dmaId());
        out.put("lang", lang);
        out.put("text", text);
        out.put("kind", kind);
        out.put("numbers_checked", true);
        out.put("template", template);
        out.put("fallback_reason", fallbackReason);
        out.put("generated_at", clock.now());
        out.put("retryable", retryable);
        return out;
    }

    private static String systemPrompt(String lang) {
        return "You rewrite water-utility alerts for field coordinators. Rewrite in plain "
                + ("bn".equals(lang) ? "Bangla" : "English")
                + ". Use only the facts given. Do not add, change or round any number. Keep numbers in ASCII digits. "
                + "Use soft wording only: 'suspected', 'needs verification', 'unusual pattern'. Never say theft, illegal, "
                + "fraud or confirmed leak. At most 4 sentences. Return only the rewritten text.";
    }

    private static String userPrompt(DmaAssessment a, String template) {
        StringBuilder sb = new StringBuilder("Alert text:\n").append(template).append("\n\nEvidence:\n");
        a.evidence().forEach(e -> sb.append("- ").append(e.text()).append('\n'));
        sb.append("\nRecommended action: ").append(a.recommendedAction());
        return sb.toString();
    }

    public Map<String, Object> status() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("enabled", llm.enabled());
        m.put("model", llm.model());
        // Only report the error while it is the latest outcome; a later success clears it.
        boolean stale = lastErrorAt != null && lastSuccessAt != null && lastSuccessAt.isAfter(lastErrorAt);
        m.put("last_error", stale ? null : lastError);
        m.put("last_error_at", stale ? null : lastErrorAt);
        m.put("last_success_at", lastSuccessAt);
        m.put("timeout_ms", llm.timeoutMs());
        return m;
    }

    public void requireAvailable() {
        if (intel.latest().isEmpty()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "NO_RANKING", "no ranking yet");
        }
    }
}
