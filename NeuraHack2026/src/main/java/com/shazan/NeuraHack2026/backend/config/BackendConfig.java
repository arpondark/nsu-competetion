package com.shazan.NeuraHack2026.backend.config;

import com.shazan.NeuraHack2026.backend.intel.FailableFusionEngine;
import com.shazan.NeuraHack2026.backend.store.DataPackLoader;
import com.shazan.NeuraHack2026.backend.store.DataStore;
import com.shazan.NeuraHack2026.backend.store.ScenarioReplayer;
import com.shazan.NeuraHack2026.intelligence.IntelligenceProperties;
import com.shazan.NeuraHack2026.intelligence.clock.SimulatedClock;
import com.shazan.NeuraHack2026.intelligence.history.HistoryGenerator;
import com.shazan.NeuraHack2026.intelligence.data.Records.MetricRow;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import com.shazan.NeuraHack2026.intelligence.orchestrator.IntelligenceOrchestrator;
import com.shazan.NeuraHack2026.intelligence.orchestrator.RoleToggles;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.time.Instant;

/**
 * Wires the plain-Java engine and data classes into Spring. The engine itself has no Spring
 * annotations, so it stays unit-testable without a context or a database.
 */
@Configuration
public class BackendConfig {

    @Bean
    @ConfigurationProperties("app")
    public AppProperties appProperties() {
        return new AppProperties();
    }

    @Bean
    @ConfigurationProperties("intelligence")
    public IntelligenceProperties intelligenceProperties() {
        return new IntelligenceProperties();
    }

    @Bean
    public SimulatedClock simulatedClock(AppProperties app) {
        return new SimulatedClock(Instant.parse(app.getSimClockDefault()));
    }

    @Bean
    public RoleToggles roleToggles() {
        return new RoleToggles();
    }

    @Bean
    public DataStore dataStore(IntelligenceProperties props, ObjectMapper json,
                               @Value("${app.intelligence-provider}") String provider) throws IOException {
        if ("legacy".equals(provider)) {
            return new DataStore(new HistoryGenerator(props.getHistory()));
        }
        // This resource is the same artifact packaged in FastAPI. The Java copy is for charts and
        // persistence only. Python loads its own copy with the original per-DMA anchor provenance.
        try (var input = new ClassPathResource("history/generated_history.json").getInputStream()) {
            JsonNode bundle = json.readTree(input);
            List<MetricRow> observations = new ArrayList<>();
            for (JsonNode record : bundle.path("observations")) {
                List<String> flags = new ArrayList<>();
                record.path("data_quality_flags").forEach(flag -> flags.add(flag.asString()));
                observations.add(new MetricRow(record.path("dma_id").asString(), Instant.parse(record.path("ts").asString()),
                        record.path("metered_consumption_kl").asDouble(), record.path("night_flow_kl_h").asDouble(),
                        record.path("inflow_kl").isNumber() ? record.path("inflow_kl").asDouble() : null,
                        List.copyOf(flags), true, "generated"));
            }
            return new DataStore(observations);
        }
    }

    @Bean
    public DataPackLoader dataPackLoader() {
        return new DataPackLoader();
    }

    @Bean
    public ScenarioReplayer scenarioReplayer() {
        return new ScenarioReplayer();
    }

    @Bean
    public FailableFusionEngine fusionEngine(IntelligenceProperties props) {
        return new FailableFusionEngine(props);
    }

    @Bean
    public IntelligenceOrchestrator intelligenceOrchestrator(IntelligenceProperties props, RoleToggles toggles,
                                                             FailableFusionEngine fusion) {
        return IntelligenceOrchestrator.create(props, toggles, fusion);
    }

    @Bean
    public WebMvcConfigurer corsConfigurer(AppProperties app) {
        return new WebMvcConfigurer() {
            @Override
            public void addCorsMappings(CorsRegistry registry) {
                registry.addMapping("/api/**").allowedOrigins(app.getCorsOrigins().toArray(String[]::new))
                        .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS").allowedHeaders("*");
            }
        };
    }
}
