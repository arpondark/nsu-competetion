package com.shazan.NeuraHack2026.backend.intel;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

@Component
public class PythonIntelligenceClient {
    private static final Logger log = LoggerFactory.getLogger("intel");
    private final ObjectMapper json;
    private final HttpClient client;
    private final URI endpoint;
    private final URI healthEndpoint;
    private final Duration timeout;

    public PythonIntelligenceClient(ObjectMapper json,
                                    @Value("${app.python.url}") String baseUrl,
                                    @Value("${app.python.connect-timeout-ms}") long connectTimeoutMs,
                                    @Value("${app.python.response-timeout-ms}") long responseTimeoutMs) {
        this.json = json;
        String base = baseUrl.replaceAll("/+$", "");
        this.endpoint = URI.create(base + "/intelligence/run");
        this.healthEndpoint = URI.create(base + "/health");
        this.client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofMillis(connectTimeoutMs)).build();
        this.timeout = Duration.ofMillis(responseTimeoutMs);
        if (timeout.isZero() || timeout.isNegative()) {
            throw new IllegalArgumentException("Python response timeout must be positive");
        }
    }

    public boolean isHealthy() {
        Duration limit = Duration.ofMillis(Math.min(timeout.toMillis(), 1000));
        var request = HttpRequest.newBuilder(healthEndpoint).timeout(limit).GET().build();
        var response = client.sendAsync(request, HttpResponse.BodyHandlers.discarding());
        try {
            return response.get(limit.toMillis(), TimeUnit.MILLISECONDS).statusCode() == 200;
        } catch (ExecutionException | TimeoutException ignored) {
            response.cancel(true);
            return false;
        } catch (InterruptedException ignored) {
            response.cancel(true);
            Thread.currentThread().interrupt();
            return false;
        }
    }

    public JsonNode run(UUID timeline, Instant replayAt, ObjectNode snapshot, JsonNode previous,
                        Collection<String> failedStages) {
        ObjectNode body = json.createObjectNode().put("timeline_id", timeline.toString())
                .put("replay_at", replayAt.toString());
        body.set("snapshot", snapshot);
        body.set("previous_assessments", previous);
        if (!failedStages.isEmpty()) {
            body.set("simulate_failed_stages", json.valueToTree(failedStages));
        }
        HttpRequest request = HttpRequest.newBuilder(endpoint).timeout(timeout)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build();
        long start = System.nanoTime();
        var responseFuture = client.sendAsync(request, HttpResponse.BodyHandlers.ofString());
        try {
            HttpResponse<String> response = responseFuture.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
            log.atInfo().addKeyValue("event", "python_intelligence_http").addKeyValue("status", response.statusCode())
                    .addKeyValue("duration_ms", (System.nanoTime() - start) / 1_000_000)
                    .addKeyValue("timeline_id", timeline)
                    .addKeyValue("request_id", response.headers().firstValue("X-Request-ID").orElse(null))
                    .log("python_intelligence_http");
            if (response.statusCode() != 200) {
                throw new Unavailable("python_http_" + response.statusCode());
            }
            JsonNode result = json.readTree(response.body());
            JsonNode checkpoint = result.path("next_assessments");
            if (!timeline.toString().equals(result.path("timeline_id").asString())
                    || !replayAt.equals(readTime(result.path("replay_at")))
                    || !result.path("ranked_queue").isArray() || !result.path("policy_versions").isObject()
                    || !result.path("source_health").isObject() || !checkpoint.isObject()
                    || !timeline.toString().equals(checkpoint.path("timeline_id").asString())
                    || !replayAt.equals(readTime(checkpoint.path("replay_at")))
                    || !checkpoint.path("by_dma").isObject() || !checkpoint.path("prior_by_dma").isObject()) {
                throw new Unavailable("python_invalid_response");
            }
            return result;
        } catch (TimeoutException e) {
            responseFuture.cancel(true);
            throw new Unavailable("python_response_timeout");
        } catch (ExecutionException e) {
            throw new Unavailable("python_" + e.getCause().getClass().getSimpleName());
        } catch (InterruptedException e) {
            responseFuture.cancel(true);
            Thread.currentThread().interrupt();
            throw new Unavailable("python_interrupted");
        } catch (tools.jackson.core.JacksonException | java.time.DateTimeException e) {
            throw new Unavailable("python_invalid_response");
        }
    }

    private static Instant readTime(JsonNode node) {
        return Instant.parse(node.asString());
    }

    static final class Unavailable extends RuntimeException {
        Unavailable(String code) {
            super(code);
        }
    }
}
